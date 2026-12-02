import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export default async function({db,check,state}){
 const h=state.h,prefix='FLOW-'+randomUUID().slice(0,8);
 const query=(action,p,user=h.ids.staff)=>h.rawApi(action,p,user);
 await check('The core dashboard exposes only backup health to owners and omits private Drive connection details',async()=>{
  const status=await query('order_backup_status',{},h.ids.owner);
  const owner=await query('admin_bootstrap',{scope:'core'},h.ids.owner);
  assert.deepEqual(owner.backup_health,{state:status.state,last_success_at:status.last_success_at});
  assert.equal((await query('admin_bootstrap',{scope:'core'})).backup_health,null);
  assert.equal((await query('admin_bootstrap',{},h.ids.owner)).backup_health,null);
 })();
 await check('POS history searches past the old 200-order boundary and paginates within the selected channel',async()=>{
  await db.query(`insert into elio.orders(id,reference,created_at,fulfillment_date,method,payment_status,fulfillment_status,data,idempotency_key,access_digest,access_encrypted,request_hash,payment_deadline)
   select gen_random_uuid(),$1||'-'||lpad(n::text,3,'0'),now()-n*interval '1 minute',current_date,'pickup','paid','completed',
    jsonb_build_object('order_source',case when n=202 then 'in_person' else 'direct' end,'buyer',jsonb_build_object('name','Fixture '||n),'total_cents',n),
    gen_random_uuid(),extensions.digest(n::text,'sha256'),decode('00','hex'),'isolated-history-test','infinity'
   from generate_series(1,202) n`,[prefix]);
  const search={order_source:'direct',page:0,search:prefix};
  let all=[],page=0,result;
  do{result=await query('pos_orders',{...search,page:page++});assert(result.orders.length<=25);all.push(...result.orders);}while(result.has_more);
  assert.equal(page,9);assert.equal(all.length,201);assert.equal(new Set(all.map(o=>o.id)).size,201);
  assert.equal(all.at(-1).reference,prefix+'-201');assert.equal(all.at(-1).total_cents,201);
  assert.equal((await query('pos_orders',{...search,search:prefix+'-201'})).orders.length,1);
  assert.equal((await query('pos_orders',{...search,order_source:'in_person'})).orders.length,1);
  for(const user of [null,h.ids.customer])await assert.rejects(query('pos_orders',search,user));
 })();
 await check('Payment queue ages and next receipt follow upload time across page boundaries',async()=>{
  const {rows}=await db.query("select id,reference from elio.orders where reference in ($1,$2) order by reference",[prefix+'-001',prefix+'-002']);
  await db.query("update elio.orders set created_at=now()-case when id=$1 then interval '3 hours' else interval '4 hours' end,payment_status='under_review',fulfillment_status='pending_confirmation' where id in ($1,$2)",rows.map(r=>r.id));
  await db.query("insert into elio.history(order_id,actor,action,at) values ($1,'system','proof_submitted',now()-interval '2 hours'),($2,'system','proof_submitted',now()-interval '30 seconds')",rows.map(r=>r.id));
  const filter={task:'review',search:prefix,limit:1},first=await query('admin_order_page',filter),second=await query('admin_order_page',{...filter,page:1});
  assert.deepEqual([first.orders[0].id,second.orders[0].id],rows.map(r=>r.id));
  assert(Date.parse(first.orders[0].review_submitted_at)<Date.parse(second.orders[0].review_submitted_at));
  assert.deepEqual((await query('admin_order_ids',filter)).ids,rows.map(r=>r.id));
 })();
}

