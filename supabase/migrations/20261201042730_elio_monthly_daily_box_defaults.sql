begin;

-- A month supplies one limit per fulfillment day. A date override can explicitly
-- be unlimited, so checking whether the override exists matters.
create table elio.monthly_box_defaults (
  month_start date primary key check (extract(day from month_start)=1),
  capacity integer not null check (capacity between 0 and 1000000)
);
alter table elio.monthly_box_defaults enable row level security;
revoke all on table elio.monthly_box_defaults from public,anon,authenticated,service_role;

create function elio.effective_box_limit(day date) returns integer
language sql stable security invoker set search_path='' as $$
  select case when d.fulfillment_date is not null then d.capacity else m.capacity end
  from (values (day)) target(fulfillment_date)
  left join elio.daily_box_limits d using (fulfillment_date)
  left join elio.monthly_box_defaults m on m.month_start=date_trunc('month',target.fulfillment_date)::date
$$;

create function elio.box_defaults_json() returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(month_start,capacity),'{}'::jsonb)
  from elio.monthly_box_defaults
  where month_start between date_trunc('month',now() at time zone 'Asia/Manila')::date
    and (date_trunc('month',now() at time zone 'Asia/Manila')+interval '1 month')::date
$$;

create function elio.save_monthly_box_default(payload jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  month_key date;
  first_month date:=date_trunc('month',now() at time zone 'Asia/Manila')::date;
  new_capacity integer;
  previous_capacity integer;
begin
  perform elio.assert_staff(auth.uid(),true);
  perform elio.require(elio.is_verified(auth.uid()),'A verified owner account is required.');
  perform elio.require(payload->>'month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])-01$','Choose a valid lineup month.');
  month_key:=(payload->>'month')::date;
  perform elio.require(month_key in (first_month,(first_month+interval '1 month')::date),'Choose this month or next month.');
  perform elio.require(payload ? 'capacity' and (payload->'capacity'='null'::jsonb or
    (jsonb_typeof(payload->'capacity')='number' and payload->>'capacity' ~ '^[0-9]{1,7}$')),
    'Enter a whole daily box limit or leave it blank for no limit.');
  new_capacity:=(payload->>'capacity')::integer;
  perform elio.require(new_capacity is null or new_capacity between 0 and 1000000,'Enter a box limit from 0 to 1,000,000.');
  perform pg_advisory_xact_lock(841721950318::bigint);
  select capacity into previous_capacity from elio.monthly_box_defaults where month_start=month_key;
  if previous_capacity is distinct from new_capacity then
    perform elio.require(payload ? 'expected' and to_jsonb(previous_capacity) is not distinct from nullif(payload->'expected','null'::jsonb),
      'The monthly box default changed. Refresh Daily quantities and review it.');
    if new_capacity is null then
      delete from elio.monthly_box_defaults where month_start=month_key;
    else
      insert into elio.monthly_box_defaults(month_start,capacity) values(month_key,new_capacity)
        on conflict(month_start) do update set capacity=excluded.capacity;
    end if;
  end if;
  return jsonb_build_object('box_defaults',elio.box_defaults_json());
end $$;
revoke all on function elio.effective_box_limit(date), elio.box_defaults_json(),
  elio.save_monthly_box_default(jsonb) from public,anon,authenticated,service_role;

do $migration$
declare definition text; hook text;
begin
  definition:=pg_get_functiondef('elio.check_daily_box_limit(jsonb,date,uuid)'::regprocedure);
  hook:='select capacity into maximum from elio.daily_box_limits where fulfillment_date=day;';
  perform elio.require(strpos(definition,hook)>0,'Missing order capacity lookup.');
  execute replace(definition,hook,'maximum:=elio.effective_box_limit(day);');

  definition:=pg_get_functiondef('elio.daily_box_limits_json(boolean)'::regprocedure);
  hook:=$h$return (select coalesce(jsonb_object_agg(fulfillment_date,greatest(0,capacity-elio.booked_boxes(fulfillment_date))),'{}'::jsonb)
    from elio.daily_box_limits where capacity is not null and fulfillment_date between first_day and last_day);$h$;
  perform elio.require(strpos(definition,hook)>0,'Missing catalog capacity lookup.');
  execute replace(definition,hook,$h$return (select coalesce(jsonb_object_agg(day,greatest(0,capacity-elio.booked_boxes(day))),'{}'::jsonb)
    from (select first_day+n as day,elio.effective_box_limit(first_day+n) as capacity
      from generate_series(0,last_day-first_day) n) dates where capacity is not null);$h$);

  definition:=pg_get_functiondef('elio.save_box_limits(jsonb,text)'::regprocedure);
  hook:=$h$if found and (mode='fill_unconfigured' or prior.capacity is not distinct from maximum) then continue; end if;$h$;
  perform elio.require(strpos(definition,hook)>0,'Missing per-date override update.');
  execute replace(definition,hook,$h$if entry->'inherit'='true'::jsonb then
      if prior.fulfillment_date is null or mode='fill_unconfigured' then continue; end if;
      perform elio.require(entry->'configured'='true'::jsonb and entry ? 'expected'
        and prior.capacity is not distinct from (entry->>'expected')::integer,
        'The box limit changed. Refresh Daily quantities and review the selected dates.');
      delete from elio.daily_box_limits where fulfillment_date=day;
      continue;
    end if;
    $h$||hook);

  definition:=pg_get_functiondef('elio.dispatch(text,jsonb,text)'::regprocedure);
  hook:=$h$result:=jsonb_build_object('daily_box_limits',elio.daily_box_limits_json(true),$h$;
  perform elio.require(strpos(definition,hook)>0,'Missing dashboard box limits.');
  definition:=replace(definition,hook,hook||$h$'box_defaults',elio.box_defaults_json(),$h$);
  hook:=$h$if p_action='save_inventory_default' then$h$;
  perform elio.require(strpos(definition,hook)>0,'Missing inventory default action.');
  execute replace(definition,hook,$h$if p_action='save_monthly_box_default' then return elio.save_monthly_box_default(p_payload); end if;
 $h$||hook);
end $migration$;
commit;
