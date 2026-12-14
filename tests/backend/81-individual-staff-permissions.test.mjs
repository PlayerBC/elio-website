import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export default async function({db,check,state}){
  const h=state.h,rights=['orders','payments','pos','stock'];
  const actor=randomUUID(),email='team-'+actor+'@example.test',prefix='PERM-'+actor.slice(0,6);
  const api=(action,p={},user=actor,token=null)=>h.rawApi(action,p,user,token);
  const save=(permissions,extra={})=>api('save_staff',{email,role:'staff',permissions,...extra},h.ids.owner);
  const denied=promise=>assert.rejects(promise,error=>error.code==='42501');
  const get=(id,user=actor,token=null)=>api('get_order',{order_id:id},user,token);
  const pending=randomUUID(),paid=randomUUID(),direct=randomUUID(),buyerOwned=randomUUID(),tokens=new Map();
  await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())',[actor,email]);
  async function makeOrder(id,source,status,owner=null){
    const token=randomUUID()+randomUUID();tokens.set(id,token);
    await db.query(`insert into elio.orders(id,user_id,reference,fulfillment_date,method,payment_status,fulfillment_status,data,idempotency_key,access_digest,access_encrypted,request_hash,payment_deadline,proof_path,payment_reference)
      values ($1,$2,$3,current_date,'pickup',$4,$5,$6::jsonb,gen_random_uuid(),extensions.digest($7,'sha256'),extensions.pgp_sym_encrypt($7,(select token_key from elio.secrets where id)),'isolated-team-test',now()+interval '30 minutes',$8,'TEST')`,
      [id,owner,prefix+'-'+id.slice(0,5),status,status==='under_review'?'pending_confirmation':'confirmed',
       JSON.stringify({order_source:source,total_cents:23000,buyer:{name:'Isolated fixture',email:'shopper@example.test'}}),token,status==='under_review'?id+'/test.png':null]);
  }
  try{
    await check('Verified owner assigns specific permissions and concurrent edits preserve the newer selection',async()=>{
      const member=(await api('list_staff',{},h.ids.owner)).find(p=>p.user_id===h.ids.staff);
      assert.deepEqual([...member.permissions].sort(),rights);
      await denied(api('list_staff',{},h.ids.customer));await denied(api('save_staff',{email,role:'owner'},h.ids.customer));
      await assert.rejects(api('save_staff',{email,role:'staff'},h.ids.owner),/choose staff permissions/i);
      for(const bad of [[],['admin'],['stock','stock'],[null],'orders']){
        await assert.rejects(save(bad));assert.equal(await h.scalar('select count(*)::int from elio.staff where user_id=$1',[actor]),0);
      }
      await assert.rejects(api('save_staff',{email:'unverified@example.test',role:'staff',permissions:['stock']},h.ids.owner),/verif/i);
      await save(['stock'],{expected:null});
      await assert.rejects(save(['pos'],{expected:null}),/changed/i);
      await save(['orders','stock'],{expected:{role:'staff',permissions:['stock']}});
      await api('save_staff',{email,role:'staff'},h.ids.owner);
      assert.deepEqual((await api('list_staff',{},h.ids.owner)).find(p=>p.user_id===actor).permissions,['orders','stock']);
      await denied(api('save_staff',{email,role:'owner'}));
    })();
    const flavor=await h.product({kind:'flavor'}),stockDate=await h.day(3);
    await makeOrder(pending,'website','under_review');await makeOrder(paid,'website','paid');
    await makeOrder(direct,'direct','paid');await makeOrder(buyerOwned,'website','paid',actor);
    await check('All 15 permission combinations enforce order, POS, review, signed receipt and stock access independently',async()=>{
      for(let mask=1;mask<16;mask++){
        const selected=rights.filter((key,i)=>mask&(1<<i)),has=key=>selected.includes(key);
        await save(selected);const boot=await api('admin_bootstrap',{scope:'core'});assert.deepEqual(boot.staff_permissions,selected);
        if(!has('orders')){assert.deepEqual(boot.orders,[]);assert.deepEqual(boot.reporting.overview_orders,[]);assert.deepEqual(boot.email_status,[]);}
        if(!has('stock')){assert.deepEqual(boot.inventory,[]);assert.equal(boot.box_defaults,undefined);}
        const page=api('admin_order_page',{task:'all',search:prefix});
        if(has('orders'))assert.equal((await page).total,4);
        else if(has('payments')){const result=await page;assert.deepEqual(result.orders.map(o=>o.id),[pending]);assert.equal(result.orders[0].buyer,undefined);}
        else await denied(page);
        for(const [id,allowed] of [[paid,has('orders')],[pending,has('orders')||has('payments')],[direct,has('orders')||has('pos')]]){
          if(allowed)assert.equal((await get(id)).id,id);else await denied(get(id));
        }
        const pos=api('pos_orders',{order_source:'direct',search:prefix,page:0});
        if(has('pos'))assert.deepEqual((await pos).orders.map(o=>o.id),[direct]);else await denied(pos);
        const receipt=h.service('authorize_proof_read',{order_id:pending,user_id:actor});
        if(has('payments'))assert.equal((await receipt).path,pending+'/test.png');else await denied(receipt);
        const stock=api('save_inventory',{mode:'replace',rows:[{product_id:flavor.id,date:stockDate,capacity:12,available:true}]});
        if(has('stock'))await stock;else await denied(stock);
      }
    })();
    await check('Private customer links and own orders remain usable while staff-only fields and unrelated orders stay scoped',async()=>{
      await save(['stock']);
      assert.equal((await get(paid,actor,tokens.get(paid))).buyer.name,'Isolated fixture');
      assert.equal((await get(buyerOwned)).proof_path,null);
      assert.equal((await get(pending,actor,tokens.get(pending))).proof_path,null);
      await denied(api('pos_payment_link',{order_id:paid}));await denied(h.service('order_photo_list',{user_id:actor,order_id:direct}));
      await save(['pos']);await denied(api('pos_payment_link',{order_id:paid}));await denied(h.service('authorize_pickup_upload',{user_id:actor,order_id:paid}));
      await save(['payments']);const summary=await get(pending);
      assert.equal(summary.proof_submitted,true);assert.equal(summary.total_cents,23000);
      for(const key of ['buyer','history','proof_path','address'])assert.equal(summary[key],undefined);
      assert.equal((await get(pending,actor,tokens.get(pending))).buyer.name,'Isolated fixture');
    })();
    await check('Delivery receipt review needs payment access and cash capture without a receipt needs POS',async()=>{
      await db.query(`update elio.orders set method='delivery', delivery_receipt_path=$2,data=data||'{"delivery_charge":{"state":"quoted","recipient":"elio","fee_cents":7000,"proof_status":"under_review","proof_reference":"Delivery receipt"}}'::jsonb where id=$1`,[direct,direct+'/delivery.png']);
      const decision={order_id:direct,revision:(await h.order(direct)).revision,idempotency_key:randomUUID(),method:'cash'};
      await save(['pos']);await denied(api('pos_record_delivery_payment',decision));
      await save(['payments']);const queue=await api('admin_order_page',{search:prefix});assert(queue.orders.some(o=>o.id===direct&&o.delivery_charge?.fee_cents===7000));
      assert.equal((await h.service('read_delivery_receipt',{order_id:direct,user_id:actor})).path,direct+'/delivery.png');
      await denied(h.service('authorize_proof_read',{order_id:direct,user_id:actor}));
      await denied(api('pos_set_delivery_fee',{order_id:direct}));
      const saved=await api('pos_record_delivery_payment',decision);assert.equal(saved.delivery_charge.proof_status,'accepted');assert.equal(saved.buyer,undefined);
      assert.equal((await api('pos_record_delivery_payment',decision)).delivery_charge.state,'paid');
      assert(!(await api('admin_order_page',{search:prefix})).orders.some(o=>o.id===direct));
      await denied(api('pos_record_delivery_payment',{...decision,idempotency_key:randomUUID()}));
    })();
    await check('Only payment reviewers can approve pending proof and revoked access takes effect on the next request',async()=>{
      const payload={order_id:pending,revision:(await h.order(pending)).revision,idempotency_key:randomUUID()};
      for(const key of ['orders','pos','stock']){await save([key]);await denied(api('approve_payment',payload));await denied(api('reject_payment',{...payload,reason:'test'}));}
      await save(['payments']);const saved=await api('approve_payment',payload);assert.equal(saved.payment_status,'paid');assert.equal(saved.buyer,undefined);
      const history=await db.query("select actor from elio.history where order_id=$1 and action='approve_payment'",[pending]);
      assert.deepEqual(history.rows,[{actor}]);
      await denied(get(pending));await denied(h.service('authorize_proof_read',{user_id:actor,order_id:pending}));
      await api('save_staff',{email,role:'none',expected:{role:'staff',permissions:['payments']}},h.ids.owner);
      await denied(api('admin_bootstrap'));assert.equal((await get(buyerOwned)).id,buyerOwned);
    })();
  } finally{
    await db.query('delete from elio.staff where user_id=$1',[actor]);
  }
}
