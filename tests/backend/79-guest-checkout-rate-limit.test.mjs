import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

function rateLimited(error) {
  assert.equal(error.code,'PGRST');
  const body=JSON.parse(error.message), response=JSON.parse(error.detail);
  assert.equal(body.code,'PT429');
  assert.match(body.message,/up to 3 guest orders in 10 minutes\. Please try again in \d+ minutes?\./);
  assert.equal(response.status,429);
  const seconds=Number(response.headers['Retry-After']);
  assert(Number.isInteger(seconds)&&seconds>0&&seconds<=600);
  return true;
}

export default async function ({db,check,state}) {
  const h=state.h, {api,ids,scalar}=h;
  const dates=(await db.query(`select day::date::text as date
    from generate_series(date_trunc('month',now() at time zone 'Asia/Manila')+interval '1 month',
                         date_trunc('month',now() at time zone 'Asia/Manila')+interval '1 month 27 days','1 day') day
    where elio.effective_box_limit(day::date) is null order by day desc limit 2`)).rows;
  const [date,otherDate]=dates.map(d=>d.date);
  const flavor=await h.product({kind:'flavor',price_cents:0,lead_days:0});
  const box=await h.product({box_flavors:[flavor.id,flavor.id,flavor.id],lead_days:0});
  await h.inventory(flavor,date,250);await h.inventory(flavor,otherDate,250);
  const buyer=n=>({name:'Guest checkout fixture',email:`guest-window-${n}@example.test`,
    phone:'0918'+String(n).padStart(7,'0'),social_platform:'na',social_username:'N/A'});
  const payload=(contact,changes={})=>h.checkout(box,date,{buyer:contact,...changes});
  const create=(contact,changes={})=>api('create_order',payload(contact,changes));
  const totals=()=>scalar(`select jsonb_build_array((select count(*) from elio.orders),
    (select count(*) from elio.outbox),(select count(*) from elio.allocations),
    (select count(*) from elio.guest_checkout_starts),elio.booked_boxes($1),elio.capacity_remaining($2,$1))`,[date,flavor.id]);
  const countStart=key=>scalar('select count(*)::int from elio.guest_checkout_starts where submission_key=$1',[key]);

  await check('Guest quota counts orders across dates, preserves paid-order access and does not reserve stock on rejection',async()=>{
    const contact=buyer(1),first=payload(contact,{items:[h.item(box,4)]});
    const saved=await api('create_order',first);
    assert.equal(saved.payment_status,'awaiting_payment');
    assert.equal(await scalar("select payment_deadline-created_at=interval '30 minutes' from elio.orders where id=$1",[saved.id]),true);
    await create(contact,{fulfillment_date:otherDate});
    await create(contact);
    const fourth=payload(contact), before=await totals();
    await assert.rejects(api('create_order',fourth),rateLimited);
    assert.deepEqual(await totals(),before);
    assert.equal(await countStart(fourth.idempotency_key),0);
    assert.equal((await api('create_order',first)).id,saved.id);
    await assert.rejects(api('create_order',{...first,instructions:'Different order'}),/different checkout/);
    assert.deepEqual(await totals(),before);
    assert.equal((await api('get_order',{order_id:saved.id},null,saved.access_token)).id,saved.id);
    assert((await api('quote',fourth)).total_cents>0);
    const proof=await h.proof(saved);
    assert.equal(proof.payment_status,'under_review');
    assert.equal((await h.action('approve_payment',await h.order(saved.id))).payment_status,'paid');
    await assert.rejects(api('create_order',fourth),rateLimited);
    assert.equal((await api('create_order',fourth,ids.customer)).payment_status,'awaiting_payment');
    assert.equal(await countStart(fourth.idempotency_key),0);
    const direct={order_source:'direct',method:'pickup',fulfillment_date:date,items:[h.item(box)],paid:false,buyer:contact};
    const directKey=randomUUID();
    const pos=await api('pos_create_order',{...direct,expected_quote:await api('pos_quote',direct,ids.staff),idempotency_key:directKey},ids.staff);
    assert(pos.id);assert.equal(await countStart(directKey),0);
  })();

  await check('Each buyer contact has an independent allowance, including Philippine mobile formats and email case',async()=>{
    const a=buyer(2), b=buyer(3), c=buyer(4);
    await create(a);
    await create({...a,phone:b.phone});
    await create({...b,phone:c.phone});
    // Two matching emails and one matching phone still leave this buyer a slot.
    await create({...a,phone:c.phone});
    await assert.rejects(create({...a,email:a.email.toUpperCase(),phone:buyer(5).phone}),rateLimited);
    await create({...c,phone:c.phone});
    const digits=c.phone.slice(1);
    for(const phone of ['+63 '+digits.slice(0,3)+' '+digits.slice(3),'0063'+digits,digits]){
      await assert.rejects(create({...buyer(6),phone}),rateLimited);
    }
    assert((await create(buyer(7))).id);
  })();

  await check('Failed validation, inventory and quote checks leave the guest allowance available for a corrected checkout',async()=>{
    const contact=buyer(8), start=payload(contact);
    await assert.rejects(api('create_order',{...start,buyer:{...contact,phone:'invalid'}}),/valid buyer contact/);
    await assert.rejects(api('create_order',{...start,items:[h.item(box,200)]}),/only .* pieces|quantity/i);
    const quote=await api('quote',start);
    await assert.rejects(api('create_order',{...start,expected_quote:{...quote,total_cents:1}}),/changed since review/);
    assert.equal(await countStart(start.idempotency_key),0);
    const order=await api('create_order',start);
    const edited=await h.action('edit_order',await h.order(order.id),{changes:{buyer:buyer(9)},reason:'Fixture contact correction'});
    await h.action('cancel_order',edited,{reason:'Fixture cancellation'});
    await create(contact);await create(contact);
    await assert.rejects(create(contact),rateLimited);
  })();

  await check('Website proof is accepted near minute thirty and an overdue unpaid order releases its stock',async()=>{
    const timely=await create(buyer(21)),late=await create(buyer(22));
    await db.query("update elio.orders set created_at=now()-interval '29 minutes 50 seconds',payment_deadline=now()+interval '10 seconds' where id=$1",[timely.id]);
    const before=await h.remaining(flavor,date);
    assert.equal((await h.proof(timely)).payment_status,'under_review');
    await db.query("update elio.orders set created_at=now()-interval '31 minutes',payment_deadline=now()-interval '1 minute' where id in ($1,$2)",[late.id,timely.id]);
    await assert.rejects(h.proof(late),/deadline|expired|accept|awaiting/i);
    await api('catalog');
    assert.equal((await h.order(late.id)).fulfillment_status,'expired');
    assert.equal((await h.order(timely.id)).payment_status,'under_review');
    assert.equal(await h.remaining(flavor,date),before+3);
  })();

  await check('The rolling window opens precisely at ten minutes and Retry-After covers both contact keys',async()=>{
    const contact=buyer(10),other=buyer(11);
    // Use a fixed server-side clock in this isolated function test.
    const record=(who,seconds)=>db.query(`select elio.record_guest_checkout($1::jsonb,$2,
      timestamptz '2001-01-01 00:00:00+00'+$3::int*interval '1 second')`,[JSON.stringify(who),randomUUID(),seconds]);
    for(const t of [0,120,180])await record(contact,t);
    for(const t of [30,150,210])await record(other,t);
    await assert.rejects(record({...contact,phone:other.phone},599),err=>{
      rateLimited(err);assert.equal(JSON.parse(err.detail).headers['Retry-After'],'31');return true;
    });
    await record(contact,600);
    await assert.rejects(record(contact,601),err=>{
      rateLimited(err);assert.equal(JSON.parse(err.detail).headers['Retry-After'],'119');return true;
    });
    await record(other,630);
  })();
}
