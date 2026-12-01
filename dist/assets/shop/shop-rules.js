import {boxQuestions} from './box-questions.js';
// Display helpers only. PostgreSQL revalidates all customer checkout rules.
const manilaDateFormatter = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'});
const manilaTimeFormatter = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function dateInManila(value = new Date()) {
  const parts = manilaDateFormatter.formatToParts(new Date(value));
  return ['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');
}
export function addDays(date,n) {const d=new Date(`${date}T00:00:00Z`);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
export function dayOfWeek(date){return new Date(`${date}T00:00:00Z`).getUTCDay()}
export function allowsSameDay(product){return product?.allow_same_day===true&&Number(product.lead_days)===0}
export function sameDayOpen(settings,now=new Date()){
  if(!settings.cutoff_time)return true;
  const parts=manilaTimeFormatter.format(now).split(':').map(Number);
  const cutoff=String(settings.cutoff_time).split(':').map(Number);
  return parts[0]*3600+parts[1]*60+parts[2]+now.getMilliseconds()/1000 < cutoff[0]*3600+cutoff[1]*60+(cutoff[2]||0);
}
// Same-day eligibility is opt-in; the final month is shared by all customers.
// Manila's calendar date controls both boundaries, regardless of device timezone.
export function customerBookingWindow(now=new Date(),allowSameDay=false){
  const today=dateInManila(now),end=new Date(`${today.slice(0,7)}-01T12:00:00Z`);
  end.setUTCMonth(end.getUTCMonth()+2,0);
  const maxDate=end.toISOString().slice(0,10);
  return {today,minDate:allowSameDay?today:addDays(today,1),maxDate,minMonth:today.slice(0,7),maxMonth:maxDate.slice(0,7)};
}
export function customerDateIssue(date,settings={},method='pickup',now=new Date(),allowSameDay=false){
  if(!date)return '';
  const parsed=new Date(`${date}T12:00:00Z`);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)return 'Choose a valid fulfillment date.';
  const window=customerBookingWindow(now,allowSameDay&&sameDayOpen(settings,now));
  if(date<window.today)return 'Choose an available date; past-date bookings are unavailable.';
  if(date<window.minDate)return allowSameDay?'The same-day order cutoff has passed. Choose tomorrow or a later date.':'Same-day orders require eligible ready-stock products. Choose tomorrow or a later date.';
  if(date>window.maxDate)return `Bookings are open through ${window.maxDate}. Choose a date in the current month or next month.`;
  return fulfillmentIssue(method,date,settings);
}
export function earliestLeadDate(product,settings,now = new Date()){
  const today=dateInManila(now),week=settings.production_weekdays??[0,1,2,3,4,5,6];
  if(allowsSameDay(product))return sameDayOpen(settings,now)?today:addDays(today,1);
  let count=Math.max(0,Number(product.lead_days)||0);
  if(count===0)return addDays(today,1);
  // A configured cutoff lets an eligible order day count before that time.
  // With no cutoff, retain the next-day production start. Fulfillment is later.
  const start=settings.cutoff_time&&sameDayOpen(settings,now)?0:1;
  for(let n=start;n<start+3660;n++){
    const date=addDays(today,n);
    if(week.includes(dayOfWeek(date))&&!(settings.nonproduction_dates??[]).includes(date))count--;
    if(count===0)return addDays(date,1);
  }
  return null;
}
export function dailyBoxRemaining(settings, date) {
  return settings?.daily_box_remaining?.[date] ?? Infinity;
}
export function basketBoxIssue(items, date, settings) {
  const remaining = dailyBoxRemaining(settings, date);
  const quantity = items.reduce((sum, line) => sum + Number(line.quantity), 0);
  if (quantity <= remaining) return '';
  return remaining === 0 ? 'This date is fully booked. Choose another date.' : 'There isn’t room for this many boxes on this date. Choose fewer boxes or another date.';
}
export function fulfillmentIssue(method,date,settings){
  if(!date)return '';
  if(!(settings.fulfillment_weekdays??[0,1,2,3,4,5,6]).includes(dayOfWeek(date))||(settings.blocked_dates??[]).includes(date))return 'Closed to new orders on this date. Choose another date.';
  if(dailyBoxRemaining(settings,date)===0)return 'This date is fully booked. Choose another date.';
  if((settings[`${method}_blocked_dates`]??[]).includes(date))return `${method==='delivery'?'Delivery':'Pickup'} is unavailable on this date. Choose another date or fulfillment method.`;
  return '';
}
export function deliveryRestriction(items,products,date,settings){
  const names=[...new Set(items.map(line=>products.find(p=>p.id===line.product_id)).filter(p=>p?.pickup_only===true).map(p=>p.name))];
  if(names.length)return `Pickup only: ${names.join(', ')}. Choose pickup for this basket, or remove these products to use delivery.`;
  return fulfillmentIssue('delivery',date,settings);
}
export function deliveryZone(zones,locality,method){
  return method==='delivery'?zones.find(z=>z.active&&z.localities?.includes(locality)):undefined;
}
export function sameDayBasketEligible(items,products,inventory,method='pickup',now=new Date()){
  const eligible=p=>p?.active&&allowsSameDay(p)&&!(method==='delivery'&&p.pickup_only===true);
  if(items.length)return items.every(line=>eligible(products.find(p=>p.id===line.product_id)));
  // With an empty basket, eligible products are unlimited unless a cap is saved.
  const today=dateInManila(now);
  return products.some(p=>{if(!eligible(p))return false;return boxStock(p,today,inventory)>=Number(p.min_quantity||1)});
}
export function availability(product,date,settings,inventory,now=new Date(),method='pickup'){
  const earliest=earliestLeadDate(product,settings,now);
  if(!product.active)return {available:false,reason:'Currently unavailable',earliest};
  const pieces = boxStock(product,date,inventory);
  if(pieces < Number(product.min_quantity||1))return {available:false,remaining:pieces,reason:date?'Sold out for this date':'An included flavor is unavailable',earliest};
  if(method==='delivery'&&product.pickup_only===true)return {available:false,reason:'Pickup only. Choose pickup to order this product.',earliest};
  if(!date)return {available:true,reason:allowsSameDay(product)?sameDayOpen(settings,now)?'Same-day orders available before the order cutoff':'Same-day cutoff passed; available from tomorrow':`${product.lead_days} full production day${product.lead_days===1?'':'s'} notice`,earliest};
  const dateIssue=customerDateIssue(date,settings,method,now,allowsSameDay(product));
  if(dateIssue)return {available:false,reason:dateIssue,earliest};
  if(!earliest||date<earliest)return {available:false,reason:earliest?`Needs more preparation time. Earliest ${earliest}.`:'No production dates configured.',earliest};
  const remaining=Math.min(pieces,dailyBoxRemaining(settings,date));
  if(remaining<Number(product.min_quantity||1))return {available:false,remaining,reason:'This date cannot fit the minimum order. Choose another date.',earliest};
  if(!Number.isFinite(remaining))return {available:true,unlimited:true,remaining,reason:'Available on this date',earliest};
  if(remaining<pieces)return {available:true,remaining,reason:'Available on this date',earliest};
  return {available:remaining>=Number(product.min_quantity||1),remaining,reason:remaining>0?`${remaining} available on this date`:'Sold out for this date',earliest};
}
export function selectionPrice(product,selections,{allowIncomplete=false}={}){
  if(product.kind==='set'&&Object.hasOwn(selections||{},'flavors'))throw new Error('Fixed-set flavors cannot be changed.');
  const groups=product.option_groups||[];
  if(Object.keys(selections||{}).some(id=>!groups.some(group=>group.id===id)))throw new Error('A selected option is unavailable. Please update your selection.');
  let price=Number(product.price_cents);
  for(const group of product.option_groups||[]){
    const selected=selections?.[group.id]||{};
    const count=Object.values(selected).reduce((a,b)=>a+Number(b),0);
    if(count>group.required_count||(!allowIncomplete&&count!==group.required_count))throw new Error(`Choose exactly ${group.required_count} for ${group.label}.`);
    for(const [id,count] of Object.entries(selected)){
      if(!Number.isInteger(Number(count))||Number(count)<0)throw new Error('Please use whole quantities.');
      const choice=group.choices.find(c=>c.id===id&&c.active!==false);
      if(!choice&&Number(count)>0)throw new Error('A selected option is unavailable. Please update your selection.');
      if(choice)price+=choice.surcharge_cents*Number(count);
    }
  }
  return price;
}
export function selectionLabels(product,selections={}){
  const recipe=product.kind==='set'?(product.flavor_contents||[]).map(f=>`${f.quantity} × ${f.name}`):[];
  const choices=(product.option_groups||[]).flatMap(group=>group.choices.filter(c=>Number(selections?.[group.id]?.[c.id])>0).map(c=>{
    const count=selections[group.id][c.id];
    if(group.id!=='flavors'&&group.required_count===1)return group.label+' — '+c.label+(c.surcharge_cents?' (+₱'+(c.surcharge_cents/100).toFixed(2)+' per box)':'');
    return `${count} × ${c.label}${c.surcharge_cents ? ` (+PHP ${(c.surcharge_cents/100).toFixed(2)} each; PHP ${(c.surcharge_cents*count/100).toFixed(2)} per unit)` : ''}`;
  }));
  return [...recipe,...choices];
}

