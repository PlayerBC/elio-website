import assert from 'node:assert/strict';

export default async function ({db,check,state}) {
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
  await check('The public catalog exposes shopping settings only; private orders keep their payment instructions',async()=>{
    const h=state.h, {api,ids}=h;
    await db.exec('begin');
    try {
      const payment={label:'Example bank',account_name:'Test business',account_number:'000000001',note:''};
      await db.query(`update elio.settings set data=data||$1::jsonb where id`,[JSON.stringify({
        future_internal_setting:'sample',reminder_time:'09:00',payment_options:[payment],payment_instructions:'Private payment test'
      })]);
      for(const user of [null,ids.customer,ids.staff,ids.owner]){
        const {settings}=await api('catalog',{},user);
        for(const key of ['owner_email','reminder_time','reminders_enabled','edit_revision','payment_options_revision','payment_options','payment_note','payment_instructions','future_internal_setting']) {
          assert.equal(Object.hasOwn(settings,key),false,key+' is private');
        }
        for(const key of ['paused','pickup_address','fulfillment_weekdays','daily_box_remaining'])assert(Object.hasOwn(settings,key),key);
      }
      const date=await h.day(5);
      const f=await h.product({kind:'flavor',price_cents:0,lead_days:0});
      const box=await h.product({box_flavors:[f.id,f.id,f.id],lead_days:0});
      await h.inventory(f,date,8);
      const order=await api('create_order',h.checkout(box,date),ids.customer);
      const details=await api('get_order',{order_id:order.id},null,order.access_token);
      assert.deepEqual(details.payment_options,[payment]);
      assert.equal(details.payment_instructions,'Private payment test');
      const admin=await api('admin_bootstrap',{scope:'core'},ids.owner);
      assert.deepEqual(admin.settings.payment_options,[payment]);
      const matches=r=>r.product_id===f.id&&r.date===date;
      const publicStock=(await api('catalog')).inventory;
      assert.deepEqual(publicStock.find(matches),{product_id:f.id,date,available:true,capacity:5,remaining:5});
      assert.equal(admin.inventory.find(matches).capacity,8);assert.equal(admin.inventory.find(matches).reserved,3);
      const today=await h.day(0);
      assert(publicStock.every(r=>r.date>=today&&!Object.hasOwn(r,'reserved')&&!Object.hasOwn(r,'configured')));
      await h.inventory(f,date,null);assert.equal((await api('catalog')).inventory.find(matches).capacity,null);
      await h.inventory(f,date,8,false);assert.equal((await api('catalog')).inventory.find(matches).remaining,0);
    } finally {await db.exec('rollback');}
  })();
}
