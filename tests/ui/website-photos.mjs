import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join,resolve,extname} from 'node:path';
import {photoSlots} from '../../dist/assets/website-photo-slots.js';
const require=createRequire(import.meta.url),{chromium}=require(join(process.env.PLAYWRIGHT_PACKAGE_ROOT,'playwright'));
const root=resolve('dist'),out=resolve('test-results/website-photos'),origin='https://eliocheesecakes.com',owner='11111111-1111-4111-8111-111111111111';
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH,headless:true});
const photos=Object.fromEntries(photoSlots.map(s=>[s.id,{path:null,alt:'',position_x:50,position_y:50,revision:0}])),uploads=[],checks=[],control={failSave:false,failRead:false};
const sdk=`export function createClient(){return {
 auth:{initialize:async()=>({error:null}),onAuthStateChange:()=>{},getSession:async()=>({data:{session:{user:{id:'${owner}',email:'owner@example.test'}}}}),getUser:async()=>({data:{user:{id:'${owner}'}}})},
 rpc:async(name,body)=>{try{return {data:await window.photoRpc(body)}}catch(error){return {error:{message:error.message}}}},
 storage:{from:bucket=>({upload:async(path,file)=>{await window.photoUpload({bucket,path,type:file.type,size:file.size,header:[...new Uint8Array(await file.slice(0,12).arrayBuffer())]});return {};},getPublicUrl:path=>({data:{publicUrl:'https://dzxyhckkkrzqpwpavngn.supabase.co/storage/v1/object/public/website-images/'+path}})})},functions:{invoke:async()=>({data:{}})}}};`;
