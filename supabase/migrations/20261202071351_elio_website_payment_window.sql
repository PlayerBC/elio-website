-- The customer gets thirty minutes from placement to submit payment proof.
-- Actual stored deadlines continue to govern checkout, calendar and stock.
do $migration$
declare definition text:=pg_get_functiondef('elio.dispatch(text,jsonb,text)'::regprocedure);
  before_value text:='submitted_at+interval ''15 minutes''';
begin
  perform elio.require(length(definition)-length(replace(definition,before_value,''))=length(before_value),'Unexpected website order deadline.');
  execute replace(definition,before_value,'submitted_at+interval ''30 minutes''');
end $migration$;
alter table elio.orders alter column payment_deadline set default now()+interval '30 minutes';

-- Honor active reservations during rollout, including maintenance-paused clocks.
update elio.orders set payment_deadline=payment_deadline+interval '15 minutes'
where payment_status='awaiting_payment' and fulfillment_status='pending_confirmation'
  and coalesce(data->>'order_source','website') not in ('direct','in_person')
  and payment_deadline=created_at+interval '15 minutes'
  and elio.maintenance_deadline(payment_deadline,created_at,statement_timestamp())>statement_timestamp();
