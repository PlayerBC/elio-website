import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {createGoogleCalendar,calendarId,eventBody,calendarDescription,CalendarError} from '../supabase/functions/calendar-sync/google.ts';
import {syncCalendar} from '../supabase/functions/calendar-sync/handler.ts';
import {calendarCopy,calendarMonth,filteredCalendarOrders,calendarSummary} from '../dist/assets/admin/order-calendar.js';
const order={id:'00000000-0000-4000-8000-000000000001',reference:'ELIO-FIXTURE',date:'2026-09-30',method:'delivery',status:'confirmed',buyer:{name:'Buyer',email:'fixture@example.test',phone:'09170000000'},recipient:{name:'<Recipient>',phone:'09171111111'},address:{line1:'12 Test St',locality:'Makati'},items:[{name:'Box',quantity:2}],window:'9 AM – 6 PM'};
const job={order_id:order.id,event_id:'elio00000000000040008000000000000001g0',desired:order};
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const secret=JSON.stringify({type:'service_account',client_email:'test@fixture.iam.gserviceaccount.com',private_key:privateKey.export({type:'pkcs8',format:'pem'}),project_id:'fixture'});
function fixture(sequence){const calls=[];let tokens=0;const client=createGoogleCalendar({getEnv:name=>name==='GA_SERVICE_ACCOUNT_JSON'?secret:'',request:async(url,options)=>{
 if(url==='https://oauth2.googleapis.com/token'){tokens++;const claims=JSON.parse(Buffer.from(new URLSearchParams(options.body).get('assertion').split('.')[1],'base64url'));assert.equal(claims.scope,'https://www.googleapis.com/auth/calendar.events');return Response.json({access_token:'test-token',token_type:'Bearer',expires_in:3600});}
 calls.push({url:new URL(url),...options});const item=sequence.shift();assert.ok(item,'Unexpected request');assert.equal(options.method,item.method);return item.status===204?new Response(null,{status:204}):Response.json(item.data||{},{status:item.status||200});
 }});return {client,calls,tokens:()=>tokens};}
