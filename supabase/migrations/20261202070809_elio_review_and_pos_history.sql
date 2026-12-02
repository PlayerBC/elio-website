-- Keep the staff payment queue ordered by the time the receipt actually arrived.
create index if not exists elio_payment_review_history on elio.history(order_id,at desc) where action='proof_submitted';
create function elio.payment_review_since(o elio.orders) returns timestamptz
language sql stable security invoker set search_path='' as $$
  select coalesce((select h.at from elio.history h where h.order_id=o.id and h.action='proof_submitted' order by h.at desc limit 1),o.created_at)
$$;

-- POS uses a small, staff-only summary page. Resolve full orders only on open.
create function elio.pos_history_page(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  source text:=p->>'order_source';
  event_filter text:=nullif(p->>'event_id','');
  term text:=lower(trim(coalesce(p->>'search','')));
  page_no integer:=least(greatest(coalesce((p->>'page')::integer,0),0),100000);
  page_size integer:=25;
  result jsonb;
begin
  perform elio.assert_staff(auth.uid(),false);
  perform elio.require(source in ('direct','in_person') and length(term)<=150,'Choose a valid POS section and search.');
  with candidates as (
    select o.* from elio.orders o where o.data->>'order_source'=source
      and (source<>'in_person' or event_filter is null or o.data->>'event_id'=event_filter)
      and (term='' or position(term in lower(o.reference||' '||coalesce(o.data#>>'{buyer,name}','')||' '||coalesce(o.data->>'event_name','')))>0)
    order by o.created_at desc,o.id desc limit page_size+1 offset page_no*page_size
  ), shown as (select * from candidates order by created_at desc,id desc limit page_size)
  select jsonb_build_object('has_more',(select count(*)>page_size from candidates),'orders',coalesce(jsonb_agg(
    jsonb_build_object('id',id,'reference',reference,'buyer',jsonb_build_object('name',data#>>'{buyer,name}'),
      'event_name',data->>'event_name','event_id',data->>'event_id','order_source',source,'method',method,
      'fulfillment_date',fulfillment_date,'fulfillment_status',fulfillment_status,'payment_status',payment_status,
      'total_cents',coalesce((data->>'total_cents')::bigint,0),'gift',coalesce((data->>'gift')::boolean,false),'refund_label',refund_label)
    order by created_at desc,id desc),'[]'::jsonb)) into result from shown;
  return result;
end $$;
revoke all on function elio.pos_history_page(jsonb),elio.payment_review_since(elio.orders) from public,anon,authenticated,service_role;

do $migration$
declare definition text; old_sort text:='order by case when upcoming then o.fulfillment_date end,o.created_at desc,o.id desc';
  review_filter text:='(p->>''task''=''review'' or p->>''payment''=''under_review'')';
begin
  definition:=pg_get_functiondef('elio.admin_order_page(text,jsonb)'::regprocedure);
  perform elio.require(length(definition)-length(replace(definition,old_sort,''))=3*length(old_sort),'Unexpected order page sorting.');
  definition:=replace(definition,old_sort,'order by case when '||review_filter||' then elio.payment_review_since(o) end,'||substr(old_sort,10));
  execute definition;
  definition:=pg_get_functiondef('elio.order_list_json(elio.orders)'::regprocedure);
  perform elio.require(position('return (case when p_private then o.data' in definition)>0,'Missing order list summary.');
  execute replace(definition,'return (case when p_private then o.data','return (case when o.payment_status=''under_review'' then jsonb_build_object(''review_submitted_at'',elio.payment_review_since(o)) else ''{}''::jsonb end) || (case when p_private then o.data');
  definition:=pg_get_functiondef('elio.admin_core_summary()'::regprocedure);
  perform elio.require(position('Awaiting review; order placed over an hour ago.' in definition)>0,'Missing payment queue alert.');
  definition:=replace(definition,'Awaiting review; order placed over an hour ago.','Receipt waiting for review for over an hour.');
  definition:=replace(definition,'::text as detail,o.created_at as at','::text as detail,elio.payment_review_since(o) as at');
  execute replace(definition,'and o.created_at<=now()-interval ''1 hour''','and elio.payment_review_since(o)<=now()-interval ''1 hour''');
  definition:=pg_get_functiondef('elio.pos_order_action(text,jsonb)'::regprocedure);
  perform elio.require(position(' if p_action=''pos_orders'' then' in definition)>0,'Missing POS history branch.');
  execute replace(definition,' if p_action=''pos_orders'' then',' if p_action=''pos_orders'' and p_payload ? ''page'' then return elio.pos_history_page(p_payload); end if;
 if p_action=''pos_orders'' then');
end $migration$;