export function flavorStock(flavor,date,inventory){
  if(!flavor||flavor.active===false||flavor.in_rotation===false||flavor.collection_hidden===true)return 0;
  if(date&&Array.isArray(flavor.available_months)&&!flavor.available_months.includes(date.slice(0,7)+'-01'))return 0;
  const row=inventory.find(r=>r.product_id===(flavor.product_id||flavor.id)&&r.date===date);
  if(row?.available===false||(!row&&date))return 0;
  return row?.capacity==null?Infinity:Math.max(0,Number(row.remaining??(row.capacity-Number(row.reserved||0))));
}
export function boxStock(product,date,inventory){
  if(product.kind==='set'){
    const recipe=product.flavor_contents||[];
    if(recipe.reduce((sum,f)=>sum+f.quantity,0)!==3)return 0;
    return Math.min(...recipe.map(f=>Math.floor(flavorStock(f,date,inventory)/f.quantity)));
  }
  const choices=product.option_groups?.find(g=>g.id==='flavors')?.choices||[];
  return Math.floor(choices.reduce((sum,f)=>sum+flavorStock(f,date,inventory),0)/3);
}
export function basketStockIssues(items,products,inventory,date,settings={}){
  const boxIssue=basketBoxIssue(items,date,settings);
  if(boxIssue)return [boxIssue];
  const demand=new Map(),flavors=new Map();
  for(const line of items){
    const p=products.find(p=>p.id===line.product_id);if(!p)continue;
    const recipe=p.kind==='set'?p.flavor_contents||[]:Object.entries(line.selections?.flavors||{}).map(([id,quantity])=>({...(p.option_groups?.[0]?.choices.find(f=>f.id===id)||{id,active:false}),quantity}));
    for(const f of recipe){const id=f.product_id||f.id;demand.set(id,(demand.get(id)||0)+f.quantity*line.quantity);flavors.set(id,f);}
  }
  return [...demand].flatMap(([id,quantity])=>{
    const f=flavors.get(id),remaining=flavorStock(f,date,inventory);
    return quantity>remaining?[`${f.name||f.label||'A flavor'}: only ${remaining} pieces available${date?' for this date':''}. Adjust your basket or choose another date.`]:[];
  });
}
export function firstAvailableDate(items,products,settings,inventory,now=new Date(),method='pickup'){
  if(settings.paused)return '';
  const {today,maxDate}=customerBookingWindow(now,true);
  for(let date=today;date<=maxDate;date=addDays(date,1)){
    if(items.length){
      const valid=items.every(line=>{
        const p=products.find(p=>p.id===line.product_id);if(!p)return false;
        try{selectionPrice(p,line.selections||{});}catch{return false;}
        return availability(p,date,settings,inventory,now,method).available;
      });
      if(valid&&!basketStockIssues(items,products,inventory,date,settings).length)return date;
    }else if(products.some(p=>availability(p,date,settings,inventory,now,method).available))return date;
  }
  return '';
}

export function prepareCatalog(catalog){
  const flavors=catalog.flavors||[];
  return {...catalog,products:catalog.products.map(p=>p.kind==='set'?{...p,flavor_contents:(p.flavor_contents||[]).map(f=>({...f,...(flavors.find(x=>x.id===f.product_id)||{active:false})}))}:p.kind==='custom_box'?{...p,option_groups:[{id:'flavors',label:'Flavors per box',required_count:3,choices:flavors.map(f=>({...f,label:f.name,surcharge_cents:f.price_cents,active:f.active&&f.in_rotation&&!f.collection_hidden}))},...boxQuestions(p)]}:p)};
}
