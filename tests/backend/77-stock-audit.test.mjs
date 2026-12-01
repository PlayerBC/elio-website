import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export default async function ({db,check,state}) {
  const h=state.h, {api,ids,scalar}=h;
  const month=await scalar("select (date_trunc('month',now() at time zone 'Asia/Manila')+interval '1 month')::date::text");
  const date=(await db.query(`select ($1::date+i)::text as date from generate_series(0,27) i
    where not exists(select 1 from elio.orders where fulfillment_date=$1::date+i)
    and not exists(select 1 from elio.daily_box_limits where fulfillment_date=$1::date+i) order by i desc limit 1`,[month])).rows[0].date;
  const flavor=await h.product({kind:'flavor',price_cents:0,lead_days:0});
  const fixed=await h.product({box_flavors:[flavor.id,flavor.id,flavor.id],lead_days:0});
  const custom=await h.product({kind:'custom_box',lead_days:0});
  const direct={order_source:'direct',method:'pickup',fulfillment_date:date,items:[h.item(fixed)],paid:false,buyer:{name:'Stock audit',phone:'09170000000'}};
  const catalog=async()=> (await api('pos_catalog',{date},ids.staff)).products;
  const expired=o=>db.query("update elio.orders set payment_deadline=clock_timestamp()-interval '1 minute' where id=$1",[o.id]);
  const setCap=(capacity,expected)=>api('save_monthly_box_default',{month,capacity,expected},ids.owner);
  const current=async()=> (await db.query('select capacity,available,configured from elio.inventory where date=$1 and product_id=$2',[date,flavor.id])).rows[0];
  const row=(capacity,expected,available=true)=>({product_id:flavor.id,date,capacity,expected,available});
  const save=entry=>api('save_inventory',{rows:[entry]},ids.staff);
  await setCap(1,null);
  await h.inventory(flavor,date,9);
  await check('Dated POS set and custom cards show the lower of remaining boxes and flavor stock, including an exhausted shared day',async()=>{
    for(const p of await catalog()) if(p.id===fixed.id||p.id===custom.id) assert.equal(p.remaining_boxes,1);
    const hold=await api('create_order',h.checkout(fixed,date),ids.customer);
    for(const id of [fixed.id,custom.id]){
      const p=(await catalog()).find(p=>p.id===id);
      assert.equal(p.remaining_boxes,0);assert.equal(p.stock_available,false);
    }
    assert.equal(await h.remaining(flavor,date),6);
    await h.action('cancel_order',hold,{reason:'Local audit'});
    await setCap(null,1);
    assert.equal((await catalog()).find(p=>p.id===fixed.id).remaining_boxes,3);
    await h.inventory(flavor,date,null);
    assert.equal((await catalog()).find(p=>p.id===fixed.id).remaining_boxes,null);
    await setCap(1,null);
    assert.equal((await catalog()).find(p=>p.id===fixed.id).remaining_boxes,1);
  })();
  await check('Direct catalog, quote and sale each release an expired website hold when they are the first subsequent request',async()=>{
    await h.inventory(flavor,date,3);
    for (const entry of ['catalog','quote','sale']) {
      const quote=await api('pos_quote',direct,ids.staff);
      const hold=await api('create_order',h.checkout(fixed,date),ids.customer);
      await assert.rejects(api('pos_quote',direct,ids.staff),/box limit|only 0 pieces/i);
      await expired(hold);
      let order;
      if(entry==='catalog') assert.equal((await catalog()).find(p=>p.id===fixed.id).remaining_boxes,1);
      if(entry==='quote') await api('pos_quote',direct,ids.staff);
      if(entry==='sale') order=await api('pos_create_order',{...direct,expected_quote:quote,idempotency_key:randomUUID()},ids.staff);
      assert.equal(await scalar('select fulfillment_status from elio.orders where id=$1',[hold.id]),'expired');
      assert.equal((await h.allocations(hold.id)).length,0);
      await catalog();
      assert.equal(await h.remaining(flavor,date),entry==='sale'?0:3);
      if(order)await h.action('cancel_order',order,{reason:'Local audit'});
    }
    const reviewed=await api('create_order',h.checkout(fixed,date),ids.customer);
    await h.proof(reviewed);await expired(reviewed);
    assert.equal((await catalog()).find(p=>p.id===fixed.id).remaining_boxes,0);
    assert.equal(await h.remaining(flavor,date),0);
    await h.action('cancel_order',await h.order(reviewed.id),{reason:'Local audit'});
    await setCap(null,1);
  })();
  await check('Flavor writes detect a changed limit, availability or inheritance and allow identical retries; combined changes are atomic',async()=>{
    await h.inventory(flavor,date,3);
    const original=await current();
    const first=row(9,original);await save(first);await save(first);
    await assert.rejects(save(row(12,original)),/flavor quantity changed/i);
    await assert.rejects(api('save_box_quantities',{rows:[row(20,original)],box_limits:[{date,capacity:8,expected:null,configured:false}]},ids.staff),/flavor quantity changed/i);
    assert.equal(await scalar('select elio.effective_box_limit($1::date)',[date]),null);
    const nine=await current();
    await save(row(null,nine,false));
    await assert.rejects(save(row(6,nine)),/flavor quantity changed/i);
    await save(row(null,await current()));
    await api('save_inventory',{rows:[row(20,original)],mode:'fill_unconfigured'},ids.staff);
    assert.deepEqual(await current(),{capacity:null,available:true,configured:true});
    await db.query('update elio.inventory set configured=false where product_id=$1 and date=$2',[flavor.id,date]);
    await assert.rejects(save(row(12,{capacity:null,available:true,configured:true})),/flavor quantity changed/i);
    await save(row(12,await current()));
    const observed=await current();
    const order=await api('create_order',h.checkout(fixed,date),ids.customer);
    await save(row(3,observed));assert.equal(await h.remaining(flavor,date),0);
    await assert.rejects(save(row(2,await current())),/already ordered/i);
    await h.action('cancel_order',order,{reason:'Local audit'});
  })();
  await check('Automatic flavor default detects stale settings and accepts safe retries',async()=>{
    const old=await scalar('select inventory_default from elio.settings where id');
    const target=old===8?7:8;
    const update=(quantity,expected)=>api('save_inventory_default',{quantity,expected},ids.owner);
    await update(target,old);await update(target,old);
    await assert.rejects(update(target+10,old),/default flavor quantity changed/i);
    assert.equal(await scalar('select inventory_default from elio.settings where id'),target);
    await update(old,target);
  })();
}
