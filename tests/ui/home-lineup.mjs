import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve, join, sep, extname } from 'node:path';
import { textureClip } from '../helpers/flavor-video.mjs';
import { config } from '../../dist/assets/admin/config.js';
import { readHomeCollection } from '../../dist/assets/shop/home-content.js';
import { renderPhotoPage } from '../../lib/public-photo-page.mjs';

const { chromium } = createRequire(import.meta.url)(join(process.env.PLAYWRIGHT_PACKAGE_ROOT,'playwright'));
const root = resolve(import.meta.dirname, '../../dist');

const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH,headless:true});
const origin = 'https://monthly.test';
const media = config.supabaseUrl + '/storage/v1/object/public/';
const uuid = i => '11111111-1111-4111-8111-' + String(i).padStart(12, '0');
const flavor = (i, name) => ({
  id: uuid(i), slug: name.toLowerCase(), name, photos: [media + 'product-images/' + uuid(12) + '/' + uuid(i) + '.webp'],
  texture_video_path: uuid(12) + '/' + uuid(i) + '.webm', description: 'Small-batch cheesecake.'
});
const flavors = ['Vanilla','Gorgonzola','Chocolate','Ube','Matcha','Hojicha','Past','Future','Hidden'].map((name,i)=>flavor(i+1,name));
flavors[8].collection_hidden = true;
const menu = () => ({
  current_month:'2026-12-01', next_month:'2027-01-01', flavors,
  menus:[
    {month:'2026-12-01',published:true,flavor_ids:[1,2,3,4,5,6,9].map(uuid)},
    {month:'2027-01-01',published:true,flavor_ids:[uuid(8)]}
  ]
});
const types = {'.js':'text/javascript','.html':'text/html','.css':'text/css','.webp':'image/webp','.png':'image/png','.ttf':'font/ttf','.svg':'image/svg+xml'};
const errors = [];
async function open({served=false, holdPhoto=false, width=390, reduced=false, data=menu(), broken=false, intro='Owner-published introduction.'}={}) {
  const page = await browser.newPage({viewport:{width,height:844},reducedMotion:reduced?'reduce':'no-preference',hasTouch:width<=710,isMobile:width<=710});
  const clips = [], calls = [];
  const originals = [];
  let releasePhoto;
  const firstPhoto = new Promise(resolve=>{releasePhoto=resolve;});
  const servedCollection = served && await readHomeCollection({fetcher:async()=>Response.json(data)});
  page.on('request',r=>{
    if (r.url().endsWith('home-editorial-hero.webp')) originals.push(r.url());
  });
  page.setDefaultTimeout(9000);
  page.on('pageerror',e => errors.push(e.message));
  await page.route('**/*',async route => {
    const req = route.request();
    const u = new URL(req.url());
    const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'apikey,content-type'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(u.pathname==='/rest/v1/rpc/shop_api') {
      const {p_action,p_token} = req.postDataJSON();
      calls.push([p_action,p_token]);
      const response = {
        home_catalog:{flavors, boxes:[{id:'pair',name:'The Signature Trio',photos:flavors[1].photos,price_cents:112500}],custom_box:{id:'build',name:'Build your own trio',photos:flavors[2].photos,price_cents:110000}},
        flavor_collection:data, website_photos:{photos:{},homepage_intro:intro}
      }[p_action];
      return route.fulfill({headers,contentType:'application/json',body:JSON.stringify(response||{})});
    }
    if(req.url().startsWith(media+'flavor-videos/')) {
      clips.push(req.url());
      return route.fulfill({headers,status:broken?404:200,contentType:'video/webm',body:textureClip});
    }
    if(req.url().startsWith(media+'product-images/')) {
      if(holdPhoto && req.url()===flavors[0].photos[0])await firstPhoto;
      return route.fulfill({headers,contentType:'image/webp',body:await readFile(join(root,'assets/home-editorial-gift.webp'))});
    }
    if(served && u.pathname==='/index.html'){
      const raw=await readFile(join(root,'index.html'),'utf8');
      const html=renderPhotoPage(raw,'/',{},null,intro,servedCollection);
      return route.fulfill({contentType:'text/html',body:html});
    }
    if(u.origin!==origin)return route.abort();
    if(['/assets/shop/newsletter.js','/assets/site-maintenance.js','/assets/site-analytics.js'].includes(u.pathname))
      return route.fulfill({contentType:'text/javascript',body:''});
    const path = resolve(root,'.'+u.pathname);
    if(!path.startsWith(root+sep))return route.abort();
    try {return route.fulfill({contentType:types[extname(path)]||'application/octet-stream',body:await readFile(path)});}
    catch{return route.fulfill({status:404,body:''});}
  });
  await page.goto(origin+'/index.html',{waitUntil:holdPhoto?'domcontentloaded':'load'});
  await page.locator('.home-lineup').waitFor({state:'attached'});
  await page.evaluate(()=>document.fonts.ready);
  assert.equal(await page.locator('[data-homepage-intro]').innerText(),intro || 'Caramelized on the outside, rich and creamy within. Each Basque begins with carefully chosen ingredients. Discover a new collection of flavors each month.');
  assert.match(await page.locator('[data-trio-price]').innerText(),/1,100/);
  assert.equal(await page.locator('.home-flavors-link').getAttribute('href'),'flavors.html#collection-panel');
  assert.equal(await page.locator('.home-packaging-photos img').count(),2);
  assert.equal(await page.locator('#packaging-title').innerText(),'Perfect for gifting');
  assert.equal(await page.locator('[data-custom-box-link]').getAttribute('href'),'order.html?product=build');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert(calls.every(([action,t])=>['home_catalog','website_photos','flavor_collection'].includes(action)&&!t));
  if(served)assert(!calls.some(([action])=>action==='flavor_collection'),'Use the lineup from the first response');
  return {page,clips,originals,releasePhoto};
}
try {
  {
    const {page,clips,originals,releasePhoto} = await open({served:true,holdPhoto:true});
    const opening = page.locator('.home-film-layer').first();
    try {
      await page.waitForFunction(()=>document.querySelector('.home-film-layer video')?.readyState>=2);
      assert.equal(await opening.locator('video').evaluate(v=>getComputedStyle(v).opacity),'0');
      assert.equal(await opening.locator('img').getAttribute('src'),flavors[0].photos[0]);
      assert(await opening.locator('img').evaluate(img=>!img.complete));
      assert(!await page.locator('.home-film [data-website-photo]').count());
    } finally { releasePhoto(); }
    await page.waitForFunction(()=>{
      const layer=document.querySelector('.home-film-layer');
      const opacity=+getComputedStyle(layer.querySelector('video')).opacity;
      return layer.querySelector('img').naturalWidth>0 && opacity>0 && opacity<1;
    });
    await page.waitForFunction(()=>+getComputedStyle(document.querySelector('.home-film-layer video')).opacity===1);
    assert(clips[0].endsWith(flavors[0].texture_video_path));
    assert.deepEqual(originals,[]);
    await page.close();
  }
  {
    const {page,clips,originals} = await open();
    assert.deepEqual(originals,[]);
    const film = page.locator('.home-film');
    assert.deepEqual(await page.locator('.home-flavor').evaluateAll(nodes=>nodes.map(a=>a.hash)),flavors.slice(0,6).map(f=>'#flavor-'+f.slug));
    await page.waitForFunction(()=>document.querySelector('.home-film-layer.has-frame video')?.readyState>=2);
    await page.waitForFunction(()=> {
      const layers = [...document.querySelectorAll('.home-film-layer')];
      return layers.length===2 && +layers[0].style.opacity===1 && +layers[1].style.opacity>0 && +layers[1].style.opacity<1 &&
        layers.every(n=>n.classList.contains('has-frame')&&!n.querySelector('video').paused);
    });
    await page.waitForFunction(()=>document.querySelector('.home-film-name').textContent==='Gorgonzola');
    assert(clips.every(url=>flavors.slice(0,3).some(f=>url.endsWith(f.texture_video_path))));
    await page.locator('.home-film-toggle').tap();
    await page.waitForFunction(()=>[...document.querySelectorAll('.home-film video')].every(v=>v.paused));
    await page.locator('.home-film-name').tap();
    await page.locator('#detail-dialog[open]').waitFor();
    assert.equal(await page.locator('#dialog-title').innerText(),'Gorgonzola');
    await page.keyboard.press('Escape');
    await page.locator('#detail-dialog').waitFor({state:'hidden'});
    await page.locator('.home-film-toggle').tap();
    await page.waitForFunction(()=>[...document.querySelectorAll('.home-film video')].some(v=>!v.paused));
    await page.locator('#collection').evaluate(n=>n.scrollIntoView({behavior:'instant'}));
    await page.waitForFunction(()=>[...document.querySelectorAll('.home-film video')].every(v=>v.paused));
    assert(await page.locator('.home-flavor .product-photo img').evaluateAll(images => images.every(image=>{
      const box = image.parentElement.getBoundingClientRect(), photo = image.getBoundingClientRect();
      return photo.top <= box.top && photo.bottom >= box.bottom && photo.left <= box.left && photo.right >= box.right;
    })), 'Every flavor photo fills its rounded square');
    await page.locator('.home-flavor').nth(3).tap();
    await page.locator('#detail-dialog[open]').waitFor();
    assert.equal(await page.locator('#dialog-title').innerText(),'Ube');
    await page.keyboard.press('Escape');
    await page.locator('#detail-dialog').waitFor({state:'hidden'});
    assert(await page.locator('.home-flavor').nth(3).evaluate(n=>document.activeElement===n));
    assert(await film.locator('video').count()<=2);
    await page.close();
  }
  for(const width of [320,768,1440]) {
    const next = menu();next.current_month='2027-01-01';
    const {page,clips} = await open({width,reduced:true,data:next});
    await page.locator('.home-film-name').waitFor();
    assert.equal(await page.locator('.home-film-name').innerText(),'Future');
    assert.equal(await page.locator('.home-flavor').count(),1);
    assert.deepEqual(clips,[]);
    await page.close();
  }
  {
    const hidden = menu();hidden.menus[0].published=false;
    const {page,clips} = await open({data:hidden,intro:null});
    assert.equal(await page.locator('.home-flavor,.home-film video').count(),0);
    assert(await page.locator('.hero-image').isVisible());
    assert.deepEqual(clips,[]);
    await page.close();
  }
  {
    const {page} = await open({broken:true});
    await page.locator('.home-film-name').waitFor();
    assert(await page.locator('.home-film-layer img').first().isVisible());
    assert.equal(await page.locator('.home-film-layer.has-frame').count(),0);
    await page.close();
  }
  assert.deepEqual(errors,[]);
  console.log('Homepage checks passed: current, hidden and future menus, films, fallback photography, links, focus, paused/reduced motion and responsive layout.');
} finally {
  await browser.close();
}
