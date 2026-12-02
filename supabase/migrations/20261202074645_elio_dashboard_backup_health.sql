-- Include the minimum recovery status in the overview that the owner already loads.
do $migration$
declare
 definition text := pg_get_functiondef('elio.dispatch(text,jsonb,text)'::regprocedure);
 marker text := $old$'orders_mode',case when p_payload->>'scope'='core'$old$;
begin
 perform elio.require(length(definition)-length(replace(definition,marker,''))=length(marker),'Unexpected dashboard bootstrap.');
 execute replace(definition,marker,$new$'backup_health',case when role_name='owner' and p_payload->>'scope'='core' then
   (select jsonb_build_object('state',health.state,'last_success_at',health.last_success_at)
    from jsonb_to_record(elio.order_backup_status()) as health(state text,last_success_at timestamptz))
   else null end,
 $new$||marker);
end $migration$;
