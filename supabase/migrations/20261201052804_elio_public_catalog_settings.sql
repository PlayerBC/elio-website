begin;

-- Passing a new owner setting to the browser must require an explicit decision.
create function elio.public_catalog_settings(settings jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(settings)
    where key in ('shop_name','site_url','paused','pause_message','production_weekdays','fulfillment_weekdays',
      'nonproduction_dates','blocked_dates','pickup_blocked_dates','delivery_blocked_dates','cutoff_time',
      'pickup_hours','pickup_address','pickup_instructions','delivery_window','contact_email','contact_phone')
$$;
revoke all on function elio.public_catalog_settings(jsonb) from public,anon,authenticated,service_role;

do $migration$
declare definition text:=pg_get_functiondef('elio.dispatch(text,jsonb,text)'::regprocedure);
  hook text:=$old$'settings',(s-'owner_email')||jsonb_build_object('daily_box_remaining'$old$;
begin
  perform elio.require(strpos(definition,hook)>0,'Missing public catalog settings projection.');
  execute replace(definition,hook,$new$'settings',elio.public_catalog_settings(s)||jsonb_build_object('daily_box_remaining'$new$);
end $migration$;

commit;
