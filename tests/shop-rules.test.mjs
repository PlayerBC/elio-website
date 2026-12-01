import assert from 'node:assert/strict';
import {basketIncreaseLimit} from '../dist/assets/shop/basket-interactions.js';
import {customerDateIssue} from '../dist/assets/shop/shop-rules.js';
import {firstAvailableDate,prepareCatalog,boxStock,basketStockIssues,customerBookingWindow,selectionPrice,availability} from '../dist/assets/shop/shop-rules.js';
const now=new Date('2026-09-24T01:00:00Z');
const settings={paused:false,production_weekdays:[1,2,3,4,5,6],fulfillment_weekdays:[0,1,2,3,4,5,6],cutoff_time:'10:00'};
const flavors=[{id:'a',name:'Vanilla',active:true,in_rotation:true,price_cents:0},{id:'b',name:'Matcha',active:true,in_rotation:true,price_cents:5000}];
const products=prepareCatalog({flavors,products:[{id:'set',kind:'set',active:true,price_cents:99000,lead_days:1,min_quantity:1,flavor_contents:[{product_id:'a',name:'Vanilla',quantity:2},{product_id:'b',name:'Matcha',quantity:1}]},{id:'custom',kind:'custom_box',active:true,price_cents:90000,lead_days:1,min_quantity:1}]}).products;
const inventory=[{product_id:'a',date:'2026-09-25',capacity:0,remaining:0},{product_id:'b',date:'2026-09-25',capacity:0,remaining:0},{product_id:'a',date:'2026-09-26',capacity:3,remaining:3},{product_id:'b',date:'2026-09-26',capacity:2,remaining:2},{product_id:'a',date:'2026-09-27',capacity:10,remaining:10},{product_id:'b',date:'2026-09-27',capacity:10,remaining:10}];
assert.equal(firstAvailableDate([],products,settings,inventory,now),'2026-09-26');
assert.equal(firstAvailableDate([{product_id:'set',quantity:2,selections:{}}],products,settings,inventory,now),'2026-09-27');
assert.equal(firstAvailableDate([],products,{...settings,paused:true},inventory,now),'');
assert.equal(customerBookingWindow(now).maxDate,'2026-10-31');
assert.equal(customerBookingWindow(new Date('2028-01-31T16:00:00Z')).maxDate,'2028-03-31');
assert.equal(boxStock(products[0],'2026-09-26',inventory),1);
assert.equal(selectionPrice(products[0],{}),99000);
assert.throws(()=>selectionPrice(products[0],{flavors:{a:3}}),/cannot be changed/);
assert.equal(selectionPrice(products[1],{flavors:{a:1,b:2}}),100000);
assert.equal(basketStockIssues([{product_id:'set',quantity:1,selections:{}},{product_id:'custom',quantity:1,selections:{flavors:{a:2,b:1}}}],products,inventory,'2026-09-26').length,1);
assert.equal(availability(products[0],'2026-11-01',settings,[],now).available,false);
const limited={...settings,daily_box_remaining:{'2026-09-26':0,'2026-09-27':1}};
const twoBoxes=[{product_id:'set',quantity:1,selections:{}},{product_id:'custom',quantity:1,selections:{flavors:{a:3}}}];
for(const method of ['pickup','delivery'])assert.match(customerDateIssue('2026-09-26',limited,method,now),/fully booked/);
assert.equal(firstAvailableDate([],products,limited,inventory,now),'2026-09-27');
assert.equal(firstAvailableDate(twoBoxes,products,limited,inventory,now),'');
const deliveryOnly={...limited,pickup_blocked_dates:['2026-09-27']};
assert.equal(firstAvailableDate([],products,deliveryOnly,inventory,now,'pickup'),'');
assert.equal(firstAvailableDate([],products,deliveryOnly,inventory,now,'delivery'),'2026-09-27');
assert.equal(firstAvailableDate([{product_id:'set',quantity:1,selections:{}}],products,deliveryOnly,inventory,now,'delivery'),'2026-09-27');
assert.equal(firstAvailableDate([],products.map(p=>({...p,pickup_only:true})),deliveryOnly,inventory,now,'delivery'),'');
assert.match(basketStockIssues(twoBoxes,products,inventory,'2026-09-27',limited)[0],/fewer boxes/);
assert.equal(basketStockIssues(twoBoxes,products,inventory,'2026-09-27').length,0);
assert.equal(basketIncreaseLimit(twoBoxes.slice(0,1),0,products,inventory,'2026-09-27',limited).maximum,1);
assert.match(availability({...products[0],min_quantity:2},'2026-09-27',limited,inventory,now).reason,/minimum order/);
const unavailable=prepareCatalog({flavors:flavors.map(f=>f.id==='b'?{...f,active:false}:f),products}).products;
assert.equal(boxStock(unavailable[0],'2026-09-26',inventory),0);
console.log('PASS 12 shop date, pricing, and shared-stock checks');
assert.equal(boxStock(products[0],'2026-09-28',[]),0);
const monthly=prepareCatalog({flavors:flavors.map(f=>({...f,available_months:['2026-10-01']})),products}).products;
assert.equal(boxStock(monthly[0],'2026-09-27',inventory),0);
assert.equal(firstAvailableDate([],monthly,settings,inventory,now),'');
console.log('PASS unsaved quantities and unpublished/out-of-month flavors have no stock');

// Independent demand calculation for two fixed Vanilla/Vanilla/Matcha boxes
// and custom recipes. Include zero, one, exact fit, surplus and unlimited stock.
const date='2026-09-27';
let combinations=0;
for(const boxes of [0,1,2,3,4,null]) for(const vanilla of [0,1,2,3,6,9,null]) for(const matcha of [0,1,2,3,6,9,null]){
  const stock=[{product_id:'a',date,capacity:vanilla},{product_id:'b',date,capacity:matcha}];
  const limits=boxes===null?{}:{daily_box_remaining:{[date]:boxes}};
  for(const fixed of [0,1,2]) for(const custom of [0,1,2]) for(const a of [0,1,2,3]){
    const lines=[];
    if(fixed)lines.push({product_id:'set',quantity:fixed,selections:{}});
    if(custom)lines.push({product_id:'custom',quantity:custom,selections:{flavors:Object.fromEntries([['a',a],['b',3-a]].filter(([,v])=>v>0))}});
    const fits=fixed+custom<=(boxes??Infinity)&&2*fixed+a*custom<=(vanilla??Infinity)&&fixed+(3-a)*custom<=(matcha??Infinity);
    assert.equal(basketStockIssues(lines,products,stock,date,limits).length===0,fits,JSON.stringify({boxes,vanilla,matcha,fixed,custom,a}));
    combinations++;
  }
}
console.log('PASS '+combinations+' combinations of daily box and flavor stock for fixed and custom baskets');
