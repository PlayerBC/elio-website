begin;

create function elio.public_shop_availability() returns jsonb
language sql stable security invoker set search_path='' as $$
  with stock as materialized (
    select i.product_id,i.date,i.available,
      case when i.available then elio.capacity_remaining(i.product_id,i.date) else 0 end as remaining
    from elio.inventory i join elio.products p on p.id=i.product_id
    where i.date >= (now() at time zone 'Asia/Manila')::date
      and i.date < (date_trunc('month',now() at time zone 'Asia/Manila')+interval '2 months')::date
      and p.deleted_at is null and coalesce((p.data->>'active')::boolean,false)
      and (p.data->>'kind' is distinct from 'flavor' or
        (coalesce((p.data->>'in_rotation')::boolean,false) and not coalesce((p.data->>'collection_hidden')::boolean,false)
          and elio.flavor_in_lineup(i.product_id,i.date)))
  )
  -- Older shop clients use capacity=null to recognize unlimited stock.
  select coalesce(jsonb_agg(jsonb_build_object('product_id',product_id,'date',date,'available',available,
    'capacity',remaining,'remaining',remaining) order by date,product_id),'[]'::jsonb) from stock
$$;
revoke all on function elio.public_shop_availability() from public,anon,authenticated,service_role;

do $migration$
declare definition text:=pg_get_functiondef('elio.dispatch(text,jsonb,text)'::regprocedure);
  hook text:=$old$'inventory',elio.inventory_json());$old$;
begin
  perform elio.require(strpos(definition,hook)>0,'Missing public catalog inventory projection.');
  execute replace(definition,hook,$new$'inventory',elio.public_shop_availability());$new$);
end $migration$;

commit;
