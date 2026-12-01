import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export default async function({db,check,state}) {
  const h=state.h, {api,ids,scalar}=h;
  const today=await h.day(0), month=today.slice(0,7)+'-01';
  const next=await scalar("select ($1::date+interval '1 month')::date::text",[month]);
  // Other suites share this database. Only use dates with no orders or overrides.
  const days=(await db.query(`select ($1::date+i)::text as day from generate_series(0,27) i
    where not exists (select 1 from elio.daily_box_limits where fulfillment_date=$1::date+i)
    and not exists (select 1 from elio.orders where fulfillment_date=$1::date+i)
    order by i limit 3`,[next])).rows.map(r=>r.day);
  assert.equal(days.length,3);
  const [first,second,third]=days;
  const save=(key,capacity,expected=null,user=ids.owner)=>api('save_monthly_box_default',{month:key,capacity,expected},user);
  const change=(date,capacity,expected=null,configured=false,inherit=false)=>({date,capacity,expected,configured,...(inherit?{inherit:true}:{})});
  const dates=(box_limits,mode='replace')=>api('save_box_quantities',{rows:[],box_limits,mode},ids.staff);
  const publicRemaining=async()=> (await api('catalog')).settings.daily_box_remaining;
  const effective=date=>scalar('select elio.effective_box_limit($1::date)',[date]);
  const booked=async date=>Number(await scalar('select elio.booked_boxes($1::date)',[date]));
  const a=await h.product({kind:'flavor',name:'Stock test vanilla',price_cents:0,lead_days:0});
  const b=await h.product({kind:'flavor',name:'Stock test matcha',price_cents:0,lead_days:0});
  const fixed=await h.product({kind:'set',box_flavors:[a.id,a.id,b.id],lead_days:0});
  const custom=await h.product({kind:'custom_box',lead_days:0});
  const mixed=[h.item(fixed),h.item(custom,1,{flavors:{[a.id]:1,[b.id]:2}})];
  const direct=(date,items)=>({order_source:'direct',method:'pickup',fulfillment_date:date,items,paid:false,buyer:{name:'Local stock test',phone:'09170000000'}});
  const quoteWeb=(date,items)=>api('quote',h.checkout(fixed,date,{items}),ids.customer);
  const quotePos=(date,items)=>api('pos_quote',direct(date,items),ids.staff);
  await check('Only verified owners can change a bookable month; bounds, stale writes and idempotent retries are enforced',async()=>{
    for (const user of [null,ids.staff,ids.customer,ids.unverified]) await assert.rejects(save(next,20,null,user),/authorized|owner|staff/i);
    await assert.rejects(h.as(ids.customer,()=>db.query('select * from elio.monthly_box_defaults')),/permission denied/);
    for (const value of [-1,1.25,1000001,'20',false,{}]) await assert.rejects(save(next,value),/whole|box limit/i);
    for (const key of [null,'2000-01-01',next.slice(0,7)+'-02','2099-12-01']) await assert.rejects(save(key,20),/month/i);
    const defaults=(await save(next,20)).box_defaults;
    assert.equal(defaults[next],20);
    assert.deepEqual((await save(next,20)).box_defaults,defaults);
    await assert.rejects(save(next,15,19),/default changed/i);
    assert.deepEqual((await api('admin_bootstrap',{scope:'core'},ids.owner)).box_defaults,defaults);
    await save(month,1000000);
    assert.equal(await effective(first),20);
    assert.equal((await api('admin_bootstrap',{scope:'core'},ids.staff)).box_defaults[month],1000000);
    await save(month,null,1000000);
  })();
  await check('Every day inherits its own capacity; finite, sold-out and unlimited dates survive monthly changes and can return to automatic',async()=>{
    await dates([change(second,0),change(third,null)]);
    await save(next,12,20);
    let remaining=await publicRemaining();
    assert.equal(remaining[first],12);assert.equal(remaining[second],0);assert.equal(remaining[third],undefined);
    await dates([change(second,5,0,true)]);
    await save(next,0,12);
    remaining=await publicRemaining();
    assert.equal(remaining[first],0);assert.equal(remaining[second],5);assert.equal(remaining[third],undefined);
    await dates([change(second,null,5,true,true)],'fill_unconfigured');
    assert.equal(await effective(second),5);
    await assert.rejects(dates([change(third,null,null,true,true),change(second,null,3,true,true)]),/limit changed/);
    assert.equal(await effective(third),null);
    await dates([change(second,null,5,true,true),change(third,null,null,true,true)]);
    assert.equal(await effective(second),0);assert.equal(await effective(third),0);
    await dates([change(second,null,5,true,true)]); // Retry after reverting the override.
    await save(next,null,0);assert.equal((await publicRemaining())[second],undefined);
    await save(next,20);assert.equal((await publicRemaining())[third],20);
  })();
  await check('Fixed and custom boxes aggregate repeated flavor pieces across lines; both channels reject precisely the binding cap',async()=>{
    let previous=20;
    for (const [boxes,vanilla,matcha,expected] of [
      [null,null,null,null],[2,3,3,null],[3,4,4,null],[1,10,10,/box limit/i],
      [0,10,10,/box limit/i],[3,2,10,/Stock test vanilla/i],[3,10,2,/Stock test matcha/i],
      [null,0,null,/Stock test vanilla/i],[3,null,0,/Stock test matcha/i],[1,0,0,/box limit/i],
    ]) {
      await save(next,boxes,previous);previous=boxes;
      await h.inventory(a,first,vanilla);await h.inventory(b,first,matcha);
      for (const quote of [quoteWeb,quotePos]) {
        if (expected) await assert.rejects(quote(first,mixed),expected);
        else assert.equal((await quote(first,mixed)).items.length,2);
      }
      assert.equal(await booked(first),0);
    }
    await save(next,2,previous);
  })();
  await check('Website and direct POS share the monthly default per day; duplicate attempts, expiration, and cancellation release exactly the right stock',async()=>{
    for (const date of [first,second]) {await h.inventory(a,date,6);await h.inventory(b,date,6);}
    const items=[h.item(fixed)],payload=h.checkout(fixed,first,{items});
    const web=await api('create_order',payload,ids.customer);
    assert.equal((await api('create_order',payload,ids.customer)).id,web.id);
    const posPayload=direct(first,[h.item(custom,1,{flavors:{[b.id]:3}})]);
    const posRequest={...posPayload,expected_quote:await api('pos_quote',posPayload,ids.staff),idempotency_key:randomUUID()};
    const pos=await api('pos_create_order',posRequest,ids.staff);
    assert.equal((await api('pos_create_order',posRequest,ids.staff)).id,pos.id);
    assert.equal(await h.remaining(a,first),4);assert.equal(await h.remaining(b,first),2);
    let remaining=await publicRemaining();assert.equal(remaining[first],0);assert.equal(remaining[second],2);
    await assert.rejects(api('create_order',h.checkout(fixed,first),ids.customer),/box limit/i);
    const secondDay=await api('create_order',h.checkout(fixed,second,{items:[h.item(fixed,2)]}),ids.customer);
    assert.equal((await publicRemaining())[second],0);
    await db.query("update elio.orders set payment_deadline=now()-interval '1 minute' where id=$1",[web.id]);
    remaining=await publicRemaining();assert.equal(remaining[first],1);assert.equal(remaining[second],0);
    assert.equal(await h.remaining(a,first),6);assert.equal(await h.remaining(b,first),3);
    await save(next,0,2);
    assert.equal((await publicRemaining())[first],0);assert.equal(await booked(first),1);
    await h.action('cancel_order',pos,{reason:'Local stock test'});assert.equal(await booked(first),0);
    await h.action('cancel_order',secondDay,{reason:'Local stock test'});
    await save(next,null,0);
    assert.equal(await h.remaining(a,second),6);assert.equal(await h.remaining(b,second),6);
    assert.equal((await publicRemaining())[first],undefined);
  })();
}