let settings={paused:false,edit_revision:13};
async function rpc({p_action:a,p_payload:p={}}){
 if(a==='site_status')return {active:false,announce:false,server_time:new Date().toISOString()};
 if(a==='website_photos'){if(control.readGate)await control.readGate;if(control.failRead)throw Error('Temporary service failure');return {photos:structuredClone(photos),homepage_intro:settings.homepage_intro};}
 if(a==='save_settings'){
  assert.deepEqual(Object.keys(p.settings),['homepage_intro']);
  if(p.expected_revision!==settings.edit_revision)throw Error('This record changed. Refresh and reopen before saving.');
  settings={...settings,...p.settings,edit_revision:settings.edit_revision+1};return settings;
 }
 if(a==='save_website_photo'){
  if(control.failSave){control.failSave=false;throw Error('Temporary save failure. Try again.');}
  if(p.revision!==photos[p.slot].revision)throw Error('This photo changed. Reload the saved photo before saving again.');
  const row={path:p.path,alt:p.path?p.alt:'',position_x:p.path?p.position_x:50,position_y:p.path?p.position_y:50,revision:p.revision+1};photos[p.slot]=row;return row;
 }
 if(a==='admin_bootstrap')return {role:'owner',products:[],categories:[],orders:[],inventory:[],promos:[],zones:[],settings:structuredClone(settings),staff:[]};
 if(a==='home_catalog')return {flavors:[],boxes:[]};
 if(a==='flavor_collection')return {flavors:[],monthly:[],next_monthly:[]};
 return {};
}
async function context(width){
 const ctx=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block'});
 await ctx.exposeFunction('photoRpc',rpc);await ctx.exposeFunction('photoUpload',async info=>uploads.push(info));
 await ctx.addInitScript(()=>{localStorage.setItem('elio-analytics-choice-v1',JSON.stringify({value:'denied',expires:Date.now()+86400000}));});
 await ctx.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.href==='https://esm.sh/@supabase/supabase-js@2.102.0')return route.fulfill({contentType:'text/javascript',body:sdk});
  if(u.pathname==='/rest/v1/rpc/shop_api'){try{return route.fulfill({contentType:'application/json',body:JSON.stringify(await rpc(route.request().postDataJSON()))});}catch{return route.fulfill({status:503,body:'{}'});}}
  if(u.pathname.startsWith('/storage/v1/object/public/website-images/')){
   if(u.pathname.includes('ffffffff-ffff-ffff-ffff-ffffffffffff'))return route.fulfill({status:404});
   return route.fulfill({contentType:'image/webp',body:await readFile(join(root,'assets/home-editorial-gift.webp'))});
  }
  if(u.origin!==origin)return route.fulfill({status:200,contentType:'application/json',body:'{}'});
  try{const path=join(root,u.pathname==='/'?'index.html':u.pathname);return route.fulfill({contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.png':'image/png','.ttf':'font/ttf'})[extname(path)]||'application/octet-stream',body:await readFile(path)});}catch{return route.fulfill({status:404,body:''});}
 });return ctx;
}
async function clearLayout(page){await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
try{
 const ctx=await context(1440),page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/manage.html#website-photos');await page.getByRole('heading',{name:'Website photos',exact:true}).waitFor();await clearLayout(page);
 const input=page.locator('#homepage-intro'),save=page.getByRole('button',{name:'Save introduction'});
 assert.equal(await input.inputValue(),'Caramelized on the outside, rich and creamy within. Each Basque begins with carefully chosen ingredients. Discover a new collection of flavors each month.');
 await input.fill(' ');assert(await save.isDisabled());
 const copy='Real cheesecake. <b>Still plain text</b> & fresh.';
 await input.fill(copy);
 await page.locator('[data-photo-page="story"]').click();await page.locator('[data-photo-page="home"]').click();
 assert.equal(await input.inputValue(),copy);
 await save.click();await page.getByText('Saved. Your introduction is published on the homepage.').waitFor();
 assert.equal(settings.homepage_intro,copy);
 const fresh=await context(390),guest=await fresh.newPage();
 await guest.goto(origin+'/index.html');await guest.waitForFunction(copy=>document.querySelector('[data-homepage-intro]').textContent===copy,copy);
 assert.equal(await guest.locator('[data-homepage-intro] b').count(),0);
 await fresh.close();
 const next='Our latest flavors';
 await input.fill(next);await save.click();await page.getByText('Saved. Your introduction is published on the homepage.').waitFor();
 await page.reload();assert.equal(await input.inputValue(),next);
 await page.setViewportSize({width:320,height:740});await clearLayout(page);await page.setViewportSize({width:1440,height:1000});
 checks.push('Owner saves only the introduction, a separate visitor sees it as plain text and a new edit survives refresh.');
 const card=()=>page.locator('[data-photo-slot="home_hero"]');
 assert.equal(await page.locator('[data-photo-slot]').count(),5);
 const png=await page.screenshot({clip:{x:0,y:0,width:600,height:400}});
 await card().locator('[type=file]').setInputFiles({name:'new-banner.png',mimeType:'image/png',buffer:png});
 await card().getByText('Unsaved photo changes.',{exact:true}).waitFor();
 assert.equal(photos.home_hero.path,null);assert.equal(uploads.length,0);
 await card().locator('[name=alt]').fill('Freshly baked cheesecakes');
 await card().locator('[name=position_x]').fill('72');await card().locator('[name=position_y]').fill('38');
 await page.locator('[data-view=settings]').click();await page.getByRole('button',{name:'Keep editing',exact:true}).click();assert(await card().isVisible());
 control.failSave=true;await card().getByRole('button',{name:'Save photo',exact:true}).click();await card().getByRole('alert').waitFor();assert.equal(photos.home_hero.path,null);
 assert.equal(uploads.length,2);assert.deepEqual(uploads[1].header.slice(0,3),[255,216,255]);assert.equal(uploads[1].type,'image/jpeg');assert.equal(uploads[1].path,uploads[0].path.replace(/\.webp$/,'.jpg'));assert.equal(uploads[0].bucket,'website-images');assert.equal(uploads[0].type,'image/webp');assert.equal(String.fromCharCode(...uploads[0].header.slice(8)),'WEBP');
 await card().getByRole('button',{name:'Save photo',exact:true}).click();await card().getByText('Saved. This photo is now published.',{exact:true}).waitFor();assert.equal(uploads.length,2);assert.equal(photos.home_hero.position_x,72);
 await card().locator('[name=alt]').fill('Pending conflicting description');photos.home_hero.revision++;
 await card().getByRole('button',{name:'Save photo',exact:true}).click();await card().getByRole('alert').waitFor();assert.equal(photos.home_hero.alt,'Freshly baked cheesecakes');
 await card().getByRole('button',{name:'Reload saved',exact:true}).click();await card().getByText('Your photo is published.',{exact:true}).waitFor();assert.equal(await card().locator('[name=alt]').inputValue(),'Freshly baked cheesecakes');
 assert.equal(await page.getByRole('button',{name:'Restore original',exact:true}).count(),0);
 assert.ok(photos.home_hero.path);
 checks.push('Owner upload converts PNG to WebP, previews before publishing, retains failed drafts, retries without duplicate uploads, and reloads the published photo after a stale save.');
 for(const width of [1440,768,390,320]){await page.setViewportSize({width,height:1000});await clearLayout(page);await page.screenshot({path:join(out,'admin-'+width+'.png'),fullPage:true});}
 for(const p of ['story','shop','flavors']){await page.locator(`[data-photo-page="${p}"]`).click();assert.equal(await page.locator('[data-photo-slot]').count(),photoSlots.filter(s=>s.page===p).length);await clearLayout(page);}
 await ctx.close();assert.deepEqual(errors,[]);
 checks.push('All 14 photo slots grouped by page; admin navigation and layouts pass at 1440, 768, 390 and 320 pixels.');
 // Publish independent fixtures for every binding, including a dynamically inserted popup image.
 for(const [i,slot] of photoSlots.entries())photos[slot.id]={path:owner+'/'+`${String(i+1).padStart(8,'0')}-2222-4222-8222-222222222222.webp`,alt:'Replacement '+slot.id,position_x:23+i,position_y:40,revision:2};
 // Hold the metadata response across cold load and warm reload, including a newly published photo.
 const refreshCtx=await context(390),refresh=await refreshCtx.newPage(),bundled=[];
 refresh.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/assets/home-editorial-hero.webp'))bundled.push(r.url());});
 for(const [iteration,id] of ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'].entries()){
  let release;
  control.readGate=new Promise(resolve=>{release=resolve;});
  photos.home_hero={...photos.home_hero,path:owner+'/'+id+'.webp',alt:'Published home photo '+iteration};
  if(iteration)await refresh.reload({waitUntil:'domcontentloaded'});else await refresh.goto(origin+'/index.html',{waitUntil:'domcontentloaded'});
  const hero=refresh.locator('img[data-website-photo=home_hero]');
  try{
   assert.equal(await refresh.locator('#hero-title').isVisible(),true);
   assert.equal(await hero.getAttribute('src'),null);
   assert.equal(await hero.isVisible(),false);
   assert.deepEqual(bundled,[]);
  }finally{release();control.readGate=null;}
  await refresh.waitForFunction(path=>document.querySelector('img[data-website-photo=home_hero]')?.currentSrc.endsWith(path),photos.home_hero.path);
  assert.equal(await hero.getAttribute('alt'),photos.home_hero.alt);
  assert.equal(await hero.isVisible(),true);
  assert.deepEqual(bundled,[]);
 }
// Delay each first read. No responsive candidate or preload may request the original photo.
 for(const file of ['order.html','story.html','flavors.html']){
  const pageId=file==='order.html'?'shop':file.replace('.html','');
  const urls=photoSlots.filter(slot=>slot.page===pageId).map(slot=>'/'+slot.src);
  for(const width of [390,1440]){
   await refresh.setViewportSize({width,height:900});
   const requests=[];
   const observe=req=>{if(req.resourceType()==='image'&&urls.includes(new URL(req.url()).pathname))requests.push(req.url());};
   refresh.on('request',observe);
   let release;control.readGate=new Promise(resolve=>{release=resolve;});
   try{
    await refresh.goto(origin+'/'+file,{waitUntil:'domcontentloaded'});
    const pending=await refresh.locator('[data-website-photo]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute(n.tagName==='SOURCE'?'srcset':'src')));
    assert(pending.length>0);assert(pending.every(src=>src===null));
    assert.deepEqual(requests,[]);
   }finally{release();control.readGate=null;}
   await refresh.waitForFunction(()=>[...document.querySelectorAll('[data-website-photo]')].every(n=>n.dataset.websitePhotoApplied));
   assert.deepEqual(requests,[]);
   refresh.off('request',observe);
  }
 }
 await refresh.goto(origin+'/index.html');
 control.failRead=true;await refresh.reload();
 await refresh.waitForFunction(path=>document.querySelector('img[data-website-photo=home_hero]')?.currentSrc.endsWith(path),photos.home_hero.path);
 assert.deepEqual(bundled,[]);await refreshCtx.close();
 const cold=await context(320),offline=await cold.newPage();
 await offline.goto(origin+'/index.html');
 await offline.waitForFunction(()=>document.querySelector('img[data-website-photo=home_hero]')?.currentSrc.endsWith('/assets/home-editorial-hero.webp'));
 await cold.close();control.failRead=false;
 checks.push('Delayed home, shop, story and flavor visits never request bundled originals before the published photo. An outage uses the last verified photo, or the original on a first visit.');
 for(const width of [1440,390,320]){
  const ctx=await context(width),page=await ctx.newPage();
  for(const file of ['index.html','story.html','order.html','flavors.html']){
   await page.goto(origin+'/'+file);await page.waitForFunction(()=>[...document.querySelectorAll('[data-website-photo]')].every(n=>n.dataset.websitePhotoApplied));await clearLayout(page);
   const applied=await page.locator('[data-website-photo]').evaluateAll(nodes=>nodes.map(n=>({id:n.dataset.websitePhoto,src:n.getAttribute(n.tagName==='SOURCE'?'srcset':'src')})));
   for(const n of applied)assert(n.src.endsWith(photos[n.id].path),JSON.stringify(n));
   if(file==='index.html'){
    await page.evaluate(()=>location.hash='#box');
    await page.locator('[data-website-photo=home_gift_detail]').waitFor();await page.waitForFunction(()=>document.querySelector('[data-website-photo=home_gift_detail]').dataset.websitePhotoApplied);
    assert(await page.locator('[data-photo-disclaimer]').isHidden());await page.keyboard.press('Escape');
   }
   if(file==='order.html'){
    const gift=page.locator('img[data-website-photo=shop_gift]');const actual=await gift.evaluate(img=>({src:img.currentSrc,position:img.style.objectPosition,alt:img.alt}));const id=width<=600?'shop_gift_mobile':'shop_gift';assert(actual.src.endsWith(photos[id].path));assert.equal(actual.alt,photos[id].alt);
    await page.setViewportSize({width:width<=600?1440:390,height:1000});await page.waitForTimeout(50);const switched=width<=600?'shop_gift':'shop_gift_mobile';assert.equal(await gift.getAttribute('alt'),photos[switched].alt);await page.setViewportSize({width,height:1000});
   }
   await page.locator('.elio-footer').screenshot({path:join(out,file.replace('.html','')+'-footer-'+width+'.png')});
  }
  await ctx.close();
 }
 checks.push('Every public binding uses its own saved photo and description; dynamic gifting popup and responsive shop picture switch correctly. Footers fit all four pages at 1440, 390 and 320 pixels.');
 const ctx2=await context(390),fallback=await ctx2.newPage();control.failRead=true;await fallback.goto(origin+'/story.html');await fallback.waitForTimeout(300);assert((await fallback.locator('[data-website-photo=story_hero]').getAttribute('src')).startsWith('assets/'));
 control.failRead=false;photos.story_hero.path=owner+'/ffffffff-ffff-ffff-ffff-ffffffffffff.webp';await fallback.reload();await fallback.waitForTimeout(300);assert((await fallback.locator('[data-website-photo=story_hero]').getAttribute('src')).startsWith('assets/'));await clearLayout(fallback);await ctx2.close();
 checks.push('Settings outage and missing replacement image retain the original photo.');
}finally{await browser.close();await writeFile(join(out,'checks.json'),JSON.stringify(checks,null,2));}
console.log(JSON.stringify(checks,null,2));
