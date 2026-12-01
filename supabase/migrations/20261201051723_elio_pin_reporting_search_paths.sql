begin;

-- Both reporting helpers use built-ins and explicitly qualified application objects.
alter function elio.report_integer(jsonb) set search_path='';
alter function elio.admin_order_matches(elio.orders,jsonb) set search_path='';

commit;
