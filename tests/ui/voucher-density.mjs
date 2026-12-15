import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
const require=createRequire(import.meta.url),{chromium}=require(join(process.env.PLAYWRIGHT_PACKAGE_ROOT,'playwright'));
const root=resolve(import.meta.dirname,'../../dist'),out=resolve(root,'../test-results/voucher-density'),origin='https://voucher-density.test';await mkdir(out,{recursive:true});
const client=await readFile(join(root,'assets/admin/client.js'),'utf8'),helpers=client.slice(client.indexOf('export function money('));
const titles=['Your welcome treat','A little thank-you from Elio','A sweet return','For your next celebration','A treat from our kitchen','Something sweet to share','Your next Elio moment','With love, from Elio'];
const offers=Array.from({length:8},(_,i)=>({id:'voucher-'+i,source:i?'order':'newsletter',title:titles[i],code:'ELIO-'+String(i+1).padStart(5,'0'),kind:i%2?'fixed':'percent',value:i%2?5000+(i-1)*1000:5+i,min_subtotal_cents:i%3?50000:0,cap_cents:10000,status:'available',expires_at:`2030-10-${String(10+i*2).padStart(2,'0')}T12:23:00+08:00`}));
const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH,headless:true});
const shots=[];
try{
 for(const width of [600,390,320]){
  let count=1,mode='available';const errors=[];
  const context=await browser.newContext({viewport:{width,height:1200}});
  await context.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedVoucher=text;}}});});
  await context.exposeBinding('walletApi',async(_,{action,payload})=>{
   assert.equal(action,'my_vouchers');const all=offers.slice(0,count).map(v=>({...v,status:mode,...(mode==='expired'?{expires_at:v.expires_at.replace('2030','2026')}:{})}));
   const selected=payload.status==='available'?all.filter(v=>['available','reserved'].includes(v.status)):payload.status==='used'?all.filter(v=>v.status==='used'):all.filter(v=>['expired','inactive'].includes(v.status));
   return {vouchers:selected.slice(payload.offset,payload.offset+50),total:selected.length,offset:payload.offset,limit:50,counts:{available:all.filter(v=>['available','reserved'].includes(v.status)).length,used:all.filter(v=>v.status==='used').length,expired:all.filter(v=>['expired','inactive'].includes(v.status)).length}};
  });
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();
   if(u.pathname==='/assets/admin/client.js')return route.fulfill({contentType:'text/javascript',body:`export async function api(action,payload={}){return window.walletApi({action,payload});}${helpers}`});
   if(u.pathname==='/preview.html')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/assets/admin/ordering.css"><link rel="stylesheet" href="/assets/admin/elio.css"><link rel="stylesheet" href="/assets/admin/account.css"><link rel="stylesheet" href="/assets/vouchers.css"><style>.customer-account-page .account-dashboard{margin:12px auto;width:calc(100% - 24px)}</style><body class="customer-account-page"><main class="customer-account account-dashboard"><div id="signed-in"><section id="account-vouchers" aria-label="My vouchers"></section></div></main><script type="module">import {mountVouchers} from "/assets/admin/vouchers.js";window.wallet=mountVouchers(document.querySelector("#account-vouchers"));</script></body></html>'});
   const file=resolve(root,'.'+u.pathname);if(!file.startsWith(root+sep))return route.abort();try{return route.fulfill({body:await readFile(file),contentType:({'.js':'text/javascript','.css':'text/css'})[extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404,body:''});}
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/preview.html');
  const wallet=page.locator('#account-vouchers'),rows=wallet.locator('.voucher-row-details'),details=page.locator('.voucher-details-dialog');
  const use=wallet.locator('.voucher-row-use');
  await rows.first().waitFor();
  assert.equal(await rows.count(),1);
  assert.match(await rows.first().innerText(),/Your welcome treat/);
  assert.match(await rows.first().innerText(),/Expires Oct 10, 2030/);
  assert.equal(await wallet.locator('.voucher-card,.voucher-terms,.voucher-code,[data-voucher-copy],.voucher-note').count(),0);
  assert.equal(await use.getAttribute('href'),'order.html#voucher=ELIO-00001');
  const size=await rows.first().boundingBox(),action=await use.boundingBox();
  assert(size.height>=44&&size.height<=80&&action.x>=size.x+size.width-1,'Compact row and distinct use link');
  await wallet.screenshot({path:join(out,`available-single-${width}.png`)});
  await rows.first().press('Enter');await details.waitFor();
  assert.match(await details.innerText(),/Minimum product spend/);
  assert.equal(await details.locator('a').getAttribute('href'),await use.getAttribute('href'));
  await details.locator('[data-voucher-copy]').click();assert.equal(await page.evaluate(()=>window.copiedVoucher),'ELIO-00001');
  await page.keyboard.press('Escape');await details.waitFor({state:'detached'});
  assert(await rows.first().evaluate(el=>el===document.activeElement));
  for(count=2;count<=8;count++){
   await page.locator('[data-voucher-refresh]').click();await page.locator('.voucher-compact').first().waitFor();
   assert.equal(await page.locator('.voucher-card').count(),0);assert.equal(await page.locator('.voucher-compact').count(),Math.min(count,4));
   assert.equal(await use.count(),Math.min(count,4));
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const file=`vouchers-${count}-${width}-page-1.png`;await page.mouse.move(0,0);await page.locator('#account-vouchers').screenshot({path:join(out,file)});shots.push({count,width,page:1,file});
   await page.locator('[data-voucher-details]').first().click();await page.locator('.voucher-details-dialog').waitFor();
   const dialog=page.locator('.voucher-details-dialog');assert.match(await dialog.innerText(),/Manila time/);assert.match(await dialog.innerText(),/ELIO-00001/);
   await dialog.locator('[data-voucher-copy]').click();assert.equal(await page.evaluate(()=>window.copiedVoucher),'ELIO-00001');await dialog.getByText('Code copied.',{exact:true}).waitFor();
   if(count===2)await page.screenshot({path:join(out,`voucher-details-${width}.png`)});
   await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});assert.equal(await page.locator('[data-voucher-details]').first().evaluate(el=>el===document.activeElement),true);
   if(count>4){
    await page.locator('[data-voucher-page=next]').click();await page.getByText(`5–${count} of ${count}`,{exact:true}).waitFor();
    assert.equal(await page.locator('.voucher-compact').count(),count-4);assert.equal(await page.locator('[data-voucher-page=next]').isDisabled(),true);
    assert.equal(await use.first().getAttribute('href'),'order.html#voucher=ELIO-00005');
    const file=`vouchers-${count}-${width}-page-2.png`;await page.mouse.move(0,0);await page.locator('#account-vouchers').screenshot({path:join(out,file)});shots.push({count,width,page:2,file});
    await page.locator('[data-voucher-details]').first().click();assert.match(await page.locator('.voucher-details-dialog').innerText(),/ELIO-00005/);await page.locator('[data-voucher-close]').click();
    await page.locator('[data-voucher-page=previous]').click();await page.getByText(`1–4 of ${count}`,{exact:true}).waitFor();
   }
  }
  count=8;await page.locator('[data-voucher-refresh]').click();await page.locator('[data-voucher-page=next]').click();await page.getByText('5–8 of 8',{exact:true}).waitFor();
  count=1;await page.locator('[data-voucher-refresh]').click();await rows.first().waitFor();
  assert.equal(await rows.count(),1);assert.equal(await use.count(),1);assert.equal(await wallet.locator('.voucher-card').count(),0);
  mode='reserved';await page.locator('[data-voucher-refresh]').click();await rows.first().waitFor();
  assert.match(await rows.first().innerText(),/Reserved for an order/);assert.equal(await use.count(),0);
  await rows.first().click();assert.match(await details.innerText(),/attached to an unpaid order/);
  assert.equal(await details.locator('a').count(),0);await details.locator('[data-voucher-close]').click();
  count=2;
  mode='used';await page.locator('[data-voucher-tab=used]').click();await page.locator('.voucher-compact').first().waitFor();assert.equal(await page.locator('.voucher-compact a').count(),0);
  count=1;mode='expired';await page.locator('[data-voucher-tab=expired]').click();
  await rows.first().waitFor();
  assert.equal(await rows.count(),1);
  assert.match(await rows.first().innerText(),/5% off/);
  assert.match(await rows.first().innerText(),/Your welcome treat/);
  assert.match(await rows.first().innerText(),/Expired Oct 10, 2026/);
  assert.equal(await wallet.locator('.voucher-card,.voucher-terms,.voucher-code,[data-voucher-copy],.voucher-note,a').count(),0);
  const height=(await rows.first().boundingBox()).height;
  assert(height>=44&&height<=80,`Expired voucher row height ${height} at ${width}px`);
  await page.mouse.move(0,0);
  await wallet.screenshot({path:join(out,`expired-single-${width}.png`)});
  await rows.first().locator('.voucher-row-title').click();
  await details.waitFor();
  assert.match(await details.innerText(),/Minimum product spend/);
  assert.match(await details.innerText(),/Manila time/);
  assert.equal(await details.locator('[data-voucher-copy],a').count(),0);
  await page.keyboard.press('Escape');await details.waitFor({state:'detached'});
  assert(await rows.first().evaluate(el=>el===document.activeElement));

  count=5;await page.locator('[data-voucher-refresh]').click();await rows.nth(3).waitFor();
  assert.equal(await rows.count(),4);
  assert.match(await rows.nth(1).innerText(),/₱50 off/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.mouse.move(0,0);
  await wallet.screenshot({path:join(out,`expired-list-${width}.png`)});
  await page.locator('[data-voucher-page=next]').click();await page.getByText('5–5 of 5',{exact:true}).waitFor();
  assert.equal(await rows.count(),1);
  await rows.first().press('Enter');await details.waitFor();assert.match(await details.innerText(),/ELIO-00005/);
  await details.locator('[data-voucher-close]').click();
  count=1;mode='inactive';await page.locator('[data-voucher-refresh]').click();
  await rows.getByText('Unavailable',{exact:true}).waitFor();
  assert.doesNotMatch(await rows.first().innerText(),/Expired/);
  assert.equal(await rows.count(),1);
  await page.locator('[data-voucher-details]').first().click();await page.evaluate(()=>window.wallet.destroy());assert.equal(await page.locator('.voucher-details-dialog').count(),0);
  assert.deepEqual(errors,[]);await context.close();console.log(`PASS 1–8 voucher layouts, paging, copy, details, status and shrinking count at ${width}px`);
 }
 await writeFile(join(out,'previews.json'),JSON.stringify(shots,null,2));
}finally{await browser.close();}
