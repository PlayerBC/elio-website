begin;

create table elio.guest_checkout_starts (
  submission_key uuid primary key,
  email_key bytea not null,
  phone_key bytea not null,
  started_at timestamptz not null
);
alter table elio.guest_checkout_starts enable row level security;
revoke all on elio.guest_checkout_starts from public, anon, authenticated, service_role;
create index guest_checkout_email_time on elio.guest_checkout_starts (email_key, started_at desc);
create index guest_checkout_phone_time on elio.guest_checkout_starts (phone_key, started_at desc);
create index guest_checkout_expiry on elio.guest_checkout_starts (started_at);

create function elio.guest_checkout_keys(buyer jsonb)
returns table (email_key bytea, phone_key bytea)
language sql stable strict security invoker set search_path='' as $$
  with contact as (
    select lower(btrim(buyer->>'email')) as email,
      regexp_replace(buyer->>'phone', '[^0-9]', '', 'g') as digits,
      btrim(buyer->>'phone') as phone
  )
  select extensions.hmac('guest-checkout/email/' || email, token_key, 'sha256'),
         extensions.hmac('guest-checkout/phone/' || case
           when digits like '00%' then substr(digits, 3)
           when phone not like '+%' and digits ~ '^09[0-9]{9}$' then '63' || substr(digits, 2)
           when phone not like '+%' and digits ~ '^9[0-9]{9}$' then '63' || digits
           else digits end, token_key, 'sha256')
  from contact cross join elio.secrets where id
$$;
revoke all on function elio.guest_checkout_keys(jsonb) from public, anon, authenticated, service_role;

create function elio.record_guest_checkout(buyer jsonb, submission uuid, submitted_at timestamptz)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare
  keys record;
  cutoff timestamptz := submitted_at - interval '10 minutes';
  third_latest timestamptz;
  wait_seconds integer;
  wait_minutes integer;
begin
  select * into strict keys from elio.guest_checkout_keys(buyer);
  -- The third most recent start for either contact determines when its next slot opens.
  select greatest(
    (select s.started_at from elio.guest_checkout_starts s
     where s.email_key=keys.email_key and s.started_at>cutoff order by s.started_at desc offset 2 limit 1),
    (select s.started_at from elio.guest_checkout_starts s
     where s.phone_key=keys.phone_key and s.started_at>cutoff order by s.started_at desc offset 2 limit 1)
  ) into third_latest;
  if third_latest is not null then
    wait_seconds := ceil(extract(epoch from (third_latest - cutoff)))::integer;
    wait_minutes := ceil(wait_seconds / 60.0)::integer;
    raise sqlstate 'PGRST' using
      message=json_build_object('code','PT429','message',format(
        'You can place up to 3 guest orders in 10 minutes. Please try again in %s %s.',
        wait_minutes,case when wait_minutes=1 then 'minute' else 'minutes' end))::text,
      detail=json_build_object('status',429,'headers',json_build_object('Retry-After',wait_seconds::text))::text;
  end if;
  delete from elio.guest_checkout_starts where started_at<=cutoff;
  insert into elio.guest_checkout_starts(submission_key,email_key,phone_key,started_at)
    values(submission,keys.email_key,keys.phone_key,submitted_at);
end
$$;
revoke all on function elio.record_guest_checkout(jsonb,uuid,timestamptz) from public, anon, authenticated, service_role;

-- Use the checkout lock for the cutover. Recent reservations count immediately.
select pg_advisory_xact_lock(841721950318::bigint);
insert into elio.guest_checkout_starts(submission_key,email_key,phone_key,started_at)
select o.idempotency_key, k.email_key, k.phone_key, o.created_at
from elio.orders o cross join lateral elio.guest_checkout_keys(o.data->'buyer') k
where o.created_at>clock_timestamp()-interval '10 minutes' and o.user_id is null
  and coalesce(o.data->>'order_source','website')='website' and o.idempotency_key is not null
  and k.email_key is not null and k.phone_key is not null;

-- This point is inside the existing stock transaction, after replay and contact validation.
-- Quote, stock or downstream failures roll back the start as well as the order.
do $migration$
declare
  definition text := pg_get_functiondef('elio.dispatch(text,jsonb,text)'::regprocedure);
  hook text := 'q:=elio.calculate_quote(p_payload,u,null,false,submitted_at);';
begin
  perform elio.require((length(definition)-length(replace(definition,hook,'')))=length(hook),
    'Expected one website checkout quote hook.');
  execute replace(definition,hook,$new$if u is null then
    perform elio.record_guest_checkout(p_payload->'buyer',v_key,submitted_at);
  end if;
  q:=elio.calculate_quote(p_payload,u,null,false,submitted_at);$new$);
end $migration$;

commit;
