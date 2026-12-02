import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {makeHarness} from '../backend/helpers.mjs';
import {accountingFixture} from '../backend/accounting-fixture.mjs';
import {verifyTrio} from './trio-checkout-flow.mjs';
const require=createRequire(import.meta.url),{chromium}=require(join(process.env.PLAYWRIGHT_PACKAGE_ROOT,'playwright'));
const dep=createRequire(join(process.env.PGLITE_PACKAGE_ROOT,'package.json')),{PGlite}=dep('@electric-sql/pglite'),{pgcrypto}=dep('@electric-sql/pglite/contrib/pgcrypto');
const db=new PGlite({extensions:{pgcrypto}}),project=resolve(import.meta.dirname,'../..'),root=join(project,'dist'),origin='https://checkout.test',out=join(project,'test-results/checkout');await mkdir(out,{recursive:true});
await db.exec(await readFile(join(project,'tests/backend/bootstrap.sql'),'utf8'));
for(const name of (await readdir(join(project,'supabase/migrations'))).filter(n=>n.endsWith('.sql')).sort()){const sql=await readFile(join(project,'supabase/migrations',name),'utf8');if(!sql.startsWith('-- Hosted infrastructure:'))await db.exec(sql);}
const h=await makeHarness(db);
await db.query('update elio.settings set data=data||$1::jsonb',[JSON.stringify({site_url:origin,paused:false,production_weekdays:[0,1,2,3,4,5,6],fulfillment_weekdays:[0,1,2,3,4,5,6],blocked_dates:[],pickup_blocked_dates:[],delivery_blocked_dates:[],cutoff_time:'',newsletter_enabled:true,newsletter_mailing_address:'Local checkout QA',payment_options:[{label:'GCash',account_name:'Test shop',account_number:'09170000000',note:''},{label:'BDO',account_name:'Test shop',account_number:'00123',note:''},{label:'East West',account_name:'Test shop',account_number:'00124',note:''}]})]);
await h.api('save_zone',{zone:{name:'QA Metro',localities:['QA City'],active:true,fee_cents:3000}},h.ids.owner);
await h.api('save_promo',{promo:{code:'CHECKOUT10',kind:'percent',value:10,min_subtotal_cents:0,cap_cents:null,per_account_limit:10,global_limit:100,expires_at:new Date(Date.now()+86400000).toISOString(),active:true}},h.ids.owner);
const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH,headless:true}),results=[];let chain=Promise.resolve();const serial=fn=>{const p=chain.then(fn);chain=p.catch(()=>{});return p;};
try{
 for(const [width,method,guest] of [[1440,'pickup',false],[390,'delivery',false],[320,'pickup',true]]){
  const pickupHours=guest?'':'11:30 AM – 7 PM',deliveryHours='8:30 AM – 5 PM';
  await db.query('update elio.settings set data=data||$1::jsonb',[JSON.stringify({pickup_hours:pickupHours,delivery_window:deliveryHours})]);
  const fixture=await accountingFixture(h),flavor=fixture.product.box_flavors[0];
  await db.query('update elio.inventory set available=false where product_id=$1 and date<>$2',[flavor,fixture.date]);
  const user=guest?null:h.ids.customer,calls=[],errors=[],uploads=[];let created,failNewsletter=width===1440,loseCreateReply=width===1440;
  const ctx=await browser.newContext({viewport:{width,height:1000},hasTouch:width<=390,serviceWorkers:'block'});
  await ctx.exposeBinding('checkoutRpc',async(_,{action,payload,token})=>serial(async()=>{try{calls.push(action);const data=await h.api(action,payload,user,token);if(action==='create_order'){created=data;if(loseCreateReply){loseCreateReply=false;return {data:null,error:{message:'Failed to fetch'}};}}return {data,error:null};}catch(e){return {data:null,error:{message:e.message}};}}));
  await ctx.addInitScript(()=>localStorage.setItem('elio-newsletter-popup-v1',JSON.stringify({state:'submitted',firstVisit:Date.now(),updatedAt:Date.now()})));
  await ctx.exposeBinding('checkoutNewsletter',async(_,body)=>serial(async()=>{if(failNewsletter){failNewsletter=false;return {error:{message:'Connection interrupted'}};}try{return {data:await h.service('newsletter_subscribe',{...body,consent_version:'elio-newsletter-v2-single-opt-in',ip_hash:createHash('sha256').update(randomUUID()).digest('hex')})};}catch(e){return {error:{message:e.message}};}}));
  await ctx.exposeBinding('checkoutProof',async(_,{fields,file})=>serial(async()=>{try{assert.equal(file.type,'image/webp');assert.equal(String.fromCharCode(...file.header.slice(8)),'WEBP');uploads.push(file);const data=await h.service('commit_proof',{...fields,user_id:user,path:fields.order_id+'/'+randomUUID()+'.webp'});return {data,error:null};}catch(e){return {data:null,error:{message:e.message}};}}));
  await ctx.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname==='esm.sh')return route.fulfill({contentType:'text/javascript',body:`export function createClient(){return {auth:{initialize:async()=>({}),getSession:async()=>({data:{session:${guest?'null':JSON.stringify({user:{id:user,email:'customer@example.test'},access_token:'local-test'})}}}),onAuthStateChange:()=>{}},rpc:async(name,p)=>window.checkoutRpc({action:p.p_action,payload:p.p_payload,token:p.p_token}),functions:{invoke:async(name,{body})=>{if(name==='newsletter')return window.checkoutNewsletter(body);const f=body.get('file');return window.checkoutProof({fields:Object.fromEntries([...body].filter(([k])=>k!=='file')),file:{type:f.type,name:f.name,size:f.size,header:[...new Uint8Array(await f.arrayBuffer()).slice(0,12)]}})}}}}`});
   if(u.origin!==origin)return route.abort();
   const file=resolve(root,'.'+u.pathname);if(!file.startsWith(root+sep))return route.abort();
   try{return route.fulfill({body:await readFile(file),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp'})[extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404,body:''});}
  });
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/order.html'+(guest?'':'#voucher=CHECKOUT10'));await page.locator('[data-product="'+fixture.product.id+'"]').click();
  await page.getByRole('spinbutton',{name:'Quantity',exact:true}).waitFor();
  assert.equal(await page.locator('#product-quantity').evaluate(el=>el.labels?.[0]?.control===el),true,'quantity label remains associated after stepper enhancement');
  await page.locator('#add-to-cart').click();
  if(method==='delivery'){
   const later=await h.day(6);await h.inventory({id:flavor},later,100);
   await page.locator('#fulfillment-date').click();const day=page.locator('[data-customer-date="'+later+'"]');
   if(!await day.count())await page.locator('[data-customer-month="1"]').click();await day.click();await page.locator('[data-method=delivery]').click();
   const saved=()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('elio-checkout-v1')));
   await page.reload();await page.locator('#product-grid [data-product]').first().waitFor();
   assert.equal((await saved()).fulfillment_date,later);assert.equal((await saved()).method,'delivery');assert.equal(await page.locator('[data-method=delivery]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#checkout-button').isEnabled(),true);
   await db.query('update elio.inventory set available=false where product_id=$1 and date=$2',[flavor,later]);
   await page.reload();await page.locator('#product-grid [data-product]').first().waitFor();
   assert.equal((await saved()).fulfillment_date,later);assert.equal((await saved()).method,'delivery');assert(await page.locator('#checkout-button').isDisabled());await page.locator('#fulfillment-notice:visible').waitFor();
   await page.locator('#fulfillment-date').click();const original=page.locator('[data-customer-date="'+fixture.date+'"]');
   if(!await original.count())await page.locator('[data-customer-month="-1"]').click();await original.click();
  }
  await page.locator('#checkout-button').click();const form=page.locator('#checkout-form');
  await form.locator('[name=buyer_name]').fill('QA customer');await form.locator('[name=buyer_email]').fill(guest?'checkout-guest@example.test':'customer@example.test');await form.locator('[name=buyer_phone]').fill('09170000000');await form.locator('[name=social_platform]').selectOption('na');assert.equal(await form.locator('[name=social_username]').inputValue(),'N/A');
  if(width===390){await page.waitForTimeout(200);assert.equal(await page.locator('#checkout-newsletter').isVisible(),false);}
  else {
   const choice=form.locator('[name=newsletter_opt_in]');await choice.waitFor();assert.equal(await choice.isChecked(),false);await choice.click();
   if(width===1440){await page.locator('#checkout-newsletter-status').filter({hasText:'Check the box to retry'}).waitFor();assert.equal(await choice.isChecked(),false);await choice.check();}
   await page.locator('#checkout-newsletter-status').filter({hasText:'Newsletter signup saved'}).waitFor();assert.equal(calls.includes('create_order'),false);
   const email=guest?'checkout-guest@example.test':'customer@example.test';assert.equal(await h.scalar("select status from elio.newsletter_subscribers where email=$1",[email]),'subscribed');
   assert.equal(await h.scalar("select count(*)::int from elio.newsletter_outbox where to_email=$1 and event_type='newsletter_welcome'",[email]),1);
   await page.screenshot({path:join(out,'newsletter-'+width+'.png'),fullPage:true});
   if(guest){assert.equal(await form.locator('a[href*="account.html"]').count(),1);await form.locator('#checkout-signin').click();await page.waitForURL('**/account.html?next=order.html');await page.goto(origin+'/order.html');await page.locator('#checkout-button').click();await page.waitForTimeout(150);assert.equal(await page.locator('#checkout-newsletter').isVisible(),false);const stored=await page.evaluate(()=>localStorage.getItem('elio-newsletter-joined-emails-v1'));assert(stored&&!stored.includes(email));}
  }
  const copyDetails=form.getByRole('button',{name:'Use my details for the recipient',exact:true});
  assert.equal(await copyDetails.count(),method==='delivery'?1:0);
  if(method==='delivery'){
   for(const testWidth of [320,390,768,1440]){
    await page.setViewportSize({width:testWidth,height:1000});
    const tap=await copyDetails.boundingBox(),pill=await copyDetails.locator('span').boundingBox();
    const date=await form.locator('.checkout-fulfillment-summary .badge').boundingBox();
    assert(tap.height>=44 && pill.height<=30 && pill.width<=112,'Compact recipient shortcut with a full tap target at '+testWidth);
    assert(date.x+date.width<=tap.x+1 || date.y+date.height<=tap.y+1,'Date and recipient shortcut have separate space at '+testWidth);
   }
   await page.setViewportSize({width,height:1000});
   await copyDetails.tap({position:{x:12,y:2}});
   assert.equal(await form.locator('[name=recipient_name]').inputValue(),'QA customer');
   assert.equal(await form.locator('[name=recipient_phone]').inputValue(),'09170000000');
   await form.locator('[name=recipient_name]').fill('QA recipient');
   await form.locator('[name=recipient_phone]').fill('09170000001');
   await form.locator('[name=locality]').selectOption('QA City');
   await form.locator('[name=line1]').fill('Test address only');
  }
  if(!guest){assert.equal(await form.locator('[name=promo_code]').inputValue(),'CHECKOUT10');assert(!new URL(page.url()).hash.includes('voucher='));await page.locator('#apply-promo').click();await page.locator('#promo-status').filter({hasText:'applied'}).waitFor();}
  await page.locator('#review-order').click();await page.locator('#place-order').waitFor();
  const review=page.locator('#checkout-dialog');
  assert.equal(await review.evaluate(el=>el.scrollTop),0);assert.equal(await page.evaluate(()=>document.activeElement.id),'checkout-title');
  assert.equal(await review.locator('.review-payment li').count(),2);assert.match(await review.locator('.review-payment').innerText(),/Pay in full/);assert.match(await review.locator('.review-payment').innerText(),/30 minutes/);assert.match(await review.locator('.review-payment').innerText(),/confirmed after payment approval/);
  if(method==='delivery'){assert.match(await review.locator('.review-window').innerText(),/8:30 AM – 5 PM/);assert.match(await review.locator('.review-window').innerText(),/cannot be selected or guaranteed/);}
  else if(pickupHours)assert.match(await review.locator('.review-window').innerText(),/11:30 AM – 7 PM/);else assert.equal(await review.locator('.review-window').count(),0);
  for(const checkWidth of [320,390,768,1440]){await page.setViewportSize({width:checkWidth,height:1000});assert(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
  await page.setViewportSize({width,height:1000});
  await page.locator('#edit-checkout').click();assert.equal(await form.locator('[name=buyer_name]').inputValue(),'QA customer');await page.locator('#review-order').click();await page.locator('#place-order').waitFor();assert.equal(await review.evaluate(el=>el.scrollTop),0);
  await page.screenshot({path:join(out,`review-${width}-${method}.png`),fullPage:true});
  await page.locator('#place-order').click();if(width===1440){await page.getByText(/may already be saved/).waitFor();await page.getByRole('button',{name:'Try again',exact:true}).click();}await page.locator('#proof-form').waitFor();
  assert.equal(Number(await h.scalar('select count(*) from elio.orders where id=$1',[created.id])),1);
  if(width===1440)assert.equal(calls.filter(a=>a==='create_order').length,2);
  assert.equal(created.total_cents,10000-(guest?0:1000)+(method==='delivery'?3000:0));assert.equal(await h.remaining({id:flavor},fixture.date),97);
  assert.equal(created[method==='delivery'?'delivery_window':'pickup_hours'],method==='delivery'?deliveryHours:pickupHours);
  const countdown=page.locator('[data-payment-countdown]');
  assert.match(await countdown.getByRole('timer').innerText(),/^(30:00|29:\d\d)$/);
  assert.equal(await countdown.locator('time').getAttribute('datetime'),new Date(created.payment_deadline).toISOString());
  const deadlineBox=await countdown.boundingBox();assert(deadlineBox.y>=0&&deadlineBox.y+deadlineBox.height<=1000,'The checkout handoff shows the deadline without scrolling');
  if(width===390)await page.locator('.initial-payment').screenshot({path:join(out,'payment-countdown-phone.png')});
  assert(Math.abs(Date.parse(created.payment_deadline)-Date.parse(created.created_at)-30*60000)<1000);
  for(const label of ['GCash','BDO','East West'])assert(await page.getByText(label,{exact:true}).count()>0);
  const bytes=await page.evaluate(async()=>{const c=document.createElement('canvas');c.width=360;c.height=140;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,360,140);x.fillStyle='black';x.font='24px Arial';x.fillText('QA PAYMENT RECEIPT',10,60);return [...new Uint8Array(await(await new Promise(r=>c.toBlob(r,'image/png'))).arrayBuffer())];});
  await page.locator('[name=proof]').setInputFiles({name:'receipt.png',mimeType:'image/png',buffer:Buffer.from(bytes)});await page.getByRole('button',{name:'Submit payment proof',exact:true}).click();await page.getByRole('heading',{name:'Your payment is under review'}).waitFor();
  assert.equal(await countdown.count(),0);assert.equal(uploads.length,1);assert.equal((await h.order(created.id)).payment_status,'under_review');
  const paid=await h.action('approve_payment',await h.order(created.id));assert.equal(paid.total_cents,created.total_cents);
  // Valid long contact values must remain readable without widening the page.
  await db.query("update elio.orders set data=jsonb_set(jsonb_set(data,'{buyer,email}',to_jsonb($2::text)),'{instructions}',to_jsonb($3::text)) where id=$1",[created.id,'customer.with.a.long.address+order-confirmation@example.test','Long reference: '+ 'A'.repeat(150)]);
  await page.locator('#refresh-order').click();await page.getByRole('heading',{name:'Payment approved',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);
  await page.screenshot({path:join(out,`paid-${width}-${method}.png`),fullPage:true});
  results.push({width,method,guest,total_cents:created.total_cents,receipt:uploads[0].type,checks:'Checkout, promo, totals, stock, payment methods, PNG-to-WebP proof, approval'});console.log('PASS browser checkout '+width+'px '+method+' '+(guest?'guest':'verified account'));
  if(width===320)await verifyTrio(ctx,h,origin,fixture.product,fixture.date);
  await ctx.close();
 }
}finally{await browser.close();await db.close();await writeFile(join(out,'report.json'),JSON.stringify(results,null,2));}
