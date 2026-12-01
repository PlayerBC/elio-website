begin;

-- POS reads and writes can be the first request after a website hold expires.
create function elio.refresh_order_stock() returns void
language plpgsql volatile security invoker set search_path='' as $$
begin
  if exists (select 1 from elio.orders
      where coalesce(data->>'order_source','website') not in ('in_person','direct')
        and payment_status='awaiting_payment' and fulfillment_status='pending_confirmation'
        and elio.maintenance_deadline(payment_deadline,created_at,clock_timestamp())<=clock_timestamp())
      or elio.default_inventory_needs_refresh() then
    perform pg_advisory_xact_lock(841721950318::bigint);
    perform elio.expire_orders();
    perform elio.prepare_default_inventory();
  end if;
end $$;
revoke all on function elio.refresh_order_stock() from public,anon,authenticated,service_role;

do $migration$
declare definition text; hook text;
begin
  definition:=replace(pg_get_functiondef('elio.dispatch(text,jsonb,text)'::regprocedure),chr(13),'');
  hook:=$old$if p_action in ('catalog','quote') and (
   exists(select 1 from elio.orders where coalesce(data->>'order_source','website') not in ('in_person','direct')
    and payment_status='awaiting_payment' and fulfillment_status='pending_confirmation'
    and elio.maintenance_deadline(payment_deadline,created_at,clock_timestamp())<=clock_timestamp())
   or elio.default_inventory_needs_refresh()) then
   perform pg_advisory_xact_lock(841721950318::bigint);
   perform elio.expire_orders();
   perform elio.prepare_default_inventory();
  end if;$old$;
  perform elio.require(strpos(definition,hook)>0,'Missing catalog stock refresh.');
  execute replace(definition,hook,$new$if p_action in ('catalog','quote') then perform elio.refresh_order_stock(); end if;$new$);

  definition:=pg_get_functiondef('elio.pos_catalog(date)'::regprocedure);
  hook:='perform elio.prepare_default_inventory();';
  perform elio.require(strpos(definition,hook)>0,'Missing POS catalog stock refresh.');
  execute replace(definition,hook,'perform elio.refresh_order_stock();');

  definition:=pg_get_functiondef('elio.pos_quote(jsonb,uuid)'::regprocedure);
  hook:=$old$if p_payload->>'order_source'='in_person' then return elio.pos_event_quote(p_payload,p_original);end if;$old$;
  perform elio.require(strpos(definition,hook)>0,'Missing POS source selection.');
  execute replace(definition,hook,hook||chr(10)||' perform elio.refresh_order_stock();');

  definition:=pg_get_functiondef('elio.catalog_product(jsonb,date)'::regprocedure);
  hook:='return v||jsonb_build_object(''stock_available'',available,';
  perform elio.require(strpos(definition,hook)>0,'Missing dated product availability.');
  execute replace(definition,hook,$new$if p_date is not null and p->>'kind' in ('set','custom_box') then
   declare daily_limit integer:=elio.effective_box_limit(p_date);
   begin
    if daily_limit is not null then
     boxes:=least(boxes,greatest(0,daily_limit-elio.booked_boxes(p_date)));
     available:=available and boxes>0;
    end if;
   end;
  end if;
  $new$||hook);

  definition:=pg_get_functiondef('elio.save_daily_quantities(jsonb)'::regprocedure);
  hook:='insert into elio.inventory(product_id,date,capacity,available)';
  perform elio.require(strpos(definition,hook)>0,'Missing flavor quantity update.');
  execute replace(definition,hook,$new$if x ? 'expected' then
    declare previous jsonb; desired jsonb:=jsonb_build_object('capacity',cap,'available',coalesce((x->>'available')::boolean,true),'configured',true);
    begin
      select jsonb_build_object('capacity',i.capacity,'available',i.available,'configured',i.configured)
        into previous from elio.inventory i where i.product_id=product and i.date=day;
      if previous is distinct from desired then
        perform elio.require(coalesce(previous,'null'::jsonb)=x->'expected',
          'The flavor quantity changed. Refresh Daily quantities and review the selected dates.');
      end if;
    end;
  end if;
  $new$||hook);

  definition:=pg_get_functiondef('elio.save_inventory_default(jsonb)'::regprocedure);
  hook:='update elio.settings set inventory_default=quantity where id;';
  perform elio.require(strpos(definition,hook)>0,'Missing automatic flavor stock update.');
  execute replace(definition,hook,$new$if p_payload ? 'expected' then
    perform elio.require(exists(select 1 from elio.settings where id and
      (inventory_default=quantity or to_jsonb(inventory_default)=p_payload->'expected')),
      'The default flavor quantity changed. Refresh Daily quantities and review it.');
  end if;
  $new$||hook);
end $migration$;

commit;