const owned={etag:'old',extendedProperties:{private:{elio_source:'elio-orders',elio_order_id:order.id}}};
assert.equal(calendarId('https://calendar.google.com/calendar/embed?src=elio.cheesecakes%40gmail.com'),'elio.cheesecakes@gmail.com');
assert.throws(()=>calendarId('https://evil.test/'),CalendarError);
const body=eventBody(order,job.event_id);assert.equal(body.end.date,'2026-10-01');assert.equal(body.colorId,'5');assert.match(body.description,/&lt;Recipient&gt;/);assert.deepEqual(body.attendees,[]);assert.equal(body.visibility,'default');
assert.equal(eventBody({...order,method:'pickup'},job.event_id).colorId,'5');
for(const method of ['pickup','delivery']){
 const paid=eventBody({...order,method,payment_status:'paid'},job.event_id);
 assert.equal(paid.colorId,'5');
 assert.match(paid.summary,method==='pickup'?/Pickup/:/Delivery/);
}
for(const payment_status of ['awaiting_payment','under_review','rejected']){
 const unpaid=eventBody({...order,payment_status,status:'pending_confirmation'},job.event_id);
 assert.equal(unpaid.colorId,'1');
 assert.equal(unpaid.visibility,'default');
 assert.match(unpaid.summary,/^Unpaid · /);
 assert.match(unpaid.description,/Payment: /);
 assert.equal(unpaid.id,job.event_id);
 assert.equal(new URL(unpaid.source.url).searchParams.get('order'),order.id);
}
{
 const f=fixture([{method:'GET',data:owned},{method:'PUT',data:{etag:'now-paid'}}]);
 await f.client.sync('elio@example.test',{...job,desired:{...order,payment_status:'paid'}});
 const update=JSON.parse(f.calls.at(-1).body);
 assert.equal(update.id,job.event_id);
 assert.equal(update.colorId,'5');
 assert.doesNotMatch(update.summary,/Unpaid/);
}
const album='a'.repeat(64);
{
 const packedOrder={...order,items:[
  {name:'Trio',quantity:2,selection_labels:[
   {group_id:'flavors',label:'Matcha',quantity:2},
   {group_id:'insulated-bag',group:'Add an insulated bag with ice?',label:'Yes · Insulated bag + ice (recommended)',quantity:1}
  ]},
  {name:'Signature box',quantity:1,selection_labels:[
   {group_id:'previous-question',group:'Add an insulated bag with ice? We recommend it for longer trips.',label:'No',quantity:1}
  ]},
  {name:'Gift note',quantity:1,selection_labels:[{group:'Include a card?',label:'No',quantity:1}]},
  {name:'Legacy box',quantity:1,selection_labels:['Packaging: 1 × Paper bag only']}
 ]};
 const details=eventBody(packedOrder,job.event_id).description;
 assert.match(details,/2 × Trio\n  2 × Matcha\n  Insulated · Yes\n1 × Signature box\n  Insulated · No\n1 × Gift note\n  1 × No\n1 × Legacy box\n  Insulated · No\n/);
 assert.doesNotMatch(details,/recommended|We recommend|Paper bag only/);
 assert.doesNotMatch(body.description,/Insulated/);
 assert.match(calendarDescription({...packedOrder,items:[{name:'Trio',quantity:1,selection_labels:[
  {group_id:'insulated-bag',label:'No · Paper bag only',quantity:1}
 ]}]}),/Insulated · No/);
 const f=fixture([{method:'GET',data:owned},{method:'PUT',data:{etag:'packing-refreshed'}}]);
 await f.client.sync('elio@example.test',{...job,desired:packedOrder});
 const updated=JSON.parse(f.calls.at(-1).body);
 assert.equal(updated.id,job.event_id);
 assert.equal(updated.description,details);
}
const referenced={...order,method:'pickup',photo_count:2,photo_share:album,instructions:'Keep <cold>',items:[{name:'Custom cake',quantity:1,description:'Write Happy Birthday'}]};
const described=eventBody(referenced,job.event_id).description;
assert.match(described,/Order notes: Keep &lt;cold&gt;/);assert.match(described,/Happy Birthday/);
assert(described.includes('https://eliocheesecakes.com/order-photos.html#photos='+album));
assert(!eventBody({...referenced,photo_count:0},job.event_id).description.includes(album));assert(!eventBody({...referenced,photo_share:'invalid'},job.event_id).description.includes('<a'));
assert(calendarSummary(referenced).includes('2 order reference photos'));assert(!calendarSummary(referenced).includes(album));
for(const method of ['pickup','delivery']){
 const completed=eventBody({...order,method,status:'completed'},job.event_id);
 assert.equal(completed.colorId,'8');assert.match(completed.summary,/^✓ Completed · /);
 assert.equal(completed.visibility,'default');
 assert.match(completed.summary,method==='pickup'?/Pickup/:/Delivery · Makati/);
 assert.equal(completed.status,'confirmed');assert.equal(completed.start.date,order.date);assert.equal(completed.id,job.event_id);
}
assert.match(calendarCopy(order),/Delivery address: 12 Test St, Makati/);assert.equal(calendarMonth('2024-02').days,29);
assert.equal(filteredCalendarOrders([order],{search:'makati'}).length,1);
{
 const sample={...order,total_cents:93000,buyer:{...order.buyer,social_platform:'Instagram',social_username:'@mia.santos'},
  pickup_address:'Private kitchen address',window:'10am – 8pm',instructions:'Call at the gate',
  items:[{name:'Build your own box',quantity:1,selection_labels:[{label:'Vanilla',quantity:2},{label:'Matcha',quantity:1}],flavor_contents:[{name:'Do not repeat',quantity:3}]}]};
 for(const method of ['pickup','delivery']){
  const value={...sample,method},summary=calendarDescription(value),event=eventBody(value,job.event_id);
  assert.equal(calendarSummary(value),summary);assert.equal(calendarCopy(value),summary);
  assert.match(summary,/Social media: Instagram · @mia.santos/);assert.match(summary,/Amount: ₱930.00/);
  assert.match(summary,/2 × Vanilla, 1 × Matcha/);assert.doesNotMatch(summary,/Do not repeat|Email:|Window:|Pickup location:|Reschedule|Buyer phone:/);
  if(method==='pickup'){
   assert.equal(event.location,'');assert.doesNotMatch(summary,/Private kitchen|Recipient:|Delivery address:/);assert.match(summary,/Order notes: Call at the gate/);
   assert.deepEqual(summary.split('\n').filter(s=>s.includes(':')).map(s=>s.split(':')[0]),['Customer name','Phone number','Social media','Order ID','Order details','Amount','Order notes']);
  }else{assert.equal(event.location,'12 Test St, Makati');assert.match(summary,/Recipient: <Recipient>/);assert.match(summary,/Delivery instructions: Call at the gate/);}
 }
 const sameRecipient={...sample,recipient:{name:sample.buyer.name,phone:sample.buyer.phone}};
 assert.doesNotMatch(calendarDescription(sameRecipient),/Recipient:|Recipient phone:/);
 assert.match(calendarDescription({...sample,buyer:{...sample.buyer,social_platform:'na',social_username:'N/A'},total_cents:0}),/Social media: Not provided/);
 assert.match(calendarDescription({...sample,total_cents:0}),/Amount: ₱0.00/);
}
{
 const f=fixture([{method:'GET',data:owned},{method:'PUT',data:{etag:'completed'}}]);
 await f.client.sync('elio@example.test',{...job,desired:{...order,status:'completed'}});
 const update=JSON.parse(f.calls.at(-1).body);
 assert.equal(update.id,job.event_id);assert.equal(update.colorId,'8');assert.match(update.summary,/^✓ Completed/);
 assert(!f.calls.some(c=>c.method==='DELETE'),'Completing an order keeps the same event');
}
{
 const f=fixture([{method:'GET',data:{nextSyncToken:'cursor'}},{method:'GET',status:410}]);
 assert.deepEqual((await f.client.changes('elio@example.test',null,null)).changes,[]);
 assert.equal((await f.client.changes('elio@example.test','expired',null)).reset,true);assert.equal(f.tokens(),1);
}
{
 const f=fixture([{method:'GET',status:404},{method:'POST',status:409},{method:'GET',data:owned},{method:'PUT',data:{etag:'updated'}}]);
 assert.equal((await f.client.sync('elio@example.test',job)).etag,'updated');
 assert(f.calls.filter(c=>c.method!=='GET').every(c=>c.url.searchParams.get('sendUpdates')==='none'));
}
{
 const f=fixture([{method:'GET',data:{etag:'unrelated'}}]);await assert.rejects(f.client.sync('elio@example.test',job),e=>e.code==='conflict');assert.equal(f.calls.length,1);
 const removed=fixture([{method:'GET',data:owned},{method:'DELETE',status:204}]);await removed.client.sync('elio@example.test',{...job,desired:null});
 const deleted=fixture([{method:'GET',status:410}]);assert.equal((await deleted.client.sync('elio@example.test',job)).recreate,true);
}
{
 const f=fixture([{method:'POST',status:201},{method:'PUT',status:403,data:{error:{message:'secret provider message'}}},{method:'DELETE',status:204}]);
 await assert.rejects(f.client.verify('elio@example.test'),e=>e.code==='access'&&!e.message.includes('secret'));assert.equal(f.calls.at(-1).method,'DELETE');
 const disabled=fixture([{method:'GET',status:403,data:{error:{details:[{reason:'SERVICE_DISABLED'}]}}}]);await assert.rejects(disabled.client.changes('elio@example.test',null,null),e=>e.code==='api_disabled');
}
{
 const actions=[];const dispatch=async(action,payload)=>{actions.push({action,payload});if(action==='calendar_begin')return {connected:true,calendar_id:'fixture@example.test',lease_token:'lease'};if(action==='calendar_jobs')return [job,{...job,event_id:'bad'}];return {};};
 await syncCalendar({changes:async()=>({changes:[],next_sync:'cursor'}),sync:async(id,j)=>{if(j.event_id==='bad')throw new CalendarError('quota');return {etag:'success'};}},dispatch);
 assert(actions.some(a=>a.action==='calendar_ack'));assert.equal(actions.find(a=>a.action==='calendar_fail').payload.error,'quota');assert.equal(actions.at(-1).action,'calendar_finish');
}
console.log('PASS calendar: staff-calendar visibility, payment colors, copy helpers, OAuth scope, empty calendars, expired cursors, duplicate recovery, event ownership, deletion, connection cleanup, retries.');
