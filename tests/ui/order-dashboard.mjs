import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {dateInManila,addDays} from '../../dist/assets/shop/shop-rules.js';
const require=createRequire(import.meta.url),{chromium}=require(join(process.env.PLAYWRIGHT_PACKAGE_ROOT||resolve('node_modules'),'playwright'));
const root=resolve('dist'),out=resolve('test-results/order-dashboard'),origin='https://order-dashboard.test';await mkdir(out,{recursive:true});
const date=addDays(dateInManila(),2),month=dateInManila().slice(0,7),nextMonth=new Date(Number(month.slice(0,4)),Number(month.slice(5)),2).toISOString().slice(0,7),results=[];
const session=id=>id?{user:{id,email:id+'@example.test',email_confirmed_at:'2026-10-01',user_metadata:{}},access_token:'test-only'}:null;
function fixture(){
 const settings={paused:false,production_weekdays:[0,1,2,3,4,5,6],fulfillment_weekdays:[0,1,2,3,4,5,6],blocked_dates:[],pickup_blocked_dates:[],delivery_blocked_dates:[],cutoff_time:'',payment_options:[{label:'Sample account',account_name:'Sample only',account_number:'0000000000'}]},flavors=[{id:'vanilla',name:'Vanilla',slug:'vanilla',active:true,in_rotation:true,collection_hidden:false,kind:'flavor',price_cents:0,photos:[],option_groups:[]}];
 const product={id:'box',name:'Vanilla Trio',active:true,kind:'set',price_cents:105000,min_quantity:1,lead_days:0,photos:[],option_groups:[],box_flavors:['vanilla','vanilla','vanilla'],flavor_contents:[{product_id:'vanilla',quantity:3}]};
 const order={id:'order1',reference:'ELIO-SAMPLE',revision:1,order_source:'website',method:'pickup',fulfillment_date:date,created_at:new Date().toISOString(),payment_deadline:new Date(Date.now()+3600000).toISOString(),payment_status:'awaiting_payment',fulfillment_status:'pending_confirmation',buyer:{name:'Sample customer',email:'customer@example.test',phone:'09170000000',social_platform:'na',social_username:'N/A'},items:[{product_id:'box',name:'Vanilla Trio',quantity:1,selections:{},flavor_contents:[{product_id:'vanilla',name:'Vanilla',quantity:3}],unit_price_cents:105000,line_total_cents:105000}],subtotal_cents:105000,discount_cents:0,delivery_cents:0,total_cents:105000,payment_options:settings.payment_options,history:[]};
 const inventory=[{product_id:'vanilla',date,capacity:60,remaining:60,reserved:0,available:true,configured:true}];
 return {session:session('owner-a'),settings,flavors,product,order,otherOrder:{...structuredClone(order),id:'order2',reference:'ELIO-OTHER'},catalog:{settings,flavors,products:[product],categories:[],inventory,zones:[]},inventory,menus:[month,nextMonth].map(m=>({month:m+'-01',flavor_ids:['vanilla'],published:true})),calls:[],discount:10500,expiredPromo:false,bootstrapError:null,readError:null,mutationError:null,failAfterMutation:false,gates:new Map(),role:'owner'};
}
const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH,headless:true});
let currentTest;
async function make(width=1440){
 const data=fixture(),context=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block',reducedMotion:'reduce'}),errors=[];
 await context.addInitScript(()=>{localStorage.setItem('elio-newsletter-popup-v1',JSON.stringify({state:'submitted',firstVisit:Date.now(),updatedAt:Date.now()}));localStorage.setItem('elio-analytics-choice-v1',JSON.stringify({value:'denied',expires:Date.now()+86400000}));});
 await context.exposeBinding('fixtureSession',()=>({data:{session:data.session,user:data.session?.user},error:null}));
 await context.exposeBinding('fixtureRpc',async(_,{action,payload={}})=>{
  data.calls.push({action,payload:structuredClone(payload)});const gate=data.gates.get(action);if(gate)await gate;
  const ok=result=>({data:structuredClone(result),error:null}),fail=error=>({data:null,error});
  if(action==='catalog')return ok(data.catalog);
  if(action==='list_staff')return ok(data.team??[]);
  if(action==='save_staff'){
    const existing=data.team.find(person=>person.email===payload.email);
    if(existing)Object.assign(existing,{role:payload.role,permissions:payload.permissions});
    return ok({});
  }
  if(action==='admin_order_page'&&data.rights){
    assert.equal(payload.task,'review');
    const orders=[data.order,data.otherOrder].filter(o=>o.payment_status==='under_review'||o.delivery_charge?.proof_status==='under_review');
    return ok({orders,total:orders.length,page:0,limit:50});
  }
  if(action==='get_order'){if(data.readError)return fail(data.readError);return ok([data.order,data.otherOrder,...(data.extraOrders||[])].find(o=>o.id===payload.order_id));}
  if(action==='save_delivery_tracking'){
   const order=[data.order,data.otherOrder].find(o=>o.id===payload.order_id);
   assert(payload.idempotency_key&&order.revision===payload.revision);
   order.delivery_tracking_url=payload.tracking_url;order.revision++;return ok(order);
  }
  if(action==='admin_bootstrap'){if(data.bootstrapError)return fail(data.bootstrapError);return ok({role:data.role,...(data.rights?{staff_permissions:data.rights,review_methods:['GCash'],orders_mode:'scoped',reporting:{order_summary:{review:data.order.payment_status==='under_review'?1:0},overview_orders:[],attention:{items:[],total:0}}}:{}),backup_health:data.backupHealth??null,products:[data.product,...data.flavors],categories:[],inventory:data.inventory,promos:[],zones:[],orders:[data.order,data.otherOrder,...(data.extraOrders||[])],settings:data.settings,staff:[],inventory_default:60,flavor_menus:{current_month:month+'-01',next_month:nextMonth+'-01',menus:data.menus},email_status:[]});}
  if(action==='pos_record_delivery_payment'){
   assert.equal(payload.method,'GCash');assert.equal(payload.revision,data.order.revision);assert(payload.idempotency_key);
   Object.assign(data.order.delivery_charge,{state:'paid',proof_status:'accepted'});data.order.revision++;return ok(data.order);
  }
  if(action==='set_fulfillment'){const order=[data.order,data.otherOrder,...(data.extraOrders||[])].find(o=>o.id===payload.order_id);assert(payload.idempotency_key);if(payload.revision!==order.revision)return fail({code:'P0001',message:'Order changed. Reload and review.'});order.fulfillment_status=payload.status;order.revision++;return ok(order);}
  if(action==='quote'){if(data.expiredPromo&&payload.promo_code)return fail({message:'This code has expired.',code:'P0001'});const discount=payload.promo_code?data.discount:0;return ok({...data.order,discount_cents:discount,total_cents:105000-discount,promo_snapshot:payload.promo_code?{code:payload.promo_code}:null});}
  if(action==='save_inventory'){if(data.mutationError)return fail(data.mutationError);for(const row of payload.rows){const old=data.inventory.find(i=>i.product_id===row.product_id&&i.date===row.date);if(old&&row.capacity<old.reserved)return fail({message:'Stock is reserved by another order.',code:'P0001'});if(old)Object.assign(old,row,{configured:true});else data.inventory.push({...row,remaining:row.capacity,reserved:0,configured:true});}return ok(data.inventory);}
  if(action==='preview_edit_order')return ok({...data.order,...payload.changes});
  if(['approve_payment','reject_payment','edit_order'].includes(action)){
   if(data.mutationError)return fail(data.mutationError);
   const order=[data.order,data.otherOrder,...(data.extraOrders||[])].find(o=>o.id===payload.order_id);
   assert(payload.idempotency_key);if(payload.revision!==order.revision)return fail({code:'P0001',message:'Order changed. Reload and review.'});
   if(action==='approve_payment')Object.assign(order,{payment_status:'paid',fulfillment_status:'confirmed',paid_amount_cents:order.total_cents});
   else if(action==='reject_payment'){assert(payload.reason.trim());Object.assign(order,{payment_status:'rejected',fulfillment_status:'cancelled'});}
   else Object.assign(order,payload.changes);
   order.revision++;if(data.failAfterMutation)data.bootstrapError={message:'Connection interrupted',status:503};return ok(order);
  }
  if(action==='newsletter_settings')return ok({enabled:false,own_status:'unsubscribed'});
  if(action==='faqs')return ok({content:[]});
  if(action==='account_access')return ok({role:data.role});
  if(action==='my_orders')return ok([]);if(action==='my_vouchers')return ok({vouchers:[],total:0,counts:{available:0,used:0,expired:0}});
  return ok({});
 });
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.hostname==='esm.sh')return route.fulfill({contentType:'text/javascript',body:`export function createClient(){const callbacks=[];window.fixtureAuthChange=(event,session)=>callbacks.forEach(fn=>fn(event,session));return {auth:{initialize:async()=>({}),getSession:()=>window.fixtureSession(),getUser:()=>window.fixtureSession(),onAuthStateChange:fn=>{callbacks.push(fn);return {data:{subscription:{unsubscribe(){}}}};},signOut:async()=>{callbacks.forEach(fn=>fn('SIGNED_OUT',null));return {error:null};}},rpc:async(n,p)=>window.fixtureRpc({action:p.p_action,payload:p.p_payload}),functions:{invoke:async()=>({data:{url:'https://order-dashboard.test/proof.svg'},error:null})}}}`});
  if(u.pathname==='/auth/v1/settings')return route.fulfill({contentType:'application/json',body:'{"external":{"google":false}}',headers:{'access-control-allow-origin':'*'}});
  if(u.pathname==='/proof.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text x="10" y="50">Isolated sample receipt</text></svg>'});
  if(u.origin!==origin)return route.abort();const file=resolve(root,'.'+u.pathname);if(!file.startsWith(root+sep))return route.abort();try{return route.fulfill({body:await readFile(file),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.woff2':'font/woff2'})[extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404,body:''});}
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));currentTest={data,context,page,errors};return currentTest;
}
const finish=async(t,name)=>{assert.deepEqual(t.errors,[]);assert.equal(await t.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);results.push(name);console.log('PASS '+name);await t.context.close();};
const hold=(data,action)=>{let release;data.gates.set(action,new Promise(r=>release=r));return ()=>{data.gates.delete(action);release();};};
const openCustomer=async t=>{await t.page.goto(origin+'/order.html#order=order1&token=sample-access');await t.page.locator('#proof-form').waitFor();};
const chooseReceipt=async(page,reference='SAMPLE-REF')=>{await page.locator('[name=proof]').setInputFiles({name:'receipt.png',mimeType:'image/png',buffer:Buffer.from([1,2,3])});await page.locator('[name=payment_reference]').fill(reference);};
const refreshCustomer=async page=>{await page.locator('#refresh-order').click();await page.waitForFunction(()=>document.querySelector('#refresh-order')?.disabled===false);};
const admin=async t=>{await t.page.goto(origin+'/manage.html');await t.page.waitForFunction(()=>document.querySelector('#shop-status')?.textContent==='Shop accepting orders');};
const view=async(page,name)=>{const button=page.locator('[data-view="'+name+'"]').first();if(!await button.isVisible())await page.locator('#dashboard-navigation summary').click();await button.click();await page.locator('#workspace h1').waitFor();};
const openOrder=async page=>{await view(page,'orders');await page.locator('[data-action="open-order"][data-id="order1"]').click();await page.getByRole('heading',{name:'ELIO-SAMPLE',exact:true}).waitFor();};
const editOrder=async page=>{await page.locator('[data-action="edit-order"]').click();await page.locator('[data-form="order-edit"]').waitFor();};
const confirmation=page=>page.getByRole('heading',{name:'Unsaved order changes',exact:true});
// Chromium may make the next native dialog close non-cancelable after another
// close request consumes activation. Exercise the actual browser behavior.
const consumeCloseActivation=page=>page.evaluate(()=>{
 const watcher=new CloseWatcher();watcher.addEventListener('cancel',event=>event.preventDefault());watcher.requestClose();watcher.destroy();
});
function seed(data){const today=dateInManila(),past=addDays(today,-2);Object.assign(data.order,{fulfillment_date:today,payment_status:'under_review',fulfillment_status:'pending_confirmation',proof_path:'private-sample'});Object.assign(data.otherOrder,{fulfillment_date:today,payment_status:'paid',fulfillment_status:'preparing'});data.extraOrders=[{...structuredClone(data.otherOrder),id:'complete',reference:'ELIO-COMPLETE',fulfillment_status:'completed',order_source:'direct',gift:true,total_cents:0,paid_amount_cents:0},{...structuredClone(data.otherOrder),id:'refund',reference:'ELIO-REFUND',refund_label:true},{...structuredClone(data.otherOrder),id:'later',reference:'ELIO-LATER',fulfillment_date:date},
 {...structuredClone(data.otherOrder),id:'overdue',reference:'ELIO-OVERDUE',fulfillment_date:past},
 ...[['awaiting-past',past],['awaiting-future',date]].map(([id,fulfillment_date])=>({...structuredClone(data.otherOrder),id,reference:'ELIO-'+id.toUpperCase(),payment_status:'awaiting_payment',fulfillment_status:'pending_confirmation',fulfillment_date})),
 ...['completed','cancelled','expired','refunded'].map(status=>({...structuredClone(data.otherOrder),id:'past-'+status,reference:'ELIO-PAST-'+status.toUpperCase(),fulfillment_date:past,fulfillment_status:status})),
 {...structuredClone(data.otherOrder),id:'awaiting-refund',reference:'ELIO-AWAITING-REFUND',payment_status:'awaiting_payment',fulfillment_date:past,refund_label:true},
 {...structuredClone(data.otherOrder),id:'rejected-past',reference:'ELIO-REJECTED-PAST',payment_status:'rejected',fulfillment_date:past}];}
