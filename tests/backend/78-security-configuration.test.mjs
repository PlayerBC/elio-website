import assert from 'node:assert/strict';

export default async function ({db,check}) {
  await check('Application tables and private helpers keep their intended browser access after all migrations',async()=>{
    const failures=await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='elio' and c.relkind in ('r','p') and (not c.relrowsecurity
        or has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE')
        or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE'))`);
    assert.deepEqual(failures.rows,[]);
    const browserFunctions=await db.query(`select distinct proname from pg_proc where pronamespace='elio'::regnamespace
      and (has_function_privilege('anon',oid,'EXECUTE') or has_function_privilege('authenticated',oid,'EXECUTE'))
      order by proname`);
    assert.deepEqual(browserFunctions.rows.map(r=>r.proname),['dispatch']);
    const searchPaths=await db.query(`select proname from pg_proc where pronamespace='elio'::regnamespace and
      (prosecdef or proname in ('report_integer','admin_order_matches')) and
      not coalesce(proconfig @> array['search_path=""'],false)`);
    assert.deepEqual(searchPaths.rows,[]);
  })();
}
