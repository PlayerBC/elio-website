-- Existing staff keep their four operating permissions. New assignments go through the owner-only team form.
alter table elio.staff add column permissions text[] not null default array['orders','payments','pos','stock']::text[]
  check (cardinality(permissions) between 1 and 4 and permissions <@ array['orders','payments','pos','stock']::text[] and array_position(permissions,null) is null);

create function elio.staff_can_open(o elio.orders, rights text[]) returns boolean
language sql immutable security invoker set search_path='' as $$
 select coalesce('orders'=any(rights) or
   ('pos'=any(rights) and o.data->>'order_source' in ('direct','in_person')) or
   ('payments'=any(rights) and not o.refund_label and o.fulfillment_status not in ('cancelled','expired','refunded') and
    ((o.payment_status='under_review' and o.fulfillment_status='pending_confirmation') or
     (o.data->>'order_source'='direct' and o.payment_status='paid' and o.data#>>'{delivery_charge,state}'='quoted' and o.data#>>'{delivery_charge,proof_status}'='under_review'))),false)
$$;

create or replace function elio.can_access(p_order elio.orders,p_user uuid,p_token text)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(p_order.user_id=p_user,false)
   or exists(select 1 from elio.staff s where s.user_id=p_user and
     ((s.role='owner' and elio.owner_mfa_satisfied(p_user)) or
      (s.role='staff' and elio.staff_can_open(p_order,s.permissions))))
   or (length(coalesce(p_token,''))>=40 and extensions.digest(p_token,'sha256')=p_order.access_digest)
$$;

-- Limited users have explicit routes. Customer actions still check customer identity or the private link.
create function elio.check_staff_action(rights text[], action text, p jsonb) returns void
language plpgsql stable security invoker set search_path='' as $$
declare o elio.orders;
begin
 if action in ('account_access','site_status','catalog','quote','create_order','get_order','my_orders','my_vouchers',
  'add_order_email','home_catalog','flavor_collection','website_photos','faqs','newsletter_settings',
  'newsletter_account_preference','affiliate_status','affiliate_dashboard','affiliate_save_payout_details','admin_bootstrap') then return;end if;
 if action in ('save_inventory','save_box_quantities') and 'stock'=any(rights) then return;end if;
 if action in ('approve_payment','reject_payment') and 'payments'=any(rights) then return;end if;
 if action='admin_order_page' and ('orders'=any(rights) or 'payments'=any(rights)) then return;end if;
 if action in ('admin_order_ids','admin_order_export','admin_analytics','admin_production','order_checklist','set_order_prepared',
   'order_checklist_period','calendar_list','calendar_sync_now','set_fulfillment','save_delivery_tracking',
   'send_pickup_reminder','add_staff_note','set_refund_label','review_email_alert') and 'orders'=any(rights) then return;end if;
 if action in ('pos_catalog','pos_events','pos_event_data','pos_open_cash','pos_close_cash','pos_cash_movement','pos_event_report',
   'pos_quote','pos_orders','pos_create_order','pos_pay_order','pos_set_delivery_fee') and 'pos'=any(rights) then return;end if;
 if action in ('pos_payment_link','edit_order','preview_edit_order','cancel_order','pos_record_delivery_payment','pos_reject_delivery_receipt') then
   select * into o from elio.orders where id=(p->>'order_id')::uuid;
   if action in ('pos_record_delivery_payment','pos_reject_delivery_receipt') then
     if 'payments'=any(rights) and (elio.staff_can_open(o,array['payments']) or exists(select 1 from elio.action_keys k
       where k.user_id=auth.uid() and k.order_id=o.id and k.action=$2 and k.key=(p->>'idempotency_key')::uuid)) then return;end if;
     if 'pos'=any(rights) and action='pos_record_delivery_payment' and
       ('payments'=any(rights) or coalesce(o.data#>>'{delivery_charge,proof_status}','')<>'under_review') then return;end if;
   elsif 'orders'=any(rights) or ('pos'=any(rights) and o.data->>'order_source' in ('direct','in_person')) then
     if o.payment_status='under_review' and not ('payments'=any(rights)) and
       (action='cancel_order' or (action in ('edit_order','preview_edit_order') and p#>>'{changes,gift}'='true')) then
       raise exception 'Payment review permission is required.' using errcode='42501';
     end if;
     return;
   end if;
 end if;
 raise exception 'Your team permissions do not include this action.' using errcode='42501';
end $$;

-- Service workers act on the authenticated user verified by the Edge function. Customer proof and shared-photo reads
-- keep their existing link/ownership checks; private staff reads are independently scoped.
create function elio.check_staff_service(rights text[], action text, p jsonb) returns void
language plpgsql stable security invoker set search_path='' as $$
declare o elio.orders;
begin
 if action='authorize_analytics' then
   if 'orders'=any(rights) then return;end if;
 elsif action in ('authorize_proof_read','read_delivery_receipt','authorize_pickup_upload','commit_pickup_proof',
                  'order_photo_list','order_photo_attach','order_photo_detach') then
   select * into o from elio.orders where id=(p->>'order_id')::uuid;
   if action in ('authorize_proof_read','read_delivery_receipt') then
     if 'payments'=any(rights) and elio.staff_can_open(o,rights) and
       ('orders'=any(rights) or ('pos'=any(rights) and o.data->>'order_source' in ('direct','in_person')) or
        (action='authorize_proof_read' and o.payment_status='under_review') or
        (action='read_delivery_receipt' and o.data#>>'{delivery_charge,proof_status}'='under_review')) then return;end if;
   elsif 'orders'=any(rights) or ('pos'=any(rights) and o.data->>'order_source' in ('direct','in_person')) then return;
   end if;
 else return;
 end if;
 raise exception 'Your team permissions do not include this action.' using errcode='42501';
end $$;

-- The receipt reviewer needs the order reference, amount, timing and receipt status.
create function elio.review_order_summary(value jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
 select coalesce(jsonb_object_agg(key,field),'{}'::jsonb) ||
   case when jsonb_typeof(value->'delivery_charge')='object' then jsonb_build_object('delivery_charge',
     (select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) from jsonb_each(value->'delivery_charge') d(k,v)
      where k in ('fee_cents','state','proof_status','proof_reference'))) else '{}'::jsonb end
 from jsonb_each(value) fields(key,field) where key in ('id','reference','revision','order_source','total_cents','created_at','review_submitted_at',
   'payment_reference','payment_status','fulfillment_status','proof_submitted','refund_label')
$$;

create function elio.staff_review_page(p jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
 with pending as materialized (
   select o,case when o.payment_status='paid' then coalesce((select max(h.at) from elio.history h where h.order_id=o.id and h.action='delivery_receipt_submitted'),o.created_at)
     else elio.payment_review_since(o) end as received from elio.orders o
   where elio.staff_can_open(o,array['payments']) and
     position(lower(left(coalesce(p->>'search',''),254)) in lower(o.reference))>0
 ), limits as (
   select count(*) as total,least(100,greatest(1,coalesce((p->>'limit')::int,50))) as size from pending
 ), paging as (
   select *,least(greatest(0,coalesce((p->>'page')::int,0)),greatest(0,(total-1)/size)) as page from limits
 ), shown as (
   select o,received from pending order by received,(o).id limit (select size from paging) offset (select size*page from paging)
 )
 select jsonb_build_object('orders',(select coalesce(jsonb_agg(elio.review_order_summary(elio.order_list_json(o)) order by received,(o).id),'[]'::jsonb) from shown),
   'total',total,'limit',size,'page',page) from paging
$$;

create function elio.team_permissions(p jsonb) returns text[]
language plpgsql immutable security invoker set search_path='' as $$
declare allowed constant text[]:=array['orders','payments','pos','stock']; selected text[];
begin
 perform elio.require(jsonb_typeof(p)='array','Choose staff permissions.');
 select array_agg(value order by value) into selected from jsonb_array_elements_text(p);
 perform elio.require(coalesce(cardinality(selected),0) between 1 and 4 and selected <@ allowed
   and array_position(selected,null) is null and cardinality(selected)=(select count(distinct key) from unnest(selected) x(key)),
   'Choose at least one valid staff permission.');
 return selected;
end $$;

revoke all on function elio.staff_can_open(elio.orders,text[]),elio.check_staff_action(text[],text,jsonb),
 elio.check_staff_service(text[],text,jsonb),elio.review_order_summary(jsonb),elio.staff_review_page(jsonb),elio.team_permissions(jsonb) from public,anon,authenticated,service_role;

do $migration$
declare original text; updated text; marker text;
begin
 original:=pg_get_functiondef('elio.dispatch(text,jsonb,text)'::regprocedure);
 marker:=' -- TLB_DELIVERY_OPTIONS_V1';
 perform elio.require(position(marker in original)>0,'Missing authorization entry point.');
 updated:=replace(original,'u uuid:=auth.uid(); role_name text;', 'rights text[]; u uuid:=auth.uid(); role_name text;');
 updated:=replace(updated,marker,$insert$
 -- A team change and a staff write must observe the same permission assignment.
 if u is not null then
   if p_action in ('save_staff','save_inventory','save_box_quantities','approve_payment','reject_payment','set_order_prepared',
     'set_fulfillment','save_delivery_tracking','send_pickup_reminder','add_staff_note','set_refund_label','review_email_alert',
     'edit_order','cancel_order','pos_create_order','pos_pay_order','pos_set_delivery_fee','pos_record_delivery_payment',
     'pos_reject_delivery_receipt','pos_close_cash','pos_open_cash','pos_cash_movement','calendar_sync_now')
     and exists(select 1 from elio.staff where user_id=u) then perform pg_advisory_xact_lock(841721950318::bigint);end if;
   select permissions into rights from elio.staff where user_id=u and role='staff';
 end if;
 if rights is not null and not (rights @> array['orders','payments','pos','stock']) then
   perform elio.check_staff_action(rights,p_action,p_payload);
   if p_action='admin_bootstrap' then p_payload:=p_payload||'{"scope":"core"}'::jsonb;end if;

 end if;
$insert$||marker);
 marker:='elio.order_json(o.id,role_name in (''owner'',''staff''),false)';
 perform elio.require(position(marker in updated)>0,'Missing private order read.');
 updated:=replace(updated,marker,'elio.order_json(o.id,role_name=''owner'' or (role_name=''staff'' and elio.staff_can_open(o,rights)),false)');
 -- Keep a staff member's own purchase or valid customer link on the customer details path.
 marker:='  return elio.customer_order_photos(elio.order_json(o.id,';
 perform elio.require(position(marker in updated)>0,'Missing customer order result.');
 updated:=replace(updated,marker,$insert$
  if rights is not null and not ('orders'=any(rights)) then
   if o.user_id=u or (length(coalesce(p_token,''))>=40 and extensions.digest(p_token,'sha256')=o.access_digest) then
    return elio.customer_order_photos(elio.order_json(o.id,false,false));
   end if;
   if 'payments'=any(rights) and not ('pos'=any(rights) and coalesce(o.data->>'order_source','website') in ('direct','in_person')) then
    return elio.review_order_summary(elio.order_json(o.id,true,false));
   end if;
  end if;
$insert$||marker);
 marker:='return elio.admin_order_page(p_action,p_payload);';
 perform elio.require(position(marker in updated)>0,'Missing dashboard order page.');
 updated:=replace(updated,marker,$insert$
  if rights is not null and not ('orders'=any(rights)) then return elio.staff_review_page(p_payload);end if;
  return elio.admin_order_page(p_action,p_payload);$insert$);
 marker:='return elio.order_json(oid,true,false);';
 perform elio.require(position(marker in updated)>0,'Missing saved order result.');
 updated:=replace(updated,marker,$insert$if p_action in ('approve_payment','reject_payment') and rights is not null and not ('orders'=any(rights))
  then return elio.review_order_summary(elio.order_json(oid,true,false));end if;
  return elio.order_json(oid,true,false);$insert$);
 marker:='then elio.admin_core_summary() else null end';
 perform elio.require(position(marker in updated)>0,'Missing dashboard summary.');
 updated:=replace(updated,marker,'and (rights is null or ''orders''=any(rights)) then elio.admin_core_summary() else null end');
 marker:='from elio.outbox order by created_at desc limit 100';
 perform elio.require(position(marker in updated)>0,'Missing dashboard email status.');
 updated:=replace(updated,marker,'from elio.outbox where rights is null or ''orders''=any(rights) order by created_at desc limit 100');
 marker:='return result||elio.faq_data(false)';
 perform elio.require(position(marker in updated)>0,'Missing dashboard return.');
 updated:=replace(updated,marker,$insert$
  result:=result||jsonb_build_object('staff_permissions',rights);
  if rights is not null and 'payments'=any(rights) and not (rights @> array['orders','pos']) then
   result:=result||jsonb_build_object('review_methods',(select coalesce(jsonb_agg(m->>'label'),'[]'::jsonb) from jsonb_array_elements(elio.direct_payment_methods()) m where (m->>'active')::boolean));
  end if;
  if rights is not null and not ('stock'=any(rights)) then
    result:=(result-'daily_box_limits'-'box_defaults'-'inventory_default')||jsonb_build_object('inventory','[]'::jsonb);
  end if;
  if rights is not null and not ('orders'=any(rights)) and not ('stock'=any(rights)) then
    result:=result||jsonb_build_object('products','[]'::jsonb,'categories','[]'::jsonb,'flavor_menus','{}'::jsonb,'zones','[]'::jsonb,
      'settings',jsonb_build_object('paused',result#>'{settings,paused}'));
  end if;
  if rights is not null and not ('orders'=any(rights)) then
    result:=result||jsonb_build_object('orders','[]'::jsonb,'email_status','[]'::jsonb,'reporting',jsonb_build_object(
      'overview_orders','[]'::jsonb,'attention','{"items":[],"total":0}'::jsonb,'order_summary',jsonb_build_object(
      'all',0,'upcoming',0,'today',0,'awaiting_payment',0,'review',case when 'payments'=any(rights) then (select count(*) from elio.orders queue_order where elio.staff_can_open(queue_order,array['payments'])) else 0 end)));
  end if;
  $insert$||marker);
 marker:='''email'',a.email,''role'',t.role)';
 perform elio.require(position(marker in updated)>0,'Missing team list.');
 updated:=replace(updated,marker,'''email'',a.email,''role'',t.role,''permissions'',case when t.role=''staff'' then t.permissions end)');
 marker:='   if v_role=''none'' then delete from elio.staff';
 perform elio.require(position(marker in updated)>0,'Missing team save.');
 updated:=replace(updated,marker,$insert$
   if p_payload ? 'expected' and (select jsonb_build_object('role',t.role,'permissions',case when t.role='staff' then t.permissions end)
       from elio.staff t where t.user_id=target_user) is distinct from nullif(p_payload->'expected','null'::jsonb) then
     raise exception 'Team access changed. Refresh the team and review the current permissions.';
   end if;
   if v_role='staff' and not (p_payload ? 'permissions') and not exists(select 1 from elio.staff where user_id=target_user and role='staff') then
     raise exception 'Choose staff permissions on the Team page before granting access.';
   end if;
$insert$||marker);
 marker:='   return jsonb_build_object(''user_id'',target_user,''email'',v_email,''role'',v_role);';
 perform elio.require(position(marker in updated)>0,'Missing team result.');
 updated:=replace(updated,marker,$insert$
   if v_role='staff' and p_payload ? 'permissions' then
     update elio.staff set permissions=elio.team_permissions(p_payload->'permissions') where user_id=target_user;
   end if;
$insert$||marker);
 marker:='return elio.pos_delivery_action(p_action,p_payload);';
 perform elio.require(position(marker in updated)>0,'Missing delivery receipt result.');
 updated:=replace(updated,marker,$insert$
  result:=elio.pos_delivery_action(p_action,p_payload);
  if rights is not null and not ('pos'=any(rights)) and not ('orders'=any(rights)) then return elio.review_order_summary(result);end if;
  return result;$insert$);
 execute updated;

 original:=pg_get_functiondef('elio.pos_delivery_action(text,jsonb)'::regprocedure);
 marker:='elsif p_action=''pos_record_delivery_payment'' then';
 perform elio.require(position(marker in original)>0,'Missing separate delivery receipt decision.');
 execute replace(original,marker,marker||$insert$
  if exists(select 1 from elio.staff st where st.user_id=auth.uid() and st.role='staff' and
    ((coalesce(charge->>'proof_status','')='under_review' and not ('payments'=any(st.permissions))) or
     (coalesce(charge->>'proof_status','')<>'under_review' and not ('pos'=any(st.permissions))))) then
    raise exception 'Payment review permission is required.' using errcode='42501';
  end if;
$insert$);
 original:=pg_get_functiondef('elio.service_dispatch(text,jsonb)'::regprocedure);
 marker:=' if p_action in (''read_pickup_proof'',''authorize_pickup_upload'',''commit_pickup_proof'')';
 perform elio.require(position(marker in original)>0,'Missing staff service entry point.');
 execute replace(original,marker,$insert$
 if u is not null then
   perform elio.check_staff_service(st.permissions,p_action,p_payload)
   from elio.staff st where st.user_id=u and st.role='staff' and not (st.permissions @> array['orders','payments','pos','stock']);
 end if;
$insert$||marker);
end $migration$;