const quick=(page,id)=>page.locator('[data-action=select-order][data-id="'+id+'"]');
try{
 {
  const t=await make(390),{page,data}=t;
  seed(data);
  await admin(t);
  await view(page,'orders');
  const filters=page.locator('.orders-dashboard .filter-secondary');
  const fulfillmentDate=filters.getByLabel('Fulfillment date');
  const refund=filters.getByLabel('Refund label');
  for(const width of [320,375,390,430,520,600,760,768,1440]){
   await page.setViewportSize({width,height:844});
   const dateBox=await fulfillmentDate.boundingBox(),refundBox=await refund.boundingBox(),row=await filters.boundingBox();
   for(const box of [dateBox,refundBox]){
    assert(box.x>=row.x-1&&box.x+box.width<=row.x+row.width+1,'Filter fits its row at '+width);
    if(width<=760)assert(box.height>=44,'Tap target at '+width);
   }
   const verticalGap=refundBox.y-dateBox.y-dateBox.height;
   const horizontalGap=refundBox.x-dateBox.x-dateBox.width;
   assert(width<=520?verticalGap>=10:verticalGap>=10||horizontalGap>=10,'Separate date and refund controls at '+width);
  }
  await page.setViewportSize({width:390,height:844});
  await fulfillmentDate.fill(data.order.fulfillment_date);
  await refund.selectOption('yes');
  await page.locator('[data-order-row=refund]').waitFor();
  assert.equal(await page.locator('[data-order-row]').count(),1);
  await filters.getByRole('button',{name:'Clear filters'}).click();
  assert.equal(await fulfillmentDate.inputValue(),'');
  assert.equal(await refund.inputValue(),'');
  await finish(t,'Orders date and refund filters fit, can be combined, and clear on mobile');
 }
 for(const width of [390,1440]){
  const t=await make(width),{page,data}=t;seed(data);
  data.flavors[0].photos=['assets/flavors-concept.webp'];
  data.order.items[0].selection_labels=[
    {group_id:'flavors',group:'Inside your box',label:'Vanilla',quantity:3,surcharge_cents:2500},
    {group:'Add an insulated bag with ice? We recommend it for longer trips.',label:'No',quantity:1},
  ];
  await admin(t);assert.match(await page.locator('#workspace').innerText(),/ELIO-OVERDUE/);await view(page,'orders');assert.equal(await page.locator('#order-quick-panel').isVisible(),false);assert.equal(await page.locator('[data-order-view=review] span').innerText(),'1');assert.equal(await page.locator('[data-order-view=today] span').innerText(),'2');assert.equal(await page.locator('[data-order-view=awaiting_payment] span').innerText(),'2');
  const giftRow=page.locator('[data-order-row=complete]');
  assert.deepEqual(await giftRow.locator('.badge').allTextContents(),['Paid','Gift','Completed']);
  assert.equal(await page.locator('[data-order-row=order2] .badge.gift').count(),0);
  await giftRow.getByRole('button',{name:'ELIO-COMPLETE',exact:true}).click();
  await page.locator('#print-order .order-status-row').waitFor();
  assert.deepEqual(await page.locator('#print-order .order-status-row .badge').allTextContents(),['Paid','Gift','Completed']);
  await page.locator('#dialog-close').click();
  await page.locator('[data-filter=upcoming]').check();assert.deepEqual(await page.locator('[data-order-row]').evaluateAll(rows=>rows.map(row=>row.dataset.orderRow)),['overdue','awaiting-past','rejected-past','order1','order2','later','awaiting-future']);assert.equal(await page.locator('[data-order-row=overdue]').isVisible(),true);
  await page.locator('[data-order-view=awaiting_payment]').click();assert.equal(await page.locator('[data-filter=upcoming]').isChecked(),false);assert.equal(await page.locator('.order-view-title').innerText(),'Awaiting payment');assert.deepEqual(await page.locator('[data-order-row]').evaluateAll(rows=>rows.map(row=>row.dataset.orderRow).sort()),['awaiting-future','awaiting-past']);
  await page.reload();await page.locator('#order-table').waitFor();assert.equal(await page.locator('[data-order-view=awaiting_payment]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#order-table tbody tr').count(),2);await page.screenshot({path:join(out,'awaiting-payment-'+width+'.png'),fullPage:true});
  await page.locator('#order-search').fill('AWAITING');await view(page,'overview');await page.locator('[data-action=upcoming]').click();assert.equal(await page.locator('[data-order-view=all]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#order-search').inputValue(),'');assert.equal(await page.locator('[data-filter=upcoming]').isChecked(),true);assert.equal(await page.locator('[data-order-row=overdue]').isVisible(),true);
  await page.locator('[data-order-view=review]').click();assert.equal(await page.locator('#order-table tbody tr').count(),1);await page.locator('#order-search').fill('ELIO-SAMPLE');await page.reload();await page.locator('#order-table').waitFor();assert.equal(await page.locator('[data-order-view=review]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#order-search').inputValue(),'ELIO-SAMPLE');await page.locator('[data-order-view=today]').click();assert.equal(await page.locator('#order-table tbody tr').count(),2);assert.equal(await page.locator('#order-search').inputValue(),'');
  await page.locator('[data-print-order=order1]').check();assert.equal(await page.locator('#print-selection-count').innerText(),'1 selected');assert.equal(await page.locator('#order-quick-panel').isVisible(),false);await page.locator('[data-print-order=order1]').uncheck();const beforeReads=data.calls.filter(c=>c.action==='get_order').length;await quick(page,'order1').focus();await quick(page,'order1').press('Enter');assert.equal(await quick(page,'order1').getAttribute('aria-expanded'),'true');assert.equal(data.calls.filter(c=>c.action==='get_order').length,beforeReads);await page.locator('[data-action=close-quick-order]').click();assert(await quick(page,'order1').evaluate(el=>document.activeElement===el));await quick(page,'order1').press('Space');await page.locator('#order-quick-panel').screenshot({path:join(out,'quick-panel-'+width+'.png')});
  await page.locator('#order-quick-panel [data-intent=approve]').click();await page.locator('#review-receipt img').waitFor();
  assert(await page.locator('#review-receipt img').evaluate(img=>img.decode().then(()=>img.naturalWidth>0)));
  assert.match(await page.locator('.payment-review-receipt').innerText(),/Amount due[\s\S]*Payment reference/);
  assert.equal(data.calls.filter(c=>c.action==='approve_payment').length,0);await page.locator('[data-form=order-action] [type=submit]').click();await page.locator('#print-order').waitFor();assert.equal(data.order.payment_status,'paid');
  await page.locator('[data-action=next-payment-review]').click();await page.getByText('Payment reviews are up to date.').waitFor();
  const details=page.locator('#print-order .order-item-product');
  assert.equal(await details.locator('.order-flavors li').innerText(),'3 × Vanilla +₱25.00 each');
  assert(await details.locator('.order-flavors li > img:first-child').evaluate(img=>img.decode().then(()=>!!img.naturalWidth)));
  assert.equal(await details.locator('.order-packing').innerText(),'Insulated · No');
  assert.doesNotMatch(await details.innerText(),/per unit|We recommend/);
  await page.locator('#dialog-close').click();assert.equal(await page.locator('[data-order-view=review] span').innerText(),'0');
  await quick(page,'order2').click();await page.locator('#order-quick-panel [data-intent=progress]').click();await page.locator('.site-dialog[open]').waitFor();await page.locator('.site-dialog').getByRole('button',{name:'Keep current status',exact:true}).click();assert.equal(data.calls.filter(c=>c.action==='set_fulfillment').length,0);await page.locator('#dialog-close').click();await page.locator('#order-quick-panel [data-intent=progress]').click();await page.locator('.site-dialog').getByRole('button',{name:'Mark ready for pickup',exact:true}).click();await page.locator('.site-dialog').waitFor({state:'detached'});await page.waitForFunction(()=>document.querySelector('#print-order')?.textContent.includes('Ready for pickup'));assert.equal(data.otherOrder.fulfillment_status,'ready_for_pickup');await page.locator('#dialog-close').click();
  await page.locator('[data-order-view=all]').click();for(const id of ['complete','refund']){await quick(page,id).click();assert.equal(await page.locator('#order-quick-panel [data-intent]').count(),0);}await page.locator('#order-search').fill('ELIO-LATER');assert.equal(await page.locator('#order-quick-panel').isVisible(),false);await page.locator('[data-action=clear-filters]').click();
  await quick(page,'order2').click();data.otherOrder.fulfillment_status='completed';const mutations=data.calls.filter(c=>c.action==='set_fulfillment').length;await page.locator('#order-quick-panel [data-intent=progress]').click();await page.locator('#print-order').waitFor();assert.equal(await page.locator('.site-dialog').count(),0);assert.equal(data.calls.filter(c=>c.action==='set_fulfillment').length,mutations);await page.locator('#dialog-close').click();
  await quick(page,'order1').click();const release=hold(data,'get_order');await page.locator('#order-quick-panel [data-intent=progress]').click();await page.getByRole('heading',{name:'Opening order',exact:true}).waitFor();await page.locator('#dialog-close').click();release();await page.waitForTimeout(50);assert.equal(await page.locator('#admin-dialog').evaluate(el=>el.open),false);assert.equal(await page.locator('.site-dialog').count(),0);assert.equal(data.calls.filter(c=>c.action==='set_fulfillment').length,mutations);
  await page.screenshot({path:join(out,'orders-'+width+'.png'),fullPage:true});await finish(t,'AD05–07 task memory, keyboard/print selection, private proof, explicit payment/progress, closed/refunded rows, stale order and closed-dialog request '+width);
 }
 {
  const t=await make(390),{page,data}=t;seed(data);
  const previousWeek=new Date(Date.now()-7*86400000).toISOString(),warning=page.locator('#backup-warning');
  data.backupHealth={state:'connected',last_success_at:previousWeek};
  await admin(t);assert.equal(await warning.count(),0);
  data.backupHealth.state='stale';await admin(t);await warning.getByRole('button',{name:'Open backup'}).waitFor();
  assert.match(await warning.innerText(),/Last verified copy/);
  data.role='staff';await admin(t);assert.equal(await warning.count(),0);
  await finish(t,'Owner sees a delayed recovery copy, while a quiet week with no new changes raises no alert');
 }
 {
  const t=await make(390),{page,data}=t;seed(data);
  const older=new Date(Date.now()-75*60000).toISOString(),recent=new Date(Date.now()-5*60000).toISOString();
  Object.assign(data.otherOrder,{payment_status:'under_review',fulfillment_status:'pending_confirmation',proof_path:'older-receipt',review_submitted_at:older,payment_reference:'OLDER-RECEIPT'});
  data.extraOrders.push({...structuredClone(data.otherOrder),id:'newer',reference:'ELIO-NEWER',review_submitted_at:recent,payment_reference:'NEWER-RECEIPT'});
  await admin(t);await view(page,'orders');await quick(page,'order1').click();
  await page.locator('#order-quick-panel [data-intent=approve]').click();
  await page.locator('[data-form=order-action] [type=submit]').click();
  await page.getByRole('button',{name:'Review next receipt'}).click();
  await page.getByText('OLDER-RECEIPT',{exact:true}).waitFor();
  assert.equal(data.otherOrder.payment_status,'under_review');
  await page.getByRole('button',{name:'Reject payment…',exact:true}).click();
  const reject=page.locator('[data-operation=reject_payment]');
  assert.equal(await reject.locator('textarea').evaluate(field=>field.checkValidity()),false);
  await reject.locator('textarea').fill('Receipt amount did not match');
  await reject.locator('[type=submit]').click();
  await page.getByRole('button',{name:'Review next receipt'}).click();
  await page.getByText('NEWER-RECEIPT',{exact:true}).waitFor();
  assert.equal(data.otherOrder.payment_status,'rejected');
  assert.equal(data.extraOrders.find(o=>o.id==='newer').payment_status,'under_review');
  await finish(t,'Mobile review opens the oldest remaining proof after each explicit approval or rejection');
 }
 {
  const t=await make(390),{page,data}=t;seed(data);
  Object.assign(data.otherOrder,{method:'delivery',fulfillment_status:'out_for_delivery'});
  await admin(t);await view(page,'orders');
  await quick(page,'order2').click();
  await page.getByRole('button',{name:'Tracking link',exact:true}).click();
  const field=page.getByRole('textbox',{name:'Tracking link',exact:true});
  await field.waitFor();
  assert(await field.evaluate(input=>input===document.activeElement));
  await field.fill('https://delivery.lalamove.com/track/demo');
  await page.getByRole('button',{name:'Save tracking link',exact:true}).click();
  await page.getByRole('link',{name:'Open current tracking link'}).waitFor();
  assert.equal(data.otherOrder.delivery_tracking_url,'https://delivery.lalamove.com/track/demo');
  await finish(t,'A dispatched website delivery opens the tracking field from the order panel and saves the link');
 }
 {
  const t=await make(),{page,data}=t;seed(data);data.role='staff';await admin(t);await view(page,'orders');await quick(page,'order1').click();const release=hold(data,'get_order');await page.locator('#order-quick-panel [data-intent=approve]').click();await page.getByRole('heading',{name:'Opening order',exact:true}).waitFor();data.session=null;await page.evaluate(()=>fixtureAuthChange('SIGNED_OUT',null));release();await page.waitForURL('**/admin-account.html?next=manage.html');assert.equal(data.calls.filter(c=>c.action==='approve_payment').length,0);await finish(t,'staff sign-out during quick-action read cannot reopen or approve an order');
 }
 for(const width of [390,1440]){
  const t=await make(width),{data,page}=t;data.team=[{user_id:'teammate',email:'member@example.test',role:'staff',permissions:['orders','stock']}];
  await admin(t);await view(page,'team');
  await page.getByRole('button',{name:'Edit access'}).click();
  const form=page.locator('[data-form=staff]'),box=key=>form.locator('[name=permission][value="'+key+'"]');
  assert.equal(await form.locator('[name=email]').inputValue(),'member@example.test');
  assert(await box('orders').isChecked());assert(await box('stock').isChecked());assert(!await box('payments').isChecked());
  await form.locator('[name=role]').selectOption('owner');assert(!await form.locator('fieldset').isVisible());
  await form.locator('[name=role]').selectOption('staff');
  await box('orders').uncheck();await box('stock').uncheck();await form.getByRole('button',{name:'Update access'}).click();
  assert.equal(data.calls.filter(c=>c.action==='save_staff').length,0);assert(await form.getByText('Choose at least one staff permission.').isVisible());
  await box('payments').check();await box('pos').check();await form.getByRole('button',{name:'Update access'}).click();
  await page.getByText('Payment review · Point of sale',{exact:true}).waitFor();
  assert.deepEqual(data.calls.filter(c=>c.action==='save_staff').at(-1).payload,
    {email:'member@example.test',role:'staff',permissions:['payments','pos'],expected:{role:'staff',permissions:['orders','stock']}});
  await finish(t,'owner edits individual staff permissions at '+width+'px');
 }
 {
  const t=await make(390),{data,page}=t;data.role='staff';data.rights=['payments'];Object.assign(data.order,{payment_status:'under_review',proof_submitted:true});
  await admin(t);
  await page.locator('#workspace').getByRole('button',{name:'Payment review'}).click();
  await page.locator('#workspace').getByRole('button',{name:'Review receipt'}).click();
  await page.locator('#review-receipt img').waitFor();assert.equal(await page.locator('[data-form=staff-note]').count(),0);
  await page.getByRole('button',{name:'Approve full initial payment'}).click();await page.getByText('Payment review saved.',{exact:false}).waitFor();
  assert.equal(data.order.payment_status,'paid');
  await page.keyboard.press('Escape');await page.getByText('No payments to review',{exact:true}).waitFor();
  assert(!data.calls.some(c=>['pos_catalog','order_checklist','admin_order_ids'].includes(c.action)));
  await finish(t,'payment-only reviewer sees receipts and completes review on mobile');
 }
 {
  const t=await make(390),{page,data}=t;data.role='staff';data.rights=['payments'];
  Object.assign(data.order,{order_source:'direct',method:'delivery',payment_status:'paid',fulfillment_status:'confirmed',delivery_charge:{fee_cents:7000,state:'quoted',proof_status:'under_review',proof_reference:'Transfer reference'}});
  await admin(t);await page.locator('#workspace [data-view=orders]').click();await page.getByRole('button',{name:'Review receipt'}).click();
  const form=page.locator('[data-form=staff-delivery-review]');await form.locator('#review-receipt img').waitFor();
  await form.getByRole('button',{name:'Request another receipt…'}).click();await form.locator('[name=reason]').waitFor();
  await form.getByRole('button',{name:'Back'}).click();await form.locator('[name=method]').selectOption('GCash');
  await form.locator('[name=received]').check();await form.getByRole('button',{name:'Record delivery payment'}).click();
  await page.getByText('Payment review saved.',{exact:false}).waitFor();assert.equal(data.order.delivery_charge.proof_status,'accepted');
  assert(!data.calls.some(c=>c.action==='pos_catalog'));await finish(t,'a payment reviewer can verify a separate delivery receipt without opening POS');
 }
 {
  const t=await make(1440),{data,page}=t;data.role='staff';data.rights=['stock'];
  await page.goto(origin+'/manage.html#orders');await page.getByRole('heading',{name:'Your kitchen tools'}).waitFor();
  for(const name of ['orders','pos','analytics','team','calendar'])assert(!await page.locator('#admin-nav [data-view="'+name+'"]').isVisible());
  await page.locator('#workspace').getByRole('button',{name:'Daily stock'}).click();await page.locator('[data-form=inventory]').waitFor();
  assert(!data.calls.some(c=>['calendar_list','admin_order_page','list_staff'].includes(c.action)));
  await finish(t,'stock-only staff lands on assigned tools and opens daily stock');
 }
 await writeFile(join(out,'results.json'),JSON.stringify({passed:results.length,results},null,2));
}catch(error){if(currentTest&&!currentTest.page.isClosed()){await currentTest.page.screenshot({path:join(out,'failure.png'),fullPage:true});console.error(currentTest.errors);console.error(await currentTest.page.locator('body').innerText());}throw error;}finally{await browser.close();}
