import {navigateDashboard} from '../helpers/dashboard-navigation.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
const require=createRequire(import.meta.url),{chromium}=require(join(process.env.PLAYWRIGHT_PACKAGE_ROOT,'playwright'));
const root=resolve(import.meta.dirname,'../../dist'),origin='https://payments.test',output=resolve(root,'../test-results/payment-options');await mkdir(output,{recursive:true});
const source=await readFile(join(root,'assets/admin/client.js'),'utf8'),helpers=source.slice(source.indexOf('export function money('));
const options=[{label:'GCash',account_name:'Test Shop',account_number:'09170000001',note:''},{label:'BDO',account_name:'Test Shop',account_number:'001234567890',note:''},{label:'East West',account_name:'Test Pastries Shop',account_number:'000987654321',note:''}];
const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH,headless:true});
try {
 for(const width of [1440,768,390,320]) {
  const errors=[],calls=[];let settings={shop_name:'Elio',paused:false,payment_options:structuredClone(options),payment_options_revision:1,payment_note:'',contact_email:'shop@example.test',contact_phone:'09170000002',pickup_address:'Test kitchen',pickup_hours:'9 AM–6 PM',site_url:origin,delivery_window:'9 AM–6 PM',reminder_time:'08:00',production_weekdays:[0,1,2,3,4,5,6],fulfillment_weekdays:[0,1,2,3,4,5,6],nonproduction_dates:[],blocked_dates:[],delivery_blocked_dates:[]};
  const original={id:'payment-test',reference:'ELIO-PAYMENT-TEST',created_at:new Date().toISOString(),revision:1,buyer:{name:'Test customer',email:'buyer@example.test',phone:'09170000003'},items:[{name:'Signature Trio',quantity:1,unit_price_cents:90000,line_total_cents:90000,selection_labels:[]}],subtotal_cents:90000,discount_cents:0,delivery_cents:0,total_cents:90000,method:'pickup',fulfillment_date:'2026-10-01',payment_status:'awaiting_payment',fulfillment_status:'pending_confirmation',payment_deadline:new Date(Date.now()+900000).toISOString(),payment_options:structuredClone(options),payment_note:'',payment_instructions:'Accepted Payment Methods:\n\n'+options.map(o=>[o.label,o.account_name,o.account_number].join('\n')).join('\n\n'),pickup_address:'Test kitchen',pickup_hours:'9 AM–6 PM',history:[]};
  let order=structuredClone(original);
  const height=width===320?568:width===390?844:1100;
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<500,serviceWorkers:'block'});
  await ctx.addInitScript(()=>{window.__copied=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{if(window.__clipboardFail)throw Error('blocked');window.__copied.push(text);}},configurable:true});});
  await ctx.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
   if(url.pathname==='/assets/admin/client.js')return route.fulfill({contentType:'text/javascript',body:`export const configured=true,ready=Promise.resolve(),auth={getSession:async()=>({data:{session:{user:{id:'owner'}}}}),onAuthStateChange:()=>{}};export async function api(action,payload={}){const r=await fetch('/fixture',{method:'POST',body:JSON.stringify({action,payload})});if(!r.ok)throw Error('Unexpected API');return r.json();}export async function upload(file,options){return api('mock_upload',{name:file.name,...options})}export async function affiliateReceipt(){};export async function affiliatePayout(){};export async function newsletterRequest(){};export async function calendarConnection(){return {}} export async function websiteVisitorStats(){return {status:'not_configured'}};${helpers}`});
   if(url.pathname==='/fixture') {
    const {action,payload}=route.request().postDataJSON();calls.push({action,payload});let data;
    if(action==='admin_bootstrap')data={role:'owner',orders:[],products:[],categories:[],zones:[],staff:[],inventory:[],promos:[],settings};
    else if(action==='site_status')data={active:false,uploads_paused:false,announce:false,server_time:new Date().toISOString()};
    else if(action==='newsletter_settings')data={enabled:false};
    else if(action==='calendar_list')data={connection:{connected:false},orders:[]};
    else if(action==='catalog')data={settings,products:[],categories:[],zones:[],inventory:[]};
    else if(action==='get_order')data=order;
    else if(action==='save_settings'){settings=payload.settings;data=settings;}
    else if(action==='mock_upload'){assert.equal(payload.order_id,order.id);order={...order,payment_status:'under_review'};data={};}
    else throw Error('Unexpected action '+action);
    return route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   }
   const file=resolve(root,'.'+url.pathname);if(!file.startsWith(root+sep))return route.abort();
   try {
    let body=await readFile(file);
    if(url.pathname==='/order.html')body=body.toString().replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,tag=>/src=["']assets\/shop\/shop\.js(?:\?[^"']*)?["']/.test(tag)?tag:'');
    return route.fulfill({contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2'})[extname(file)]||'application/octet-stream',body});
   }catch{return route.fulfill({status:404,body:''});}
  });
  const page=await ctx.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/order.html#order=payment-test');
  const panel=page.locator('.payment-options'), details=panel.locator('.payment-option');
  const method=name=>panel.getByRole('radio',{name,exact:true});
  const amount=panel.getByRole('textbox',{name:'Amount to pay',exact:true});
  await details.waitFor();
  const clock=page.getByRole('timer');assert.match(await clock.innerText(),/^\d{2}:\d{2}$/);assert.equal(await clock.getAttribute('aria-live'),'off');
  const countdown=page.locator('[data-payment-countdown]');assert.match(await countdown.innerText(),/upload your receipt by.*PHT/i);
  const clockBox=await countdown.boundingBox(),summaryBox=await page.locator('.order-details').boundingBox();
  const digits=await clock.boundingBox();assert(digits.y>=0&&digits.y+digits.height<=height,'The full countdown is visible on opening an order link');
  if(width<=950)assert(clockBox.y+clockBox.height<summaryBox.y,'The payment deadline precedes the order summary on smaller screens');
  else assert(clockBox.x>=summaryBox.x+summaryBox.width,'The timer sits with the payment options on desktop');
  assert.equal(await panel.getByRole('radio').count(),3);
  assert.equal(await method('GCash').isChecked(),true);
  assert.equal(await amount.inputValue(),'900.00');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await panel.screenshot({path:join(output,`customer-${width}.png`)});
  const proof=page.locator('[name=proof]'), reference=page.locator('[name=payment_reference]');
  await proof.setInputFiles({name:'receipt.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2FzQAAAAASUVORK5CYII=','base64')});
  await reference.fill('transfer-reference');
  for(const option of options){
    await method(option.label).check();
    assert.equal(await details.count(),1);
    assert.equal(await details.getByRole('heading').innerText(),option.label);
    assert.equal(await details.getByRole('textbox',{name:'Account name'}).inputValue(),option.account_name);
    const numberLabel=option.label==='GCash'?'Mobile number':'Account number';
    assert.equal(await details.getByRole('textbox',{name:numberLabel}).inputValue(),option.account_number);
    await details.getByRole('button',{name:'Copy account name',exact:true}).click();
    await details.getByRole('button',{name:'Copy '+numberLabel.toLowerCase(),exact:true}).click();
  }
  await panel.getByRole('button',{name:'Copy amount to pay'}).click();
  assert.deepEqual(await page.evaluate(()=>window.__copied),[...options.flatMap(o=>[o.account_name,o.account_number]),'900.00']);
  await method('East West').focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await method('BDO').isChecked(),true);
  const beforeRefresh=calls.filter(c=>c.action==='get_order').length;
  await page.locator('#refresh-order').click();
  await page.waitForFunction(()=>!document.querySelector('#refresh-order')?.disabled);
  assert(calls.filter(c=>c.action==='get_order').length>beforeRefresh);
  assert.equal(await method('BDO').isChecked(),true);
  assert.equal(await proof.evaluate(input=>input.files[0]?.name),'receipt.png');
  assert.equal(await reference.inputValue(),'transfer-reference');
  await page.evaluate(()=>{window.__clipboardFail=true;});
  await details.getByRole('button',{name:'Copy account number',exact:true}).click();
  assert.match(await panel.locator('.payment-copy-status').innerText(),/selected/);
  assert.equal(await details.getByRole('textbox',{name:'Account number'}).evaluate(input=>input.value.slice(input.selectionStart,input.selectionEnd)),'001234567890');
  await page.getByRole('button',{name:'Submit payment proof',exact:true}).click();await page.getByRole('heading',{name:'Your payment is under review',exact:true}).waitFor();assert.equal(await page.locator('.payment-options').count(),0);
  assert.equal(await clock.count(),0);
  for(const changes of [{payment_status:'paid'},{payment_status:'rejected'},{fulfillment_status:'expired'},{fulfillment_status:'completed'},{refund_label:true},{uploads_paused:true,payment_seconds_remaining:600}]){order={...original,...changes};await page.reload();await page.locator('.order-title').waitFor();assert.equal(await page.locator('.payment-option').count(),0);assert.equal(await page.locator('#proof-form').count(),0);assert.equal(await clock.count(),0);}
  order={...original};delete order.payment_options;await page.reload();await details.waitFor();assert.equal(await details.count(),1);assert.equal(await panel.getByRole('radio').count(),3);await method('BDO').check();assert.equal(await details.getByRole('textbox',{name:'Account number'}).inputValue(),'001234567890');
  // The same email URL resolves the current courier link on every visit.
  const trackingPage=origin+'/order.html#order=payment-test&token=fixture-token&section=tracking';
  for(const [changes,expected] of [
   [{delivery_tracking_url:null},null],
   [{delivery_tracking_url:'https://express.grab.com/track/first'},'https://express.grab.com/track/first'],
   [{delivery_tracking_url:'https://share.lalamove.com/tracking/replaced'},'https://share.lalamove.com/tracking/replaced'],
   [{delivery_tracking_url:null},null],
   [{delivery_tracking_url:'https://grab.com'},null],
   [{delivery_tracking_url:'https://lalamove.com'},null],
   [{delivery_tracking_url:'https://express.grab.com/track/first',refund_label:true},null],
   [{delivery_tracking_url:'https://express.grab.com/track/first',fulfillment_status:'cancelled'},null],
  ]){
   order={...original,recipient:{name:'Test customer',phone:'09170000003'},address:{line1:'Test address',locality:'Test city'},payment_status:'paid',method:'delivery',fulfillment_status:'out_for_delivery',...changes};
   await page.goto(trackingPage);await page.reload();try{await page.locator('#delivery-tracking').waitFor({timeout:8000});}catch(error){console.log({changes,errors,body:(await page.locator('body').innerText()).slice(-2200)});throw error;}
   assert.equal(await page.locator('#delivery-tracking a').count(),expected?1:0);
   if(expected){assert.equal(await page.locator('#delivery-tracking a').getAttribute('href'),expected);assert(!expected.includes('fixture-token'));}
   else assert.match(await page.locator('#delivery-tracking').textContent(),/not available yet|order is closed/);
   assert.equal(await page.locator('#print-order').count(),0);
   assert.equal(await page.locator('#delivery-tracking').evaluate(el=>document.activeElement===el),true);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
  await page.locator('#delivery-tracking').screenshot({path:join(output,`tracking-${width}.png`)});
  await page.goto(origin+'/manage.html');await navigateDashboard(page,'settings');assert.equal(await page.locator('.payment-option-editor').count(),3);
  assert.equal(await page.locator('.payment-option-editor details[open]').count(),0);
  const first=page.locator('.payment-option-editor').first();
  await first.locator('summary').click();await first.locator('[name=note]').fill('Edited before reordering');await first.locator('summary').click();
  await first.locator('[data-move-payment=down]').click();
  assert.equal(await page.locator('.payment-option-editor').nth(1).locator('[name=label]').inputValue(),'GCash');
  assert.equal(await page.locator('.payment-option-editor').nth(1).locator('[name=note]').inputValue(),'Edited before reordering');
  await page.locator('.payment-option-editor').nth(1).locator('[data-move-payment=up]').click();
  assert.equal(await page.locator('.payment-option-editor').first().locator('[data-move-payment=up]').isDisabled(),true);
  await page.getByRole('button',{name:'+ Add payment option',exact:true}).click();const fourth=page.locator('.payment-option-editor').nth(3);
  await fourth.locator('[name=label]').fill('Maya');await fourth.locator('[name=account_name]').fill('Test Shop');await fourth.locator('[name=account_number]').fill('09170000004');await fourth.locator('[name=note]').fill('Use your order reference.');
  await page.getByRole('button',{name:'Save shop settings',exact:true}).click();await page.getByText('Shop settings saved.',{exact:true}).waitFor();assert.equal(settings.payment_options.length,4);assert.equal(settings.payment_options[3].account_number,'09170000004');
  await page.reload();await navigateDashboard(page,'settings');assert.equal(await page.locator('.payment-option-editor').count(),4);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('.payment-options-editor').screenshot({path:join(output,`admin-${width}.png`)});
  await page.screenshot({path:join(output,`settings-${width}.png`),fullPage:true});
  await page.locator('.payment-option-editor').nth(3).getByRole('button',{name:'Remove Maya'}).click();assert.equal(await page.locator('.payment-option-editor').count(),3);assert.equal(settings.payment_options.length,4);assert.equal(await page.locator('[name=contact_email]').inputValue(),'shop@example.test');
  // Native form validation reveals missing fields even when a method is collapsed.
  await page.locator('.payment-option-editor').first().locator('summary').click();
  await page.locator('.payment-option-editor').first().locator('[name=account_name]').fill('');
  await page.locator('.payment-option-editor').first().locator('summary').click();
  await page.getByRole('button',{name:'Save shop settings',exact:true}).click();
  assert.equal(await page.locator('.payment-option-editor').first().locator('details').evaluate(el=>el.open),true);
  order={...original,payment_options:structuredClone(settings.payment_options)};await page.goto(origin+'/order.html#order=payment-test');await method('Maya').check();await details.getByRole('heading',{name:'Maya',exact:true}).waitFor();assert.equal(await panel.getByRole('radio').count(),4);assert.equal(await details.count(),1);assert.equal(await details.getByText('Use your order reference.').count(),1);
  order={...order,order_source:'direct',payment_deadline:null,payment_seconds_remaining:null};await page.reload();await page.locator('#proof-form').waitFor();assert.match(await page.locator('#app').textContent(),/link stays open/i);assert.doesNotMatch(await page.locator('#app').textContent(),/deadline has passed/i);assert.equal(await clock.count(),0);
  for(const [charge,expected] of [
   [{state:'pending',recipient:'elio',fee_cents:null},/To be confirmed.*Pay Elio/],
   [{state:'courier',recipient:'courier',fee_cents:20000},/200.00.*Pay courier directly/],
   [{state:'quoted',recipient:'elio',fee_cents:20000},/200.00.*not yet received/],
   [{state:'paid',recipient:'elio',fee_cents:20000},/Paid to Elio separately/]
  ]){order={...order,recipient:{},address:{},method:'delivery',payment_status:'paid',paid_amount_cents:original.total_cents,fulfillment_status:'confirmed',delivery_charge:charge};await page.reload();await page.getByRole('heading',{name:'Your treats'}).waitFor();
   if(charge.state==='quoted'){assert.equal(await amount.inputValue(),'200.00');await method('BDO').check();assert.equal(await details.getByRole('textbox',{name:'Account number'}).inputValue(),'001234567890');}
   else assert.equal(await panel.count(),0);
   assert.match(await page.locator('#app').textContent(),expected);assert.equal(await page.locator('#proof-form').count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}

  if(width===390){
    const timed=await ctx.newPage();
    timed.on('pageerror',error=>errors.push(error.message));
    await timed.clock.install({time:new Date('2032-01-03T08:00:00Z')});
    await timed.clock.pauseAt(new Date('2032-01-03T08:00:01Z'));
    const timer=timed.getByRole('timer'),refresh=async()=>{
      await timed.locator('#refresh-order').click();
      await timed.waitForFunction(()=>document.querySelector('#refresh-order')?.disabled===false);
    };
    order={...original,order_source:'website',payment_seconds_remaining:302};
    await timed.goto(origin+'/order.html#order=payment-test');
    await timer.waitFor();
    assert.equal(await timer.textContent(),'05:02','The remaining time comes from the server even with a wrong device clock');
    const stamp=await timed.locator('[data-payment-countdown] time').getAttribute('datetime');
    assert.equal(stamp,original.payment_deadline);
    const before=calls.filter(c=>c.action==='get_order').length;
    await timed.clock.fastForward(3000);
    assert.equal(await timer.textContent(),'04:59');
    assert(await timed.locator('[data-payment-countdown].is-soon').count());
    assert.equal(calls.filter(c=>c.action==='get_order').length,before,'Ticks do not fetch order details');
    order={...order,payment_seconds_remaining:299};
    await timed.reload();await timer.waitFor();
    assert.equal(await timer.textContent(),'04:59','Refreshing does not restart the window');
    await timed.getByRole('radio',{name:'BDO',exact:true}).check();
    await timed.locator('[name=payment_reference]').fill('RETURN-TEST');
    await timed.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
    await timed.clock.fastForward(58000);
    order={...order,payment_seconds_remaining:241};
    await timed.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
    await timed.waitForFunction(()=>!document.querySelector('#refresh-order')?.disabled&&document.querySelector('[role=timer]')?.textContent==='04:01');
    assert(await timed.getByRole('radio',{name:'BDO',exact:true}).isChecked());
    assert.equal(await timed.locator('[name=payment_reference]').inputValue(),'RETURN-TEST');
    order={...order,uploads_paused:true,payment_seconds_remaining:241};await refresh();
    assert.equal(await timer.count(),0);await timed.getByText('Payment-proof uploads are paused for maintenance.',{exact:true}).waitFor();
    order={...order,uploads_paused:false,payment_deadline:new Date(Date.parse(stamp)+60000).toISOString(),payment_seconds_remaining:2};
    await refresh();assert.equal(await timer.textContent(),'00:02');
    assert.equal(await timed.locator('[data-payment-countdown] time').getAttribute('datetime'),order.payment_deadline);
    order={...order,fulfillment_status:'expired',payment_status:'cancelled',payment_seconds_remaining:0};
    await timed.clock.fastForward(2050);
    assert.equal(await timer.textContent(),'00:00');assert(await timed.locator('#proof-form [type=submit]').isDisabled());
    assert(!await timed.locator('.payment-options').isVisible());
    await timed.clock.fastForward(1100);await timed.getByRole('heading',{name:'Order closed',exact:true}).waitFor();
    assert.equal(await timer.count(),0);assert.equal(await timed.locator('#proof-form').count(),0);
    await timed.close();
  }
  assert.deepEqual(errors,[]);assert.equal(calls.filter(c=>c.action==='mock_upload').length,1);await ctx.close();console.log(`PASS payment method switching, receipt preservation, copy, delivery fee and admin payment methods at ${width}px`);
 }
}finally{await browser.close();}
