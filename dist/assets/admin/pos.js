import {api,escapeHtml as esc,money,toast} from './client.js';
import { printOrderSlips } from './order-slips.js?v=flavor-details-1';
import { orderItemDetails, renderOrderFlavors } from './order-item-details.js';
import { posItemVariations } from './pos-variations.js';
import {boxQuestions,boxQuestionFields} from '../shop/box-questions.js';
import {deliveryFeeSummary} from '../delivery-fee.js';
import {accountingDatePicker,bindAccountingDates,bindCalendarDismissal} from './accounting-date-picker.js?v=pos-workspace-1';
import {privateOrderLinkField,bindPrivateOrderLink} from './private-order-link.js';

export function mountPOS(host, {role, canReviewPayments=true, openKitchenOrder, onOrderSaved}) {
const scope = host.attachShadow({mode:'open'});
const manifest=document.createElement('link');
manifest.rel='manifest';manifest.href='pos.webmanifest';document.head.append(manifest);
if('serviceWorker' in navigator)navigator.serviceWorker.register('pos-sw.js',{scope:'./'}).catch(()=>{});
scope.innerHTML = `<link rel="stylesheet" href="assets/admin/pos.css?v=box-quantity-1">
  <link rel="stylesheet" href="assets/box-questions.css">
  <link rel="stylesheet" href="assets/admin/order-item-details.css">
  <link rel="stylesheet" href="assets/admin/private-order-link.css">
  <link rel="stylesheet" href="assets/admin/pos-calendar.css?v=simple-event-products-1">
  <div class="pos-calendar-ui"><div class="pos-heading"><h1>Point of sale</h1><button id="refresh" type="button">Refresh</button></div>
  <section id="pos" aria-label="Point of sale"><p role="status">Opening POS…</p></section>
  <p id="status" role="status"></p><dialog id="dialog" aria-labelledby="pos-dialog-title"><div class="dialog-head"><h2 id="pos-dialog-title"></h2><button type="button" id="close-dialog" aria-label="Close dialog">×</button></div><div id="pos-dialog-body"></div></dialog></div>`;
const $=selector=>scope.querySelector(selector),root=$('#pos'),dialog=$('#dialog');
const lifecycle = new AbortController();
const listen = (target, name, handler) => target.addEventListener(name,handler,{signal:lifecycle.signal});
const folds=new Set(['customer']);
function resetFolds(){folds.clear();if(mode==='direct')folds.add('customer');}
let receipt=null, dirty=false;
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
bindAccountingDates(root);bindAccountingDates(dialog);bindCalendarDismissal(scope,lifecycle.signal);
const uid=()=>crypto.randomUUID(),amount=n=>(Number(n||0)/100).toFixed(2);
const cents=v=>{if(!/^\d+(\.\d{1,2})?$/.test(String(v)))throw Error('Enter a positive amount with at most two decimal places.');const n=Math.round(Number(v)*100);if(!Number.isSafeInteger(n)||n>1000000000)throw Error('Amount is too large.');return n;};
const input=(name,label,value='',type='text',attrs='')=>type==='date'?accountingDatePicker(name,label,value,today(),{attrs}):`<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value??'')}" ${attrs}></label>`;
const opt=(v,label,selected)=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(label)}</option>`;
const select=(name,label,items,value)=>`<label>${esc(label)}<select name="${name}" aria-label="${esc(label)}">${items.map(([v,l])=>opt(v,l,value)).join('')}</select></label>`;
const button=(action,label,extra='')=>`<button type="button" data-action="${action}" ${extra}>${label}</button>`;
const status=m=>{$('#status').textContent=m;clearTimeout(status.timer);status.timer=setTimeout(()=>{$('#status').textContent='';},7000);};
let mode='direct',view='sale',catalog={products:[],pos_products:[],flavors:[],payment_options:[]},events=[],event=null,eventId='',orders=[],editing=null,busy=false,pending=null,report=null,reportDate=today(),search='';
const newDraft=()=>({items:[],fulfillment_date:today(),method:'pickup',buyer:{name:'',phone:'',email:''},recipient:{name:'',phone:''},address:{line1:'',line2:'',locality:'',postal_code:''},instructions:'',gift:false,discount:{kind:'none',value:0},override_dates:false,override_reason:'',delivery_cents:0,delivery_fee_recipient:'elio',delivery_fee_pending:false,paid:mode==='in_person',pos_handed_over:mode==='in_person',payment:{method:'cash',cash_received_cents:null,reference:''},send_email:false});
let draft=newDraft(),showDeletedEvents=false,mobileCheckout=false;
const immediateSale=()=>mode==='in_person'&&!editing;
const notesField=()=>`<label class="subheading">Instructions · optional<textarea name="instructions" maxlength="2000">${esc(draft.instructions)}</textarea></label>`;
const saleFlavor=id=>mode==='in_person'?event?.stock.find(f=>f.id===id):catalog.flavors.find(f=>f.id===id);
const flavorPrice=f=>Number(f?.surcharge_cents??f?.price_cents??0);
function eventStockUsed(items,id){return items.reduce((sum,i)=>{const recipe=i.event_recipe||((['custom_box','variant_item'].includes(product(i.product_id)?.kind))?Object.entries(i.selections?.flavors||{}).map(([stock_id,quantity])=>({stock_id,quantity})):product(i.product_id)?.recipe||[]);return sum+(recipe.find(r=>r.stock_id===id)?.quantity||0)*i.quantity;},0);}

function availableEventStock(id){const stock=event?.stock.find(s=>s.id===id);return stock?Math.max(0,stock.remaining+eventStockUsed(editing?.items||[],id)-eventStockUsed(draft.items,id)):0;}
function eventAvailable(p){if(!p||p.active===false||p.deleted_at)return 0;if(['custom_box','variant_item'].includes(p.kind))return Math.floor(p.choice_stock_ids.reduce((n,id)=>n+availableEventStock(id),0)/(p.kind==='custom_box'?3:1));return p.recipe?.length?Math.min(...p.recipe.map(r=>Math.floor(availableEventStock(r.stock_id)/r.quantity))):0;}
function canIncrease(i){if(!immediateSale())return true;const p=product(i.product_id);if(!p||!p.active)return false;const recipe=['custom_box','variant_item'].includes(p.kind)?Object.entries(i.selections?.flavors||{}).map(([stock_id,quantity])=>({stock_id,quantity})):p.recipe;return recipe?.length>0&&recipe.every(r=>availableEventStock(r.stock_id)>=r.quantity);}
function cartQuantity(item,index){
 const name=esc(product(item.product_id)?.name||item.name||'Saved item');
 const count=immediateSale()
  ? `<output aria-label="${name} quantity">${item.quantity}</output>`
  : `<input type="number" data-qty="${index}" aria-label="Quantity for ${name}" value="${item.quantity}" min="1" max="10000" step="1" required>`;
 return `<div class="cart-quantity" role="group" aria-label="Quantity for ${name}"><button type="button" data-quantity-minus="${index}" aria-label="Decrease ${name}" ${item.quantity<=1?'disabled':''}>−</button>${count}<button type="button" data-quantity-plus="${index}" aria-label="Increase ${name}" ${item.quantity>=10000||!canIncrease(item)?'disabled':''}>+</button></div>`;
}
function currentProducts(){return mode==='in_person'?(event?.items||[]):[...catalog.products,...(catalog.pos_products||[])];}
function product(id){return currentProducts().find(p=>p.id===id);}
function selectedBoxAnswers(p,selections,snapshot) {
 if(Array.isArray(snapshot))return snapshot.filter(c=>c?.group_id&&c.group_id!=='flavors').map(c=>({...c,question:c.group}));
 return boxQuestions(p).flatMap(q=>q.choices.filter(c=>Number(selections?.[q.id]?.[c.id])===1).map(c=>({question:q.label,...c})));
}
function readBoxAnswers(p,form) {
 return Object.fromEntries(boxQuestions(p).map(q=>{
  const id=form.get('box-question-'+q.id);
  if(!q.choices.some(c=>c.id===id&&c.active!==false))throw Error('Choose one answer for '+q.label+'.');
  return [q.id,{[id]:1}];
 }));
}
function linePrice(i){if(draft.gift)return 0;if(i.source==='custom')return i.unit_price_cents; if(editing){const old=editing.items.find(x=>x.product_id===i.product_id&&JSON.stringify(x.selections||{})===JSON.stringify(i.selections||{}));if(old)return old.unit_price_cents;}const p=product(i.product_id);if(!p)return i.unit_price_cents||0;return Number(p.price_cents||0)+selectedBoxAnswers(p,i.selections).reduce((sum,c)=>sum+Number(c.surcharge_cents||0),0)+(['custom_box','variant_item'].includes(p.kind)?Object.entries(i.selections?.flavors||{}).reduce((n,[id,q])=>n+flavorPrice(saleFlavor(id))*q,0):0);}
const draftFee=()=>draft.gift||draft.method!=='delivery'?0:editing?draft.delivery_cents:draft.delivery_fee_pending||draft.delivery_fee_recipient==='courier'?0:draft.delivery_cents;
const draftCharge=()=>draft.gift?{state:'included',recipient:'elio',fee_cents:0}:editing?draft.delivery_charge:mode==='direct'?{state:draft.delivery_fee_pending?'pending':draft.delivery_fee_recipient==='courier'?'courier':'included',recipient:draft.delivery_fee_recipient,fee_cents:draft.delivery_fee_pending?null:draft.delivery_cents}:null;
const subtotal=()=>draft.items.reduce((sum,item)=>sum+linePrice(item)*item.quantity,0);
const discountAmount=()=>draft.gift?0:draft.discount?.kind==='percent'?Math.round(subtotal()*draft.discount.value/100):draft.discount?.kind==='fixed'?draft.discount.value:0;
const estimated=()=>subtotal()-discountAmount()+draftFee();
function directDiscountFields(){
 const eligible = !editing || Number(editing.paid_amount_cents || 0) === 0 &&
  editing.delivery_charge?.state !== 'paid' && editing.delivery_charge?.proof_status !== 'under_review';
 const gift = eligible || draft.gift ? `<label class="check"><input type="checkbox" name="gift" ${draft.gift?'checked':''} ${editing?.gift?'disabled':''}>Gift · waive all charges</label>` : '';
 if (draft.gift) return gift;
 const d=draft.discount||{kind:'none',value:0};
 return gift+'<div class="fields">'+select('discount_kind','Discount',[['none','No discount'],['percent','Percentage'],['fixed','Amount · PHP']],d.kind)
  +(d.kind==='none'?'':input('discount_value',d.kind==='percent'?'Percentage':'Amount · PHP',d.kind==='fixed'?amount(d.value):d.value,'number',d.kind==='percent'?'min="0" max="100" step="1" required':'min="0" step="0.01" required'))+'</div>';
}
function deliveryFields(){if(mode!=='direct')return input('delivery_fee','Delivery fee · PHP',amount(draft.delivery_cents),'number','min="0" step="0.01" required');
 if(draft.gift)return '<p class="muted">Delivery charge waived.</p>';
 if(editing)return '<p>'+esc(deliveryFeeSummary(draft,money))+'</p><small>Use Edit delivery fee in the order details to change the amount or recipient.</small>';
 return select('delivery_fee_recipient','Customer pays delivery to',[['elio','Pay Elio'],['courier','Pay courier directly']],draft.delivery_fee_recipient)+select('delivery_fee_pending','Delivery fee',[['false','Exact fee known'],['true','Confirm after booking']],String(draft.delivery_fee_pending))+(draft.delivery_fee_pending?'<p class="muted">The delivery amount will be confirmed later.</p>':input('delivery_fee','Exact delivery fee · PHP',amount(draft.delivery_cents),'number','min="0" step="0.01" required'));
}
function flashError(error){const el=$('#page-error');if(el){el.hidden=false;el.textContent=error.message;el.scrollIntoView({block:'nearest'});}else status(error.message);}
function progressControls(scope,message,{submit,label,after=scope,extra=[]}={}){
 const controls=[...scope.querySelectorAll('input,select,textarea,button'),...extra].map(el=>({el,disabled:el.disabled}));
 const oldBusy=scope.getAttribute('aria-busy'),oldLabel=submit?.textContent;
 controls.forEach(({el})=>{el.disabled=true;});scope.setAttribute('aria-busy','true');
 if(submit)submit.textContent=label||message;
 const notice=document.createElement('p');notice.className='notice pos-progress';notice.setAttribute('role','status');notice.textContent=message;after.after(notice);
 return ()=>{notice.remove();controls.forEach(({el,disabled})=>{el.disabled=disabled;});if(submit)submit.textContent=oldLabel;if(oldBusy===null)scope.removeAttribute('aria-busy');else scope.setAttribute('aria-busy',oldBusy);};
}
const stockFeedback={message:'Saving your new stock count. Please wait.',label:'Saving stock…'};
async function refreshSavedStock(message){
 try{await load();dialog.close();render();status(message);}
 catch(error){dialog.close();status(message);flashError(new Error('Stock was saved, but the latest quantities could not be loaded. Refresh before making another stock change. '+error.message));}
}
function modal(title,html,onSubmit,feedback=null){
 $('#pos-dialog-title').textContent=title;$('#pos-dialog-body').innerHTML=html;dialog.showModal();const form=dialog.querySelector('form');
 if(form)form.onsubmit=async e=>{
  e.preventDefault();if(busy)return;const submit=form.querySelector('[type=submit]'),values=new FormData(form);let finish=()=>{};
  try{busy=true;form.querySelector('.error')?.remove();if(feedback)finish=progressControls(form,feedback.message,{submit,label:feedback.label,extra:[$('#close-dialog')]});else submit.disabled=true;await onSubmit(values);}
  catch(error){let notice=form.querySelector('.error');if(!notice){notice=document.createElement('p');notice.className='notice error';notice.setAttribute('role','alert');form.prepend(notice);}notice.textContent=error.message;}
  finally{finish();busy=false;if(!feedback)submit.disabled=false;}
 };
}
$('#close-dialog').onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
let historyPage=0,historySearch='',historyMore=false,historyLoading=false,historyError='',historyRequest=0;
async function load(){
 const [products,availableEvents]=await Promise.all([api('pos_catalog',{date:draft.fulfillment_date}),mode==='in_person'?api('pos_events',{include_deleted:showDeletedEvents}):events]);
 const selected=mode==='in_person'&&eventId&&availableEvents.some(x=>x.id===eventId)?eventId:'';
 const selectedEvent=selected?await api('pos_event_data',{event_id:selected,date:today()}):null;
 catalog=products;events=availableEvents;eventId=selected;event=selectedEvent;
}
async function loadHistory(){
 const request=++historyRequest,source=mode,id=eventId;
 const current=()=>request===historyRequest&&host.isConnected&&view==='orders'&&mode===source&&eventId===id;
 const paint=()=>{const box=$('#pos-history-results');if(box)box.innerHTML=historyResults();};
 historyLoading=true;historyError='';paint();
 try{
  const page=await api('pos_orders',{page:historyPage,search:historySearch,order_source:source,event_id:id||null});
  if(!current())return;
  if(Array.isArray(page)){
   const found=page.filter(o=>o.order_source===source&&(source!=='in_person'||!id||o.event_id===id)&&[o.reference,o.buyer?.name,o.event_name].some(value=>String(value||'').toLowerCase().includes(historySearch.toLowerCase())));
   orders=found.slice(historyPage*25,(historyPage+1)*25);historyMore=found.length>(historyPage+1)*25;
  }else{orders=page.orders;historyMore=page.has_more;}
 }catch(error){if(current()){orders=[];historyMore=false;historyError=error.message||'Order history could not load.';}}
 finally{if(current()){historyLoading=false;paint();}}
}
function render(){
 root.classList.toggle('cashier-screen',(immediateSale()||mode==='direct')&&view==='sale'&&!pending);
 root.classList.toggle('setup-screen',view==='setup');
 root.classList.toggle('direct-screen',mode==='direct');
 if(!draft.items.length&&mode!=='direct')mobileCheckout=false;root.classList.toggle('checkout-open',mobileCheckout);
 const count=draft.items.reduce((n,item)=>n+item.quantity,0);
 root.innerHTML=`${!pending&&!editing?`<div class="pos-source" aria-label="POS sections">${button('mode-direct','Direct orders',`aria-pressed="${mode==='direct'}"`)}${button('mode-person','In-person sales',`aria-pressed="${mode==='in_person'}"`)}</div>`:''}<p id="page-error" role="alert" class="notice error" hidden></p>${!navigator.onLine?'<p class="notice error">Reconnect to record a sale.</p>':''}

 ${mode==='in_person'?`<div class="section-head event-toolbar"><label>Event<select id="event-select" ${editing||pending?'disabled':''}>${opt('','Choose an event',eventId)}${events.map(e=>opt(e.id,e.name+(e.deleted_at?' · deleted':e.active?'':' · closed'),eventId)).join('')}</select></label>${view!=='sale'?`<label class="check"><input id="show-deleted-events" type="checkbox" ${showDeletedEvents?'checked':''}>Show deleted events</label>`:''}${role==='owner'&&(view==='setup'||!events.length)?button('new-event','+ Create event'):''}</div>`:''}
 <nav class="tabs" aria-label="POS pages" ${editing||pending?'hidden':''}>${[['sale',editing?'Edit order':mode==='direct'?'Sell':'New sale'],['orders','Orders'],...(mode==='in_person'?[['report','Event report']]:[]),...(role==='owner'&&mode==='in_person'?[['setup','Setup']]:[])].map(([id,label])=>button('view-'+id,label,`aria-pressed="${view===id||view==='receipt'&&id==='orders'}" ${pending?'disabled':''}`)).join('')}</nav>
 ${mode==='direct'&&role==='owner'&&view==='orders'?button('direct-methods','Payment methods'):''}
 ${pending?renderReview():view==='receipt'&&receipt?renderReceipt(receipt):view==='orders'?renderOrders():view==='setup'?renderSetup():view==='report'?renderReport():renderSale()}${view==='sale'&&!pending?mobileSaleBar(count):''}`;
 bind();
 const link=root.querySelector('[data-private-order-link]');
 if(link&&receipt)bindPrivateOrderLink(link,receipt.id,api);
}
function mobileSaleBar(count){
  if(mode==='direct'){
    const label=editing?'Review changes':'Review order';
    return `<div class="mobile-sale-bar direct-dock">
      ${button('back-to-items','Products',mobileCheckout?'':'aria-current="page"')}
      ${mobileCheckout?`<button type="submit" form="sale-form" class="primary" aria-label="${label}" ${count?'':'disabled'}>${label}<strong>${money(estimated())}</strong></button>`
        :`<button type="button" data-action="show-cart" class="primary" aria-label="View basket">Basket · ${count}<strong>${money(estimated())}</strong></button>`}
    </div>`;
  }
  if(!immediateSale()||!count)return '';
  return `<div class="mobile-sale-bar"><span>${count} ${count===1?'item':'items'}<strong>${money(estimated())}</strong></span>${button('show-cart','View sale')}</div>`;
}
function renderSale(){
 if(mode==='in_person'&&!event)return '<section class="panel empty">Choose an event to begin. The owner can create an event and enter its stock, items, and prices.</section>';
 if(mode==='in_person'&&event?.deleted_at)return '<section class="panel"><h2>This event was deleted</h2><p>View Event report or Orders for its preserved history.</p></section>';
 const products=currentProducts().filter(p=>(p.active!==false||editing?.items.some(i=>i.product_id===p.id))&&p.name.toLowerCase().includes(search.toLowerCase()));
 const cash=event?.cash_session;
 return `${editing?`<p class="notice"><strong>Editing ${esc(editing.reference)}</strong> ${button('cancel-edit','Cancel edits')}</p>`:''}${mode==='in_person'&&!editing&&(!cash||cash.closed_at)?`<section class="panel"><h2>${cash?'Cash session closed':'Start today’s cash session'}</h2><p>Enter the opening float before the first sale. You can open with ₱0 if there is no cash float.</p>${cash?(role==='owner'?button('reopen-cash','Reopen cash session'):'<p>Ask the owner to reopen this cash session.</p>'):button('open-cash','Open cash session','class="primary"')}</section>`:''}
 <div class="sales-grid"><section class="panel catalog-panel"><div class="section-head"><h2>${mode==='direct'?'Choose products':'Choose items'}</h2>${mode==='direct'?button('custom-item','+ Add custom item'):'<small>Event stock only</small>'}</div><label class="search">Search items<input id="search" type="search" value="${esc(search)}" placeholder="Find a product"></label><div class="catalog">${products.map(p=>`<button type="button" class="product" data-add="${esc(p.id)}" ${p.active===false||mode==='in_person'&&eventAvailable(p)<1||mode==='direct'&&!editing&&p.source==='website'&&p.stock_available===false?'disabled':''}><strong>${esc(p.name)}</strong><span class="price">${money(p.price_cents)}</span><small>${p.kind==='variant_item'?'Choose 1 flavor · '+eventAvailable(p)+' more available':p.kind==='custom_box'?'Choose 3 flavors · surcharges apply'+(mode==='in_person'?' · '+eventAvailable(p)+' more available':p.remaining_boxes!=null?' · '+p.remaining_boxes+' available on this date':''):p.source==='website'?(p.remaining_boxes==null?'Shared website flavor stock':`${p.remaining_boxes} available on this date`):p.remaining===null?'Unlimited stock':`${mode==='in_person'?eventAvailable(p):p.remaining??0} ${mode==='in_person'?'more available':'available'}`}</small>${p.source==='website'&&p.stock_available===false?'<small>Sold out for the selected date</small>':''}</button>`).join('')||'<p class="empty">No items available. Check the event setup or choose another date.</p>'}</div></section>
 <section class="panel checkout-panel" id="checkout-panel"><form id="sale-form">${immediateSale()?button('back-to-items','← Back to items','class="back-to-items"'):''}<h2>${editing?'Order details':mode==='direct'?'Basket':'Your sale'}</h2><div id="cart">${draft.items.map((i,index)=>`<div class="cart-line ${immediateSale()?'cart-line-quick':''}"><div><strong>${esc(product(i.product_id)?.name||i.name||'Saved item')}</strong>${i.description?`<small>${esc(i.description)}</small>`:''}${i.source==='custom'?button('edit-custom-item','Edit name / price',`data-id="${index}"`):''}<div class="cart-price"><strong>${money(linePrice(i))}</strong><span>each</span></div>${i.quantity>1?`<div class="cart-line-total">${money(linePrice(i)*i.quantity)} <span>for ${i.quantity}</span></div>`:''}<small>${i.selections?.flavors?Object.entries(i.selections.flavors).filter(([,q])=>q>0).map(([id,q])=>esc(q+' × '+(saleFlavor(id)?.name||'Saved flavor'))).join(', '):''}</small>${selectedBoxAnswers(product(i.product_id),i.selections,i.selection_labels).map(c=>`<small>${esc(c.question)} — ${esc(c.label)}${c.surcharge_cents&&!draft.gift?' (+'+money(c.surcharge_cents)+')':''}</small>`).join('')}</div>${cartQuantity(i,index)}<button type="button" data-remove="${index}" aria-label="Remove item">×</button></div>`).join('')||'<p class="empty">Add items to your sale.</p>'}</div>
 ${mode==='direct'?'<details data-fold="discount" '+(folds.has('discount')?'open':'')+'><summary>Discount or gift</summary>'+directDiscountFields()+'</details>':''}
 ${!immediateSale()?`<div class="subheading fields">${select('method','Fulfillment',[['pickup','Pickup'],['delivery','Delivery']],draft.method)}${input('fulfillment_date','Fulfillment date',draft.fulfillment_date,'date','required')}</div>`:''}
 ${mode==='direct'&&role==='owner'?`<details data-fold="override" ${folds.has('override')?'open':''}><summary>Owner date override</summary><label class="check"><input name="override_dates" type="checkbox" ${draft.override_dates?'checked':''}>Override lead times and closed dates</label>${input('override_reason','Reason for override · optional',draft.override_reason,'text','maxlength="500"')}</details>`:''}
 <details data-fold="customer" ${folds.has('customer')?'open':''}><summary>Customer details · optional</summary><div class="subheading fields">${input('buyer_name','Customer name',draft.buyer.name,'text','maxlength="160"')}${input('buyer_phone','Contact number',draft.buyer.phone,'tel','maxlength="40"')}</div>${input('buyer_email','Email · optional',draft.buyer.email,'email','maxlength="254"')}<div class="fields">${input('social_platform','Social platform · optional',draft.buyer.social_platform||'','text','maxlength="50" placeholder="Instagram, Facebook…"')}${input('social_username','Username / profile · optional',draft.buyer.social_username||'','text','maxlength="160"')}</div>${immediateSale()?notesField():''}</details>
 ${draft.method==='delivery'?`<div class="subheading"><h3>Delivery details</h3><div class="fields">${input('recipient_name','Recipient name',draft.recipient.name,'text','maxlength="160"')}${input('recipient_phone','Recipient phone',draft.recipient.phone,'tel','maxlength="40"')}</div>${button('copy-buyer','Same as customer','class="copy-recipient" title="Copy the customer name and phone to the recipient"')}${input('line1','Street / building / unit',draft.address.line1,'text','maxlength="500"')}<div class="fields delivery-fields">${input('locality','Delivery area',draft.address.locality,'text','maxlength="160"')}${deliveryFields()}</div></div>`:''}
 ${!immediateSale()?notesField():''}
 ${mode==='in_person'&&draft.paid&&!editing?paymentFields(draft.payment,immediateSale()):''}
 ${mode==='direct'&&!editing?`<label class="check"><input type="checkbox" name="send_email" ${draft.send_email?'checked':''}>${draft.gift?'Email pickup or delivery updates':'Email order details and future order updates to the customer'}</label>`:''}
 <div class="totals">${draft.gift?`<div class="grand"><span>Gift total</span><span>${money(0)}</span></div>`:`<div><span>Products</span><strong>${money(subtotal())}</strong></div>${discountAmount()?`<div><span>Discount</span><span>−${money(discountAmount())}</span></div>`:''}${!immediateSale()?`<div><span>Delivery</span><span>${esc(deliveryFeeSummary({...draft,delivery_charge:draftCharge()},money))}</span></div>`:''}<div class="grand"><span>${immediateSale()?'Total':'Total estimate'}</span><span>${money(estimated())}</span></div>${draft.paid&&draft.payment.method==='cash'&&!editing?`<div><span>Change</span><strong id="cash-change">${money(Math.max(0,draft.payment.cash_received_cents-estimated()))}</strong></div>`:''}`}</div>${immediateSale()?'<small>Full payment received · handed to the customer now.</small>':''}<button class="primary full subheading" type="submit" ${!draft.items.length||mode==='in_person'&&!editing&&(!cash||cash.closed_at)?'disabled':''}>${immediateSale()?'Complete sale':editing?'Review changes':'Review order'}</button></form></section></div>`;
}
const directMethods=()=>catalog.direct_methods??(catalog.payment_options||[]).map(m=>({label:m.label,active:true}));
function editDirectMethods(){
 const row=m=>`<div class="fields" data-direct-method><label>Payment method<input name="label" value="${esc(m.label)}" required maxlength="80"></label><label class="check"><input type="checkbox" name="active" ${m.active?'checked':''}>Enabled</label><button type="button" data-remove-method>Remove</button></div>`;
 const revision=catalog.direct_methods_revision||0;
 modal('Direct Sales payment methods',`<form><p>Cash is always available.</p><div data-method-list>${directMethods().map(row).join('')}</div><div class="row"><button type="button" data-add-method>Add method</button><button type="submit" class="primary">Save payment methods</button></div></form>`,async()=>{
  const methods=[...dialog.querySelectorAll('[data-direct-method]')].map(el=>({label:el.querySelector('[name=label]').value.trim(),active:el.querySelector('[name=active]').checked}));
  const result=await api('pos_save_direct_methods',{methods,revision});
  catalog.direct_methods=result.methods;catalog.direct_methods_revision=result.revision;dialog.close();status('Direct Sales payment methods saved.');
 });
 const list=dialog.querySelector('[data-method-list]');
 dialog.querySelector('[data-add-method]').onclick=()=>{if(list.children.length<49){list.insertAdjacentHTML('beforeend',row({label:'',active:true}));list.lastElementChild.querySelector('input').focus();}};
 list.onclick=event=>event.target.closest('[data-remove-method]')?.closest('[data-direct-method]')?.remove();
}
function paymentFields(p,quick=false){const methods=mode==='in_person'?['GCash','BDO','EastWest']:directMethods().filter(m=>m.active).map(m=>m.label);return `<div class="subheading"><h3>Payment received</h3>${quick?`<input type="hidden" name="payment_method" value="${esc(p.method)}"><div class="payment-methods" role="group" aria-label="Payment method">${[['cash','Cash'],...methods.map(x=>[x,x])].map(([value,label])=>`<button type="button" data-payment-method="${esc(value)}" aria-pressed="${p.method===value}">${esc(label)}</button>`).join('')}</div>`:select('payment_method','Payment method',[['cash','Cash'],...methods.map(x=>[x,x])],p.method)}${p.method==='cash'?input('cash_received','Cash received · PHP',p.cash_received_cents==null?'':amount(p.cash_received_cents),'number','min="0" step="0.01" required')+(quick?`<div class="cash-shortcuts" aria-label="Cash received shortcuts">${button('cash-exact','Exact amount',draft.items.length?'':'disabled')}${[10000,20000,50000,100000].filter(n=>n>estimated()).slice(0,3).map(n=>`<button type="button" data-cash-amount="${n}" ${draft.items.length?'':'disabled'}>${money(n).replace('.00','')}</button>`).join('')}</div>`:''):input('payment_reference','Payment reference · optional',p.reference,'text','maxlength="160"')}<small>Confirm the full payment was received before recording the sale.</small></div>`;}
function readDraft(){const f=$('#sale-form');if(!f)return;
 f.querySelectorAll('[data-fold]').forEach(section=>{if(section.open)folds.add(section.dataset.fold);else folds.delete(section.dataset.fold);});
 const v=new FormData(f),get=n=>String(v.get(n)||'');draft.method=immediateSale()?'pickup':get('method');draft.fulfillment_date=immediateSale()?today():get('fulfillment_date');if(!editing){if(mode==='in_person'){draft.paid=true;draft.pos_handed_over=immediateSale();}draft.send_email=v.has('send_email');}
 if(mode==='direct'){
  draft.gift=Boolean(editing?.gift || v.has('gift'));
  if(v.has('discount_kind')){
   const kind=get('discount_kind')||'none';
   draft.discount={kind,value:kind==='fixed'?cents(get('discount_value')||'0'):kind==='percent'?Number(get('discount_value')||0):0};
  }
  if(role==='owner'){draft.override_dates=v.has('override_dates');draft.override_reason=get('override_reason');}
 }
 draft.buyer={...draft.buyer,name:get('buyer_name'),phone:get('buyer_phone'),email:get('buyer_email'),social_platform:get('social_platform'),social_username:get('social_username')};if(draft.method==='delivery'){draft.recipient={name:get('recipient_name'),phone:get('recipient_phone')};draft.address={...draft.address,line1:get('line1'),locality:get('locality')};if(v.has('delivery_fee'))draft.delivery_cents=cents(get('delivery_fee')||'0');if(v.has('delivery_fee_recipient'))draft.delivery_fee_recipient=get('delivery_fee_recipient');if(v.has('delivery_fee_pending'))draft.delivery_fee_pending=get('delivery_fee_pending')==='true';}else draft.delivery_cents=0;
 draft.instructions=get('instructions');if(v.has('payment_method'))draft.payment={method:get('payment_method'),reference:get('payment_reference'),cash_received_cents:get('cash_received')===''?null:cents(get('cash_received'))};}
function payload(){return {...structuredClone(draft),...(draft.gift?{paid:true,discount:{kind:'none',value:0},delivery_cents:0}:{}),order_source:mode,...(mode==='in_person'?{event_id:eventId}:{}),items:draft.items.map(i=>({product_id:i.product_id,source:i.source,selections:i.selections||{},quantity:i.quantity,...(i.source==='custom'?{name:i.name,description:i.description||'',unit_price_cents:i.unit_price_cents}:{})}))};}
async function review(){readDraft();const sale=payload();if(immediateSale()&&draft.payment.method==='cash'&&draft.payment.cash_received_cents<estimated())throw Error('Cash received is less than the total. Enter the full amount received.');if(editing){const changes=Object.fromEntries(['items','fulfillment_date','method','buyer','recipient','address','instructions','delivery_cents',...(mode==='direct'?['discount','override_dates','override_reason']:[]),...(sale.gift?['gift']:[])].map(k=>[k,sale[k]]));const q=await api('preview_edit_order',{order_id:editing.id,revision:editing.revision,changes});pending={action:'edit_order',payload:{order_id:editing.id,revision:editing.revision,changes,reason:draft.reason,idempotency_key:uid(),expected_quote:Object.fromEntries(['items','subtotal_cents','discount_cents','delivery_cents','total_cents','delivery_zone_name','delivery_zone_description',...(q.gift?['gift']:[])].map(k=>[k,q[k]]))},quote:q};}else{const q=await api('pos_quote',sale);pending={action:'pos_create_order',payload:{...sale,idempotency_key:uid(),expected_quote:q},quote:q};if(immediateSale()&&q.total_cents===estimated()&&q.items.length===draft.items.length&&q.items.every((item,index)=>item.unit_price_cents===linePrice(draft.items[index])&&item.quantity===draft.items[index].quantity)){await saveSale();return;}}render();root.querySelector('.pending-review h2')?.focus();}
function directPaymentReview(){
 const handoff=draft.paid&&draft.method==='pickup'&&draft.fulfillment_date===today();
 return `<form id="direct-payment-review"><fieldset ${pending.attempted?'disabled':''}>${select('paid','Payment status',[['false','Awaiting payment · share a payment link'],['true','Full payment already received']],String(draft.paid))}
  ${draft.paid?paymentFields(draft.payment):''}
  ${handoff?`<label class="check"><input type="checkbox" name="pos_handed_over" ${draft.pos_handed_over?'checked':''}>Already handed to the customer</label>`:''}</fieldset></form>`;
}
function readDirectPayment(form){
 const value=name=>form.elements.namedItem(name)?.value||'';
 draft.paid=value('paid')==='true';
 draft.pos_handed_over=draft.paid&&draft.method==='pickup'&&draft.fulfillment_date===today()&&Boolean(form.elements.pos_handed_over?.checked);
 if(form.elements.payment_method)draft.payment={method:value('payment_method'),reference:value('payment_reference'),cash_received_cents:value('cash_received')?cents(value('cash_received')):null};
}
function reviewPaymentText(total){
 if(pending.quote.gift)return 'Gift · No payment required.';
 if(editing)return '';
 if(!draft.paid)return 'Unpaid · stock reserved until payment or cancellation.';
 if(draft.payment.method!=='cash')return 'Paid via '+draft.payment.method;
 const received=draft.payment.cash_received_cents;
 return received==null||received<total?'Enter the full cash amount received.':'Cash received '+money(received)+' · Change '+money(received-total);
}
function renderReview(){const q=pending.quote;return `<section class="panel pending-review"><h2 tabindex="-1">${pending.attempted?'Confirming your saved request':editing?'Review changes':'Review order'}</h2><p>${mode==='in_person'?esc(event?.name):q.gift?'Gift':'Direct order'} · ${esc(draft.method)} · ${esc(draft.fulfillment_date)}</p><div class="table-wrap"><table><thead><tr><th>Item</th><th>Quantity</th><th class="num">Amount</th></tr></thead><tbody>${q.items.map(i=>`<tr><td class="review-item">${esc(i.name)}${i.description?`<small>${esc(i.description)}</small>`:''}${renderOrderFlavors(orderItemDetails(i,product(i.product_id)).flavors,{esc,money:q.gift?null:money})}</td><td>${i.quantity}</td><td class="num">${money(i.line_total_cents)}</td></tr>`).join('')}</tbody></table></div><div class="totals">${editing?`<div><span>Previous total</span><span>${money(editing.total_cents)}</span></div>`:''}${q.gift?`<div class="grand"><span>${editing?'New total · Gift':'Gift total'}</span><strong>${money(q.total_cents)}</strong></div>`:`<div><span>Products</span><strong>${money(q.subtotal_cents)}</strong></div>${q.discount_cents?`<div><span>Discount</span><span>−${money(q.discount_cents)}</span></div>`:''}<div><span>Delivery</span><span>${esc(deliveryFeeSummary({...q,method:draft.method},money))}</span></div><div class="grand"><span>${editing?'New total':'Total'}</span><strong>${money(q.total_cents)}</strong></div>`}</div>${mode==='direct'&&draft.method==='delivery'&&!draft.address?.line1?.trim()?'<p class="notice">Add the delivery address to the order before arranging a courier.</p>':''}${editing?`<label>Reason for changes · optional<textarea id="amendment-reason" maxlength="1000" ${pending.attempted?'disabled':''}>${esc(draft.reason||'')}</textarea></label>`:mode==='direct'&&!q.gift?directPaymentReview():''}<p data-review-payment aria-live="polite">${esc(reviewPaymentText(q.total_cents))}</p>${pending.attempted?'<p class="muted">If the connection drops, retry this request here.</p>':''}<div class="row">${!pending.attempted?button('back-review','Back'):''}${button('save-sale',pending.attempted?'Retry saving this request':editing?'Save changes':q.gift?'Record gift':'Record sale','class="primary"')}</div></section>`;}
async function saveSale(){if(!pending)return;
 const paymentForm=$('#direct-payment-review');
 if(paymentForm&&!pending.attempted){
  if(!paymentForm.reportValidity())return;
  readDirectPayment(paymentForm);
  if(draft.paid&&draft.payment.method==='cash'&&Number(draft.payment.cash_received_cents)<pending.quote.total_cents)throw Error('Cash received is less than the order total.');
  Object.assign(pending.payload,{paid:draft.paid,pos_handed_over:draft.pos_handed_over,payment:structuredClone(draft.payment)});
 }
if(editing&&!pending.attempted)pending.payload.reason=draft.reason?.trim()||null;
  pending.attempted=true;
  const req=pending;
  render();
  let saved;
  try { saved=await api(req.action,req.payload); }
  catch(error){
    if(error.code==='P0001'||/^22|^23/.test(error.code||'')){pending.attempted=false;render();}
    throw error;
  }
  pending=null;editing=null;draft=newDraft();dirty=false;resetFolds();mobileCheckout=false;
  showSaved(saved);
  await refreshAfterSave();
}
async function refreshAfterSave(){
  onOrderSaved();
  try { await load(); if(host.isConnected&&view==='sale')render(); }
  catch { status('Order saved. Refresh to load the latest stock and orders.'); }
}
function showSaved(order){
  if(order.order_source==='direct'){showReceipt(order);status('Order saved.');return;}
  view='sale';render();
  modal('Order saved',`<p class="notice success"><strong>${esc(order.reference)}</strong> · ${money(order.total_cents)}</p>
    ${order.pos_payment?.method==='cash'?`<p class="saved-change">Change to give: <strong>${money(order.pos_payment.change_cents)}</strong></p>`:''}
    <div class="row">${button('open-order','View order',`data-id="${esc(order.id)}"`)}${button('next-sale','Next sale','class="primary"')}</div>`);
  dialog.querySelector('[data-action="next-sale"]')?.focus();
}
const readable=value=>String(value||'').replaceAll('_',' ');
const editable=o=>!o.refund_label&&o.payment_status!=='under_review'&&!['completed','cancelled','expired'].includes(o.fulfillment_status);
function showReceipt(order){
  if(dialog.open)dialog.close();
  receipt=order;mode=order.order_source;view='receipt';render();
  root.querySelector('.pos-receipt h2')?.focus();
}
function renderReceipt(o){
  const id=`data-id="${esc(o.id)}"`,details=[o.buyer?.name,readable(o.method),o.fulfillment_date].filter(Boolean);
  const packing=(o.items||[]).map(item=>{
    const parts=orderItemDetails(item,catalog.products.find(p=>p.id===item.product_id));
    return `<li><div><strong>${item.quantity} × ${esc(item.name)}</strong>${item.description?`<small>${esc(item.description)}</small>`:''}
      ${renderOrderFlavors(parts.flavors,{esc,money:o.gift?null:money,products:catalog.flavors})}
      ${parts.insulated?`<small>Insulated · ${esc(parts.insulated)}</small>`:''}${parts.extras.map(text=>`<small>${esc(text)}</small>`).join('')}</div>
      <strong>${money(item.line_total_cents)}</strong></li>`;
  }).join('');
  const canSetFee=(canReviewPayments||o.delivery_charge?.proof_status!=='under_review')&&o.order_source==='direct'&&o.method==='delivery'&&!o.gift&&!o.refund_label&&!['cancelled','expired'].includes(o.fulfillment_status);
  return `<section class="panel pos-receipt"><h2 tabindex="-1">${esc(o.reference)}</h2><p>${esc(details.join(' · '))}</p>
    <p class="receipt-status">${esc([o.gift?'Paid · Gift':readable(o.payment_status),readable(o.fulfillment_status),o.refund_label?'Refunded':''].filter(Boolean).join(' · '))}</p>
    <ul class="receipt-items">${packing}</ul>
    <div class="totals">${o.discount_cents?`<div><span>Discount</span><span>−${money(o.discount_cents)}</span></div>`:''}
    ${o.method==='delivery'&&!o.gift?`<div><span>Delivery</span><span>${esc(deliveryFeeSummary(o,money))}</span></div>`:''}
    ${o.pos_payment?.method==='cash'?`<div><span>Cash received</span><span>${money(o.pos_payment.cash_received_cents)}</span></div><div><span>Change</span><span>${money(o.pos_payment.change_cents)}</span></div>`:''}
    <div class="grand"><span>${o.gift?'Gift total':'Total'}</span><strong>${money(o.total_cents)}</strong></div></div>
    ${privateOrderLinkField()}
    <div class="receipt-actions">${editable(o)?button('edit-order','Edit order',id):''}${button('print-slip','Print slip',id)}${button('client-details','Client details',id)}${button('order-history','Order history / status',id)}
    ${o.order_source==='direct'?button('order-photos','Reference photos',id):''}${o.payment_status==='awaiting_payment'&&o.fulfillment_status==='pending_confirmation'&&!o.refund_label?button('pay-order','Record payment',id):''}
    ${canSetFee?button('delivery-fee',o.delivery_charge?.proof_status==='under_review'?'Review delivery receipt':'Edit delivery fee',id):''}
    ${button('view-sale',dirty||draft.items.length?'Return to basket':'New order','class="primary"')}</div></section>`;
}
function renderOrders(){
  return `<section class="panel"><h2>Recent ${mode==='in_person'?'event sales':'direct orders'}</h2><form id="pos-history-search" class="row"><label>Find an order<input type="search" name="term" maxlength="150" value="${esc(historySearch)}" placeholder="Reference or customer name"></label><button type="submit">Search</button></form><div id="pos-history-results" aria-live="polite">${historyResults()}</div></section>`;
}
function historyResults(){
  if(historyLoading)return '<p>Loading orders…</p>';
  if(historyError)return `<p class="notice error">${esc(historyError)}</p>${button('history-retry','Try again')}`;
  const rows=orders;
  return `${rows.length?`<ul class="pos-order-list">${rows.map(o=>`<li><div><strong>${esc(o.reference)}</strong><small>${esc(o.buyer?.name||o.event_name||'')}</small></div>
    <div>${esc(readable(o.method))} · ${esc(o.fulfillment_date)}<small>${esc(readable(o.fulfillment_status))}</small></div>
    <div>${esc(o.gift?'Paid · Gift':readable(o.payment_status))}${o.refund_label?'<small>Refunded</small>':''}</div>
    <strong>${money(o.total_cents)}</strong>${button('open-order','Open',`data-id="${esc(o.id)}" aria-label="Open ${esc(o.reference)}"`)}</li>`).join('')}</ul>`:'<p class="empty">No matching orders.</p>'}${historyPage||historyMore?`<div class="row">${button('history-previous','Previous',historyPage?'':'disabled')}<span>Page ${historyPage+1}</span>${button('history-next','Next',historyMore?'':'disabled')}</div>`:''}`;
}
function renderSetup(){
 if(!event)return '<p class="notice">Choose or create an event first.</p>';
 if(event.deleted_at)return '<section class="panel"><h2>'+esc(event.name)+' · deleted</h2><p>Sales, cash counts and accounting records are preserved. Open Event report or Orders to view the history.</p></section>';
 return `<section class="panel"><div class="section-head"><h2>${esc(event.name)}</h2><div class="row">${button('edit-event','Edit event')}${button('delete-event','Delete event','class="danger-button"')}</div></div><p>${esc(event.starts_on)} – ${esc(event.ends_on)} · ${event.active?'Open':'Closed'}</p><p class="muted">Add products with their event price and stock. For cheesecake boxes, import flavors first, set their stock, then import the boxes.</p></section>
 ${eventStockSection('flavor')}
 <section class="panel"><div class="section-head"><h2>Event products</h2><div class="row">${button('import-event-products','Import boxes from website')}${button('new-event-product','+ Add product','class="primary"')}${button('new-event-item','Build a box recipe')}</div></div><p class="muted">Set a product’s name, price and stock together. Flavors are optional. Boxes use the shared flavor stock above.</p><div class="table-wrap"><table><thead><tr><th>Item / recipe</th><th>Event price</th><th>Available</th><th>Actions</th></tr></thead><tbody>${event.items.map(p=>`<tr><td><strong>${esc(p.name)}</strong><small>${simpleEventStock(p)?'One unit per sale':p.kind==='variant_item'?'Choose 1 flavor · '+p.choice_stock_ids.length+' options':p.kind==='custom_box'?'Choose 3 flavors per sale':p.recipe.map(r=>`${r.quantity} × ${esc(event.stock.find(s=>s.id===r.stock_id)?.name||'Deleted stock')}`).join(', ')}${p.active?'':' · Unavailable'}</small></td><td>${money(p.price_cents)}${['custom_box','variant_item'].includes(p.kind)?'<small>Plus selected flavor surcharges</small>':''}</td><td>${p.remaining}</td><td><div class="row">${button('edit-event-item','Edit',`data-id="${p.id}"`)}${button('delete-event-item','Delete',`data-id="${p.id}" class="danger-button"`)}</div></td></tr>`).join('')||'<tr><td colspan="4">Add a product with its price and stock, or import boxes from the website.</td></tr>'}</tbody></table></div></section>${event.stock.some(s=>s.stock_type==='item'&&!s.variant_item_id&&!event.items.some(p=>simpleEventStock(p)?.id===s.id))?'<details class="panel shared-event-stock"><summary>Shared stock &amp; previous stock</summary>'+eventStockSection('item')+'</details>':''}`;
}
function stockStepper(name,label,value=0,{disabled=false,min=0,max=1000000}={}){
 return `<div class="stock-quantity-label"><span>${esc(label)}</span><span class="stock-stepper"><button type="button" data-stock-step="-1" aria-label="Decrease ${esc(label)}" ${disabled||value<=min?'disabled':''}>−</button><input type="number" name="${esc(name)}" aria-label="${esc(label)}" value="${value}" min="${min}" max="${max}" step="1" inputmode="numeric" required ${disabled?'disabled':''}><button type="button" data-stock-step="1" aria-label="Increase ${esc(label)}" ${disabled||value>=max?'disabled':''}>+</button></span></div>`;
}
function stockBulkToolbar(){return `<div class="stock-bulk-toolbar"><label class="check"><input type="checkbox" data-stock-all>Select all</label><div class="stock-bulk-apply">${stockStepper('bulk_quantity','Set selected to',0)}<button type="button" data-stock-apply>Apply quantity</button></div><p data-stock-summary role="status" class="muted"></p></div>`;}
function bindStockQuantities(form){
 const rows=[...form.querySelectorAll('.stock-editor-row')],all=form.querySelector('[data-stock-all]');
 const update=()=>{
  const available=rows.map(r=>r.querySelector('[data-stock-select]')).filter(el=>el&&!el.disabled),selected=available.filter(el=>el.checked);
  rows.forEach(row=>{const choice=row.querySelector('[data-stock-select]'),field=row.querySelector('.stock-stepper input');if(choice&&field)field.disabled=choice.disabled||!choice.checked;});
  form.querySelectorAll('.stock-stepper').forEach(stepper=>{const field=stepper.querySelector('input'),n=field.valueAsNumber,valid=field.value!==''&&field.validity.valid;stepper.querySelector('[data-stock-step="-1"]').disabled=field.disabled||!valid||n<=Number(field.min);stepper.querySelector('[data-stock-step="1"]').disabled=field.disabled||!valid||n>=Number(field.max);});
  if(all){all.checked=available.length>0&&selected.length===available.length;all.indeterminate=selected.length>0&&selected.length<available.length;all.disabled=!available.length;form.querySelector('[data-stock-summary]').textContent=selected.length+' of '+available.length+' selected';form.querySelector('[data-stock-apply]').disabled=!selected.length;}
 };
 form.addEventListener('input',e=>{if(e.target!==all)update();});form.addEventListener('change',update);
 form.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled||busy)return;
  if(b.hasAttribute('data-stock-step')){const field=b.closest('.stock-stepper').querySelector('input');if(Number(b.dataset.stockStep)>0)field.stepUp();else field.stepDown();field.dispatchEvent(new Event('input',{bubbles:true}));}
  if(b.hasAttribute('data-stock-apply')){const field=form.elements.bulk_quantity;if(!field.reportValidity())return;rows.forEach(row=>{const choice=row.querySelector('[data-stock-select]'),target=row.querySelector('.stock-stepper input');if(choice?.checked&&!choice.disabled&&target)target.value=field.value;});update();}
 });
 if(all)all.addEventListener('change',()=>{rows.forEach(row=>{const choice=row.querySelector('[data-stock-select]');if(choice&&!choice.disabled)choice.checked=all.checked;});update();});
 update();
}
function bulkEventStock(kind){
 const snapshot=structuredClone(event.stock.filter(s=>s.stock_type===kind&&!s.variant_item_id)),unit=kind==='flavor'?'pieces':'units';
 modal('Bulk edit event stock',`<form class="stock-editor"><p>Set the ${unit} available now. Select rows to edit together, or adjust them individually.</p>${stockBulkToolbar()}<div class="import-list">${snapshot.map(s=>`<div class="import-choice stock-editor-row"><label class="check"><input type="checkbox" name="stock" value="${s.id}" data-stock-select checked><span>${esc(s.name)}<small>Currently ${s.remaining} available</small></span></label>${stockStepper('stock_'+s.id,s.name+' '+unit,s.remaining)}</div>`).join('')}</div>${input('reason','Reason','Event stock count','text','required maxlength="1000"')}<p class="muted">Past sales and website stock stay as recorded. If stock changes while this is open, refresh before saving again.</p><button type="submit" class="primary">Save stock changes</button></form>`,async f=>{
  const selected=new Set(f.getAll('stock')),items=snapshot.filter(s=>selected.has(s.id)&&Number(f.get('stock_'+s.id))!==s.remaining).map(s=>({id:s.id,revision:s.revision,expected_available:s.remaining,available:Number(f.get('stock_'+s.id))}));
  if(!items.length)throw Error('Change at least one selected quantity.');
  await api('pos_bulk_event_stock',{event_id:eventId,items,reason:f.get('reason')});await refreshSavedStock('Saved '+items.length+' event stock quantities.');
 },stockFeedback);bindStockQuantities(dialog.querySelector('form'));
}

function importEventCatalog(flavors){
 const list=flavors?catalog.flavors:catalog.products,existing=new Set((flavors?event.stock:event.items).map(x=>x.source_product_id)),prefix=flavors?'Flavor':'Box';
 modal(flavors?'Import event flavors':'Import website boxes',`<form class="stock-editor"><p>${flavors?'Choose flavors and enter the pieces prepared separately for this event. Existing stock quantities will be kept.':'Copy box names, prices and recipes into this event. Missing stock for a fixed box starts at zero. Build-your-own boxes use the flavors you have imported.'}</p>${flavors?stockBulkToolbar():''}<div class="import-list">${list.map(p=>`<div class="import-choice ${flavors?'stock-editor-row':''}"><label class="check"><input type="checkbox" name="product" value="${p.id}" data-import-choice ${flavors?'data-stock-select':''} ${existing.has(p.id)?'disabled':''}><span>${esc(p.name)}<small>${existing.has(p.id)?'Already imported':flavors?'Custom-box surcharge: '+money(p.price_cents):money(p.price_cents)}</small></span></label>${flavors&&!existing.has(p.id)?stockStepper('stock_'+p.id,p.name+' pieces',0,{disabled:true}):''}</div>`).join('')||'<p>No website '+prefix.toLowerCase()+' items available.</p>'}</div><button class="primary subheading" type="submit">Import selected ${flavors?'flavors':'boxes'}</button></form>`,async f=>{
  const ids=f.getAll('product');if(!ids.length)throw Error('Choose at least one '+prefix.toLowerCase()+'.');
  const saved=await api(flavors?'pos_import_event_flavors':'pos_import_event_products',{event_id:eventId,...(flavors?{flavors:ids.map(id=>({product_id:id,available:Number(f.get('stock_'+id))}))}:{product_ids:ids})});
  await load();dialog.close();render();status('Imported '+saved.imported.length+' '+(flavors?'flavor(s).':'box(es). Set event stock and prices before selling.'));
 });
 if(flavors)bindStockQuantities(dialog.querySelector('form'));
}
function deleteEventRecord(kind,id){const value=kind==='event'?event:kind==='stock'?event.stock.find(s=>s.id===id):event.items.find(i=>i.id===id),noun=kind==='event'?'event':kind==='stock'?'stock item':'event item';
 modal('Delete '+noun,`<form><p>Delete <strong>${esc(value.name)}</strong>?</p><p>${kind==='stock'?'Fixed recipes using this stock will become unavailable, and it will be removed from custom-box choices. ':''}Past orders, inventory allocations, cash reports and accounting records are kept.${kind==='event'?' Use Show deleted events to view the reports later.':''}</p><button type="submit" class="primary danger-button">Delete ${noun}</button></form>`,async()=>{
  await api(kind==='event'?'pos_delete_event':kind==='stock'?'pos_delete_event_stock':'pos_delete_event_item',{event_id:eventId,id:kind==='event'?undefined:id,revision:value.revision,reason:'Deleted from event setup'});
  if(kind==='event'){eventId='';event=null;report=null;draft=newDraft();}
  await load();dialog.close();render();status('Deleted '+noun+'. Historical records were kept.');
 });
}
function eventChoiceItemForm(p){modal('Edit event custom box',`<form>${input('name','Item name',p.name,'text','required maxlength="160"')}${input('price','Event base price · PHP',amount(p.price_cents),'number','required min="0" step="0.01"')}<h3>Flavors available in this box</h3>${event.stock.filter(s=>s.stock_type==='flavor').map(s=>`<label class="check"><input name="choice" value="${s.id}" type="checkbox" ${p.choice_stock_ids.includes(s.id)?'checked':''}>${esc(s.name)} · +${money(s.surcharge_cents)}</label>`).join('')}<label class="check"><input name="active" type="checkbox" ${p.active?'checked':''}>Available for sale</label><button type="submit" class="primary">Save item</button></form>`,async f=>{
 await api('pos_save_event_choice_item',{event_id:eventId,id:p.id,revision:p.revision,name:f.get('name'),price_cents:cents(f.get('price')),choice_stock_ids:f.getAll('choice'),active:f.has('active')});await load();dialog.close();render();
 });}

function eventForm(e){modal(e?'Edit event':'Create event',`<form>${input('name','Event name',e?.name||'','text','maxlength="160"')}<div class="fields">${input('starts_on','First day',e?.starts_on||today(),'date','required')}${input('ends_on','Last day',e?.ends_on||today(),'date','required')}</div><label class="check"><input name="active" type="checkbox" ${e?.active!==false?'checked':''}>Event open for sales</label><button class="primary" type="submit">Save event</button></form>`,async f=>{const saved=await api('pos_save_event',{event_id:e?.id||uid(),revision:e?.revision||0,name:f.get('name'),starts_on:f.get('starts_on'),ends_on:f.get('ends_on'),active:f.has('active')});eventId=saved.id;await load();view='setup';dialog.close();render();});}
function eventStockSection(kind){const flavor=kind==='flavor',stocks=event.stock.filter(s=>s.stock_type===kind&&!s.variant_item_id);
 return `<section class="panel" data-stock-section="${kind}"><div class="section-head"><h2>${flavor?'Flavor stock':'Other item stock'}</h2><div class="row">${button('bulk-event-stock','Bulk edit stock',`data-id="${kind}" ${stocks.length?'':'disabled'}`)}${flavor?button('import-event-flavors','Import flavors'):''}${button('new-event-stock',flavor?'+ Add flavor':'+ Add other stock item',`data-id="${kind}"`)}</div></div><p class="muted">${flavor?'Cheesecake pieces used by boxes and flavor choices.':'Separate products such as nori pouches. Link a sellable item to deduct one or more units per sale.'}</p><div class="table-wrap"><table><thead><tr><th>${flavor?'Flavor':'Stock item'}</th><th class="num">Available ${flavor?'pieces':'units'}</th>${flavor?'<th class="num">Custom-box surcharge</th>':''}<th>Actions</th></tr></thead><tbody>${stocks.map(s=>{const item=event.items.find(p=>p.kind==='event_item'&&p.recipe.length===1&&p.recipe[0].stock_id===s.id);return `<tr><td>${esc(s.name)}</td><td class="num">${s.remaining}</td>${flavor?`<td class="num">${money(s.surcharge_cents)}</td>`:''}<td><div class="row">${button('edit-event-stock','Adjust',`data-id="${s.id}"`)}${!flavor?(item?button('edit-event-item','Edit sellable item',`data-id="${item.id}"`):button('sell-stock-item','Create sellable item',`data-id="${s.id}"`)):''}${button('delete-event-stock','Delete',`data-id="${s.id}" class="danger-button"`)}</div></td></tr>`;}).join('')||`<tr><td colspan="${flavor?4:3}">No ${flavor?'flavor':'other item'} stock yet.</td></tr>`}</tbody></table></div></section>`;
}
function eventStockForm(s,initialType='item'){
 let kind=s?.stock_type||initialType;
 const stockId=s?.id||uid();const draw=(values={})=>{modal(s?'Adjust event stock':'Add '+(kind==='flavor'?'flavor':'other item')+' stock',`<form>${select('stock_type','Stock type',[['flavor','Flavor pieces'],['item','Other item units']],kind)}${input('name','Flavor / stock unit name',values.name??s?.name??'','text','required maxlength="160"')}${stockStepper('available','Available pieces / units now',values.available??s?.remaining??0)}${kind==='flavor'?input('surcharge','Custom-box surcharge · PHP',values.surcharge??amount(s?.surcharge_cents),'number','required min="0" step="0.01"'):''}${input('reason','Reason',values.reason??(s?'':'Initial event stock'),'text','required maxlength="1000"')}<p class="muted">${kind==='flavor'?'Flavor pieces can be used in cheesecake boxes.':'Other items have their own stock and are separate from flavor choices.'} Past sales remain recorded.</p><button class="primary" type="submit">Save stock</button></form>`,async f=>{await api('pos_save_event_stock',{event_id:eventId,id:stockId,revision:s?.revision||0,stock_type:kind,name:f.get('name'),...(kind==='flavor'?{surcharge_cents:cents(f.get('surcharge'))}:{}),available:Number(f.get('available')),expected_available:s?.remaining||0,reason:f.get('reason')});await refreshSavedStock('Stock saved · '+f.get('name')+': '+f.get('available')+' '+(kind==='flavor'?'pieces.':'units.'));},stockFeedback);bindStockQuantities(dialog.querySelector('form'));dialog.querySelector('[name=stock_type]').onchange=e=>{const values=Object.fromEntries(new FormData(dialog.querySelector('form')));kind=e.target.value;dialog.close();draw(values);};};draw();
}
function simpleEventStock(p){
 if(!p||p.source_product_id||p.kind!=='event_item'||p.recipe.length!==1||p.recipe[0].quantity!==1)return null;
 const s=event.stock.find(s=>s.id===p.recipe[0].stock_id&&s.stock_type==='item'&&!s.variant_item_id&&!s.source_product_id);
 return s&&!event.items.some(x=>x.id!==p.id&&(x.recipe.some(r=>r.stock_id===s.id)||x.choice_stock_ids?.includes(s.id)))?s:null;
}
function eventProductForm(p,initial={}){
 const s=p?simpleEventStock(p):null,pid=p?.id||uid(),sid=s?.id||uid();
 if(p&&!s)return eventItemForm(p);
 modal(p?'Edit product':'Add product',`<form class="event-product-editor">${input('name','Product name',initial.name??p?.name??'','text','required maxlength="160"')}${input('price','Event price · PHP',initial.price??(p?amount(p.price_cents):''),'number','required min="0" step="0.01"')}${select('product_type','Flavors',[['simple','No flavors'],['flavors','Add flavors / options']],'simple')}${stockStepper('available','Available stock',initial.available??s?.remaining??0)}<p class="muted">Each sale deducts one unit. Stock is separate for this event.</p><label class="check"><input name="active" type="checkbox" ${(initial.active??p?.active??true)?'checked':''}>Available for sale</label><button type="submit" class="primary">Save product</button></form>`,async f=>{
  await api('pos_save_event_simple_item',{event_id:eventId,id:pid,stock_id:sid,revision:p?.revision||0,stock_revision:s?.revision||0,expected_available:s?.remaining||0,available:Number(f.get('available')),name:f.get('name'),price_cents:cents(f.get('price')),active:f.has('active')});
  await load();dialog.close();render();status('Saved product, price and stock.');
 });const form=dialog.querySelector('form');bindStockQuantities(form);
 form.elements.product_type.onchange=()=>{const f=new FormData(form);dialog.close();variantItemForm(p,{name:f.get('name'),price:f.get('price'),active:f.has('active'),available:f.get('available')});};
}
function eventItemForm(p,stockId=''){
 if(simpleEventStock(p))return eventProductForm(p);
 if(p?.kind==='variant_item')return variantItemForm(p);
 if(p?.kind==='custom_box')return eventChoiceItemForm(p);
 const linked=event.stock.find(s=>s.id===stockId),oldStock=p?.recipe.length===1?event.stock.find(s=>s.id===p.recipe[0].stock_id):null;
 let kind=linked||oldStock?.stock_type==='item'?'single':'recipe',draftItem={name:p?.name||linked?.name||'',price:p?amount(p.price_cents):'',active:p?.active!==false,stock_id:linked?.id||oldStock?.id||'',units:p?.recipe[0]?.quantity||1,recipe:Object.fromEntries((p?.recipe||[]).map(r=>[r.stock_id,r.quantity]))};
 const draw=()=>{const units=event.stock.filter(s=>s.stock_type==='item'&&!s.variant_item_id),flavors=event.stock.filter(s=>s.stock_type==='flavor'||p?.recipe.some(r=>r.stock_id===s.id));
 modal(p?'Edit event item':'Add event item',`<form>${input('name','Item name',draftItem.name,'text','required maxlength="160"')}${input('price','Event price · PHP',draftItem.price,'number','required min="0" step="0.01"')}${select('stock_mode','Stock used',[['single','One stocked item'],['recipe','Box / flavor recipe'],...(!p?.source_product_id?[['variants','Flavors / options · choose 1']]:[])],kind)}${kind==='single'?`${select('stock_id','Stock item',[['','Choose item stock'],...units.map(s=>[s.id,s.name+' · '+s.remaining+' available'])],draftItem.stock_id)}${stockStepper('units','Units per sale',draftItem.units,{max:10000})}<p class="muted">One unit per sale: 100 pouches in stock becomes 99 after one pouch is sold.</p>`:`<h3>Flavor pieces used by one item</h3><p class="muted">Set the recipe quantities. Leave unused flavors at zero.</p>${flavors.map(s=>`<div class="recipe-row"><span>${esc(s.name)}</span>${stockStepper('recipe_'+s.id,s.name+' units',draftItem.recipe[s.id]||0,{max:10000})}</div>`).join('')}`}<label class="check"><input name="active" type="checkbox" ${draftItem.active?'checked':''}>Available for sale</label><button class="primary" type="submit">Save item</button></form>`,async f=>{
 const recipe=kind==='single'?[{stock_id:f.get('stock_id'),quantity:Number(f.get('units'))}]:flavors.map(s=>({stock_id:s.id,quantity:Number(f.get('recipe_'+s.id))})).filter(r=>r.quantity>0);
 if(kind==='single'&&(!recipe[0].stock_id||recipe[0].quantity<1))throw Error('Choose the stock item and at least one unit per sale.');
 await api('pos_save_event_item',{event_id:eventId,id:p?.id||uid(),revision:p?.revision||0,name:f.get('name'),price_cents:cents(f.get('price')),active:f.has('active'),recipe});await load();dialog.close();render();});bindStockQuantities(dialog.querySelector('form'));
 dialog.querySelector('[name=stock_mode]').onchange=e=>{const f=new FormData(dialog.querySelector('form'));draftItem={...draftItem,name:f.get('name'),price:f.get('price'),active:f.has('active'),stock_id:f.get('stock_id')||draftItem.stock_id,units:f.get('units')?Number(f.get('units')):draftItem.units,recipe:{...draftItem.recipe,...Object.fromEntries(flavors.filter(s=>f.has('recipe_'+s.id)).map(s=>[s.id,Number(f.get('recipe_'+s.id))]))}};kind=e.target.value;dialog.close();if(kind==='variants')variantItemForm(p,draftItem);else draw();};};draw();
}

function variantItemForm(p,initial={}){
 let detail={name:initial.name??p?.name??'',price:initial.price??(p?amount(p.price_cents):''),active:initial.active??p?.active??true};
 const make=()=>({id:uid(),name:'',remaining:0,surcharge_cents:0,revision:0,enabled:true});
 let rows=p?.kind==='variant_item'?event.stock.filter(s=>s.variant_item_id===p.id).map(s=>({...s,enabled:p.choice_stock_ids.includes(s.id)})):[make()];
 let values=new Map(rows.map(s=>[s.id,{name:s.name,available:s.remaining,surcharge:amount(s.surcharge_cents),enabled:s.enabled}]));
 const read=()=>{const f=new FormData(dialog.querySelector('form'));detail={name:f.get('name'),price:f.get('price'),active:f.has('active')};for(const s of rows)values.set(s.id,{name:f.get('flavor_name_'+s.id),available:f.get('flavor_stock_'+s.id),surcharge:f.get('flavor_surcharge_'+s.id),enabled:f.has('flavor_enabled_'+s.id)});};
 const draw=()=>{modal(p?'Edit product':'Add product',`<form class="variant-editor">${input('name','Product name',detail.name,'text','required maxlength="160"')}${input('price','Base event price · PHP',detail.price,'number','required min="0" step="0.01"')}${!p||simpleEventStock(p)?select('product_type','Flavors',[['simple','No flavors'],['flavors','Add flavors / options']],'flavors'):''}<p>Each sale uses one unit of the selected flavor. Its surcharge is added to the base price.</p>${p&&p.kind!=='variant_item'?'<p class="notice">Enter stock for each flavor below. Previous unflavored stock stays separate, and past sales keep their saved details.</p>':''}<div class="variant-editor-head" aria-hidden="true"><span>Flavor Name</span><span>Stock</span><span>Additional Surcharge</span><span></span></div><div class="variant-editor-list">${rows.map(s=>{const v=values.get(s.id);return `<div class="variant-editor-row" data-variant-row="${s.id}"><div class="variant-name"><label class="check"><input type="checkbox" name="flavor_enabled_${s.id}" aria-label="Offer flavor ${esc(v.name||'new flavor')}" ${v.enabled?'checked':''}></label>${input('flavor_name_'+s.id,'Flavor Name',v.name,'text','required maxlength="160"')}</div>${stockStepper('flavor_stock_'+s.id,'Stock',v.available)}${input('flavor_surcharge_'+s.id,'Additional Surcharge · PHP',v.surcharge,'number','required min="0" step="0.01"')}<button type="button" data-remove-variant="${s.id}" aria-label="Remove ${esc(v.name||'flavor')}">×</button></div>`;}).join('')}</div><button type="button" data-add-variant ${rows.length>=50?'disabled':''}>+ Add flavor</button><p class="muted">Uncheck a flavor to stop offering it. Stock is separate for this product and event.</p><p role="status" data-variant-total></p><label class="check"><input name="active" type="checkbox" ${detail.active?'checked':''}>Available for sale</label><button type="submit" class="primary">Save product</button></form>`,async()=>{
 read();if(!rows.length)throw Error('Add at least one flavor.');
 await api('pos_save_event_variant_item',{event_id:eventId,id:p?.id||uid(),revision:p?.revision||0,name:detail.name,price_cents:cents(detail.price),active:detail.active,variants:rows.map(s=>{const v=values.get(s.id);return {id:s.id,name:v.name,available:Number(v.available),expected_available:s.remaining,revision:s.revision,surcharge_cents:cents(v.surcharge),active:v.enabled};})});await load();dialog.close();render();status('Saved product flavors, stock and surcharges.');
 });const form=dialog.querySelector('form');bindStockQuantities(form);
 if(form.elements.product_type)form.elements.product_type.onchange=()=>{read();dialog.close();eventProductForm(p,{...detail,available:initial.available});};
 const total=()=>{const f=new FormData(form),n=rows.reduce((sum,s)=>sum+(f.has('flavor_enabled_'+s.id)?Math.max(0,Number(f.get('flavor_stock_'+s.id))||0):0),0);form.querySelector('[data-variant-total]').textContent='Total available stock: '+n;};form.addEventListener('input',total);form.addEventListener('change',total);form.addEventListener('click',total);total();
 form.querySelector('[data-add-variant]').onclick=()=>{read();const s=make();rows.push(s);values.set(s.id,{name:'',available:0,surcharge:'0.00',enabled:true});dialog.close();draw();dialog.querySelector('[name="flavor_name_'+s.id+'"]').focus();};
 form.querySelectorAll('[data-remove-variant]').forEach(b=>b.onclick=()=>{read();rows=rows.filter(s=>s.id!==b.dataset.removeVariant);dialog.close();draw();});
 };draw();
}
function chooseItemFlavor(p){
 const choices=event.stock.filter(s=>s.variant_item_id===p.id&&p.choice_stock_ids.includes(s.id));
 modal('Choose flavor',`<div class="variant-picker"><p>${esc(p.name)} · choose one</p>${choices.map(s=>{const qty=availableEventStock(s.id);return `<button type="button" class="variant-option" data-item-flavor="${s.id}" ${qty<1?'disabled':''}><span><strong>${esc(s.name)}</strong><small>${qty<1?'Unavailable':qty+' available'}${s.surcharge_cents?' · +'+money(s.surcharge_cents):' · No surcharge'}</small></span><strong>${money(p.price_cents+s.surcharge_cents)}</strong></button>`;}).join('')}</div>`);
 dialog.querySelectorAll('[data-item-flavor]').forEach(b=>b.onclick=()=>{if(busy||availableEventStock(b.dataset.itemFlavor)<1)return;pushItem(p,{flavors:{[b.dataset.itemFlavor]:1}});dialog.close();render();});
}

function customItem(index){const i=Number.isInteger(index)?draft.items[index]:null;modal(i?'Edit custom item':'Add custom item',`<form>${input('name','Custom item name',i?.name||'','text','required maxlength="160"')}<label>Item details · optional<textarea name="description" maxlength="2000">${esc(i?.description||'')}</textarea></label><div class="fields">${input('price','Unit price · PHP',amount(i?.unit_price_cents),'number','required min="0" step="0.01"')}${input('quantity','Quantity',i?.quantity||1,'number','required min="1" max="10000" step="1"')}</div><p class="muted">Custom items have no inventory deduction. Choose a website product from the catalog when it should use website stock.</p><button type="submit" class="primary">Save custom item</button></form>`,async f=>{const item={product_id:i?.product_id||uid(),source:'custom',name:f.get('name').trim(),description:f.get('description').trim(),unit_price_cents:cents(f.get('price')),quantity:Number(f.get('quantity')),selections:{}};if(i)draft.items[index]=item;else draft.items.push(item);dialog.close();render();});}
function productForm(p){modal(p?'Edit POS-only product':'Add POS-only product',`<form>${input('name','Product name',p?.name||'','text','maxlength="160"')}${input('price','Price · PHP',amount(p?.price_cents),'number','required min="0" step="0.01"')}${select('stock_mode','Inventory',[['daily','Separate quantity per date'],['running','Running stock across dates'],['unlimited','Unlimited']],p?.stock_mode||'running')}<label class="check"><input name="active" type="checkbox" ${p?.active!==false?'checked':''}>Available for direct orders</label><button class="primary" type="submit">Save product</button></form>`,async f=>{await api('pos_save_product',{id:p?.id||uid(),revision:p?.revision||0,name:f.get('name'),description:p?.description||'',price_cents:cents(f.get('price')),stock_mode:f.get('stock_mode'),photo:p?.photo||'',active:f.has('active')});await load();dialog.close();render();});}
function stockProduct(p){modal('Adjust POS product stock',`<form><p>${esc(p.name)} · ${p.stock_mode==='running'?'All dates':esc(draft.fulfillment_date)}</p>${input('available','Available units now',p.remaining,'number','required min="0" max="1000000" step="1"')}${input('reason','Reason','','text','required maxlength="1000"')}<button class="primary" type="submit">Save stock</button></form>`,async f=>{await api('pos_set_stock',{id:p.id,date:draft.fulfillment_date,available:Number(f.get('available')),expected_available:p.remaining,reason:f.get('reason')});await refreshSavedStock('Stock saved · '+p.name+': '+f.get('available')+' units.');},stockFeedback);}
async function loadReport(){report=eventId?await api('pos_event_report',{event_id:eventId,date:reportDate}):null;}
function renderReport(){if(!event)return '<p class="notice">Choose an event first.</p>';if(!report)return '<p>Loading report…</p>';const total=report.sales.reduce((s,x)=>s+Number(x.total_cents),0),count=report.sales.reduce((s,x)=>s+Number(x.orders),0),c=report.cash;
 return `<div class="section-head">${accountingDatePicker('report_date','Report day',reportDate,today(),{attrs:'id="report-date"'})}${button('refresh-report','Refresh report')}</div><div class="metrics"><div class="metric">Sales including delivery<strong>${money(total)}</strong></div><div class="metric">Paid orders<strong>${count}</strong></div><div class="metric">Expected cash in drawer<strong>${c?money(c.expected_cents):'Not opened'}</strong></div></div><section class="panel"><h2>Sales by payment method</h2><p class="muted">Cancelled and refunded orders are excluded. Sales are already included in Accounting.</p><div class="table-wrap"><table><thead><tr><th>Method</th><th>Orders</th><th class="num">Sales</th><th class="num">Delivery included</th></tr></thead><tbody>${report.sales.map(s=>`<tr><td>${esc(s.method)}</td><td>${s.orders}</td><td class="num">${money(s.total_cents)}</td><td class="num">${money(s.delivery_cents)}</td></tr>`).join('')||'<tr><td colspan="4">No sales for this day.</td></tr>'}</tbody></table></div></section><section class="panel"><div class="section-head"><h2>Cash reconciliation</h2><div class="row">${c&&!c.closed_at?button('cash-movement','Record cash in / out')+button('close-cash','Count & close'):c?.closed_at&&role==='owner'?button('reopen-cash','Reopen session'):!c&&reportDate===today()?button('open-cash','Open cash session'):''}</div></div><p class="muted">Expected cash = opening float + cash payments received + cash in − cash out. Cancellations and refund labels do not mean money has left the drawer: record an actual cash refund as cash out. Cash movements do not create extra accounting entries.</p>${c?`<div class="totals"><div><span>Opening float</span><strong>${money(c.opening_cents)}</strong></div><div><span>Expected cash</span><strong>${money(c.expected_cents)}</strong></div>${c.closed_at?`<div><span>Counted cash</span><strong>${money(c.counted_cents)}</strong></div><div class="grand"><span>Over / short at close</span><strong>${money(c.counted_cents-c.expected_at_close)}</strong></div>`:''}</div>`:'<p>No cash session for this date.</p>'}${report.movements.length?`<div class="table-wrap"><table><thead><tr><th>Cash movement</th><th class="num">Amount</th></tr></thead><tbody>${report.movements.map(m=>`<tr><td>${esc(m.reason)}</td><td class="num">${money(m.amount_cents)}</td></tr>`).join('')}</tbody></table></div>`:''}</section><section class="panel"><h2>Remaining event stock</h2><p class="muted">Current stock across the whole event.</p><div class="table-wrap"><table><thead><tr><th>Stock item</th><th class="num">Remaining</th></tr></thead><tbody>${report.stock.map(s=>`<tr><td>${esc(s.name)}</td><td class="num">${s.remaining}</td></tr>`).join('')}</tbody></table></div></section>`;
}
function cashForm(action){const c=view==='report'?report?.cash:event?.cash_session,date=view==='report'?reportDate:today(),movementId=uid();const fields=action==='pos_open_cash'?input('opening','Opening cash float · PHP','0.00','number','required min="0" step="0.01"'):action==='pos_close_cash'?`<p>Expected: <strong>${money(c.expected_cents)}</strong></p>${input('counted','Cash counted · PHP','','number','required min="0" step="0.01"')}`:action==='pos_reopen_cash'?input('reason','Reason for reopening','','text','required maxlength="1000"'):`${select('direction','Cash direction',[['in','Cash in'],['out','Cash out']],'out')}${input('amount','Amount · PHP','','number','required min="0.01" step="0.01"')}${input('reason','Reason (e.g. cash refund, float added)','','text','required maxlength="1000"')}`;
 modal(({pos_open_cash:'Open cash session',pos_close_cash:'Count & close',pos_reopen_cash:'Reopen cash session',pos_cash_movement:'Record cash movement'})[action],`<form>${fields}<button type="submit" class="primary">Save</button></form>`,async f=>{await api(action,{event_id:eventId,date,revision:c?.revision,id:movementId,opening_cents:f.has('opening')?cents(f.get('opening')):undefined,counted_cents:f.has('counted')?cents(f.get('counted')):undefined,expected_cents:c?.expected_cents,amount_cents:f.has('amount')?cents(f.get('amount'))*(f.get('direction')==='out'?-1:1):undefined,reason:f.get('reason')});await load();await loadReport();dialog.close();render();});
}

// Keep the same request on an uncertain network response; known validation failures can be corrected.
function deliveryDialog(title,fields,action,o,values){let request=null;
 modal(title,'<form>'+fields+'<button class="primary subheading" type="submit">Save</button></form>',async f=>{
  request??={order_id:o.id,revision:o.revision,idempotency_key:uid(),...values(f)};
  try{await api(action,request);}catch(e){if(e.code==='P0001'||/^22|^23/.test(e.code||''))request=null;else dialog.querySelectorAll('input,select').forEach(el=>el.disabled=true);throw e;}
  dialog.close();if(receipt?.id===o.id)showReceipt(await api('get_order',{order_id:o.id}));await refreshAfterSave();status('Delivery details saved.');
 });
}
function deliveryFeeForm(o){if(o.delivery_charge?.proof_status==='under_review'){deliveryReceiptReview(o);return;}const c=o.delivery_charge||{state:'included',recipient:'elio',fee_cents:o.delivery_cents},collected=c.state==='paid'||c.state==='included'&&o.payment_status==='paid'&&c.fee_cents>0;
 if(collected){modal('Delivery payment recorded','<p>'+esc(deliveryFeeSummary(o,money))+'</p><p>Correct the recorded delivery payment before changing who receives it. This does not issue a refund automatically.</p>'+(c.state==='paid'&&role==='owner'?button('void-delivery-payment','Correct delivery payment','data-id="'+o.id+'"'):'<p>This fee was included in the original order payment. Use the kitchen’s payment/refund correction process first.</p>'));return;}
 if(o.payment_status==='under_review'){modal('Payment under review','<p>Finish reviewing the initial payment before changing the delivery fee.</p>');return;}
 const fields='<p><strong>'+esc(o.reference)+'</strong></p>'+select('recipient','Customer pays delivery to',[['elio','Pay Elio'],['courier','Pay courier directly']],c.recipient)+input('fee','Exact delivery fee · PHP',c.fee_cents===null?'':amount(c.fee_cents),'number','min="0" step="0.01"')+'<small>Leave the amount blank while the fee is still to be confirmed.</small>'+input('reason','Reason / booking reference','','text','required maxlength="1000"')+(c.state==='quoted'?'<p>The delivery fee has not been received by Elio. Changing the recipient updates the amount due.</p>'+button('delivery-payment','Record delivery payment','data-id="'+o.id+'"'):'');
 deliveryDialog('Edit delivery fee',fields,'pos_set_delivery_fee',o,f=>({recipient:f.get('recipient'),fee_cents:String(f.get('fee')).trim()===''?null:cents(f.get('fee')),reason:f.get('reason')}));
}
function deliveryReceiptReview(o){
 if(!canReviewPayments){toast('Payment review permission is required.');return;}
 const c=o.delivery_charge,id=esc(o.id);
 modal('Review delivery receipt',`<p>${esc(o.reference)} · Separate delivery fee <strong>${money(c.fee_cents)}</strong></p>${c.proof_reference?`<p>Reference: ${esc(c.proof_reference)}</p>`:''}
  <p data-delivery-preview role="status">Opening receipt…</p><div class="row">${button('delivery-payment','Record delivery payment',`data-id="${id}"`)}${button('reject-delivery','Request another receipt',`data-id="${id}"`)}</div>`);
 const target=dialog.querySelector('[data-delivery-preview]');
 api('delivery_receipt_url',{order_id:o.id}).then(({url})=>{
  if(!target.isConnected)return;const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='View private delivery receipt';target.replaceChildren(a);
 }).catch(e=>{if(target.isConnected)target.textContent=e.message;});
}
function deliveryPaymentForm(o){if(!canReviewPayments&&o.delivery_charge?.proof_status==='under_review'){toast('Payment review permission is required.');return;}const methods=[['cash','Cash'],...directMethods().filter(m=>m.active).map(x=>[x.label,x.label])];
 deliveryDialog('Record delivery payment','<p>Confirm Elio received <strong>'+money(o.delivery_charge.fee_cents)+'</strong> for delivery. The product payment stays unchanged.</p>'+select('method','Payment method',methods,'cash')+input('cash_received','Cash received · PHP',amount(o.delivery_charge.fee_cents),'number','min="0" step="0.01"')+input('reference','Payment reference · optional','','text','maxlength="160"')+'<label class="check"><input type="checkbox" required>Full delivery payment received by Elio</label>','pos_record_delivery_payment',o,f=>({method:f.get('method'),reference:f.get('reference'),cash_received_cents:f.get('method')==='cash'?cents(f.get('cash_received')):undefined}));
 const form=dialog.querySelector('form'), cash=form.elements.cash_received;form.elements.method.onchange=()=>{cash.closest('label').hidden=form.elements.method.value!=='cash';cash.disabled=form.elements.method.value!=='cash';};
}
function voidDeliveryPayment(o){deliveryDialog('Correct delivery payment','<p>This reverses the separate delivery receipt in accounting and keeps its history. It does not transfer money.</p><label class="check"><input name="refund_confirmed" type="checkbox" required>The delivery payment was returned to the customer, or was recorded in error</label>'+input('reason','Correction reason','','text','required maxlength="1000"'),'pos_void_delivery_payment',o,f=>({refund_confirmed:f.has('refund_confirmed'),reason:f.get('reason')}));}
function directPieces(items,id){
 return items.reduce((sum,line)=>{
  const recipe=product(line.product_id)?.flavor_contents||line.flavor_contents||[];
  const pieces=line.selections?.flavors?.[id]??recipe.find(f=>f.product_id===id)?.quantity??0;
  return sum+pieces*line.quantity;
 },0);
}
function choiceStock(f){
 if(f.remaining==null)return f;
 const held=editing?.fulfillment_date===draft.fulfillment_date?directPieces(editing.items,f.id):0;
 return {...f,remaining:Math.max(0,f.remaining+held-directPieces(draft.items,f.id))};
}
function boxAddControls(disabled=false){
 const add = `<button class="primary" type="submit" ${disabled?'disabled':''}>Add box</button>`;
 if(mode!=='direct')return add;
 return `<div class="box-add-controls">${stockStepper('box_quantity','Quantity',1,{min:1,max:10000})}${add}</div>`;
}
function chooseBoxFlavors(p){
 let limit=3;
 const choices=mode==='in_person'?event.stock.filter(f=>p.choice_stock_ids.includes(f.id)).map(f=>({...f,price_cents:f.surcharge_cents,remaining:availableEventStock(f.id)})):catalog.flavors.map(choiceStock),selected=new Map(choices.map(f=>[f.id,0]));
 modal('Choose '+limit+' flavor pieces',`<form class="flavor-picker"><p id="flavor-selection-status" class="muted" role="status" aria-live="polite">0 of ${limit} selected</p>${choices.map(f=>`<div class="flavor-choice"><span class="flavor-name">${esc(f.name)}${f.remaining===0?'<small>Unavailable</small>':''}${f.price_cents?`<small>+${money(f.price_cents)} per piece</small>`:''}</span><div class="flavor-stepper" role="group" aria-label="${esc(f.name)} quantity"><button type="button" data-flavor-minus="${esc(f.id)}" aria-label="Remove one ${esc(f.name)}" disabled>−</button><output data-flavor-count="${esc(f.id)}" aria-label="${esc(f.name)} pieces">0</output><button type="button" data-flavor-plus="${esc(f.id)}" aria-label="Add one ${esc(f.name)}">+</button></div></div>`).join('')}${boxQuestionFields(boxQuestions(p),{},{esc,money})}${boxAddControls(true)}</form>`,async form=>{
  const flavors=Object.fromEntries([...selected].filter(([,n])=>n>0));
  if(Object.values(flavors).reduce((a,b)=>a+b,0)!==limit)throw Error('Choose exactly '+limit+' pieces.');
  const quantity=limit/3;
  const group={id:'flavors',label:'flavors',required_count:3,choices};
  const lines=posItemVariations([group],quantity,{flavors}),answers=readBoxAnswers(p,form);
  const before=structuredClone(draft.items);
  try{for(const line of lines)pushItem(p,{...line.selections,...answers},line.quantity);}catch(error){draft.items=before;throw error;}
  dialog.close();render();
 });
 const form=dialog.querySelector('form'),total=()=>[...selected.values()].reduce((a,b)=>a+b,0);
 function update(){const quantity=form.elements.box_quantity;limit=quantity?(quantity.validity.valid?3*Number(quantity.value):0):3;const count=total();
  form.querySelectorAll('[data-flavor-count]').forEach(el=>el.textContent=selected.get(el.dataset.flavorCount));
  form.querySelectorAll('[data-flavor-minus]').forEach(el=>el.disabled=selected.get(el.dataset.flavorMinus)===0);
  form.querySelectorAll('[data-flavor-plus]').forEach(el=>el.disabled=count>=limit||selected.get(el.dataset.flavorPlus)>=(choices.find(f=>f.id===el.dataset.flavorPlus)?.remaining??Infinity));
  form.querySelector('[type=submit]').disabled=!limit||count!==limit||Boolean(form.querySelector(':invalid'));
  form.querySelector('[role=status]').textContent=count+' of '+limit+' selected'+(count===limit?' · Remove a piece to change flavors.':'');
 }
 if(form.elements.box_quantity)bindStockQuantities(form);
 form.addEventListener('change',update);
 form.elements.box_quantity?.addEventListener('input',update);
 form.querySelectorAll('[data-flavor-plus],[data-flavor-minus]').forEach(el=>el.onclick=()=>{
  if(busy)return;const id=el.dataset.flavorPlus||el.dataset.flavorMinus,previous=selected.get(id);
  if(el.hasAttribute('data-flavor-plus')){if(total()<limit&&previous<(choices.find(f=>f.id===id)?.remaining??Infinity))selected.set(id,previous+1);}else if(previous>0)selected.set(id,previous-1);
  update();
 });
 update();
}
function addItem(id){readDraft();const p=product(id);if(!p||immediateSale()&&eventAvailable(p)<1)return;if(p.kind==='variant_item')chooseItemFlavor(p);else if(p.kind==='custom_box')chooseBoxFlavors(p);else if(boxQuestions(p).length){
 modal(p.name,`<form>${boxQuestionFields(boxQuestions(p),{},{esc,money})}${boxAddControls()}</form>`,async form=>{
  pushItem(p,readBoxAnswers(p,form),Number(form.get('box_quantity')??1));dialog.close();render();
 });
 if(mode==='direct')bindStockQuantities(dialog.querySelector('form'));
 }else{pushItem(p,{});render();}}
function pushItem(p,selections,quantity=1){const existing=draft.items.find(i=>i.product_id===p.id&&JSON.stringify(i.selections)===JSON.stringify(selections));if((existing?.quantity||0)+quantity>10000)throw Error('Each line can have up to 10,000 units.');if(existing)existing.quantity+=quantity;else draft.items.push({product_id:p.id,source:p.source||'event',quantity,selections,name:p.name});}
async function editOrder(id){const o=await api('get_order',{order_id:id});if(!editable(o)){showReceipt(o);return;}if(!['direct','in_person'].includes(o.order_source))throw Error('Use the kitchen editor for this order.');mode=o.order_source;eventId=o.event_id||'';editing=o;receipt=o;dirty=false;resetFolds();if(o.discount_cents||o.gift)folds.add('discount');draft={...newDraft(),...structuredClone(o),payment:o.pos_payment||{method:'cash',cash_received_cents:null,reference:''},reason:'',items:structuredClone(o.items)};await load();mobileCheckout=mode==='direct';view='sale';render();}
function payOrder(o){let p={method:'cash',cash_received_cents:null,reference:''},request=null;const draw=()=>{modal('Record full payment',`<form><p><strong>${esc(o.reference)}</strong> · ${money(o.total_cents)} due</p>${paymentFields(p)}<button class="primary" type="submit">Record payment received</button></form>`,async f=>{request??={order_id:o.id,revision:o.revision,idempotency_key:uid(),payment:{method:f.get('payment_method'),cash_received_cents:cents(f.get('cash_received')||'0'),reference:String(f.get('payment_reference')||'')}};let saved;try{saved=await api('pos_pay_order',request);}catch(error){if(error.code==='P0001'||/^22|^23/.test(error.code||''))request=null;else{dialog.querySelectorAll('input,select').forEach(el=>el.disabled=true);}throw error;}dialog.close();showSaved(saved);await refreshAfterSave();});dialog.querySelector('[name=payment_method]').onchange=e=>{p.method=e.target.value;dialog.close();draw();};};draw();}
function confirmDiscard(){return !(dirty||draft.items.length||editing)||confirm('Discard unsaved changes to this order?');}
async function action(name,id){
 if(name.startsWith('mode-')){readDraft();if(mode===(name==='mode-person'?'in_person':'direct'))return;if(!confirmDiscard())return;mode=name==='mode-person'?'in_person':'direct';draft=newDraft();historyPage=0;historySearch='';editing=null;dirty=false;receipt=null;resetFolds();mobileCheckout=false;view='sale';await load();render();return;}
 if(name.startsWith('view-')){readDraft();view=name.slice(5);if(view==='sale')mobileCheckout=false;if(view==='report')await loadReport();render();if(view==='orders')void loadHistory();return;}
 switch(name){
 case 'history-next':if(historyMore){historyPage++;void loadHistory();}break;
 case 'history-previous':if(historyPage){historyPage--;void loadHistory();}break;
 case 'history-retry':void loadHistory();break;
 case 'show-cart':readDraft();mobileCheckout=true;render();window.scrollTo({top:0,behavior:'instant'});break;
 case 'back-to-items':readDraft();mobileCheckout=false;render();window.scrollTo({top:0,behavior:'instant'});break;
 case 'cash-exact':readDraft();draft.payment.cash_received_cents=estimated();render();break;
 case 'direct-methods':editDirectMethods();break;
 case 'reject-delivery':{const o=await api('get_order',{order_id:id});deliveryDialog('Request another delivery receipt',input('reason','Reason for the customer','','text','required maxlength="500"'),'pos_reject_delivery_receipt',o,f=>({reason:f.get('reason')}));break;}
 case 'delivery-fee':deliveryFeeForm(await api('get_order',{order_id:id}));break;case 'delivery-payment':deliveryPaymentForm(await api('get_order',{order_id:id}));break;case 'void-delivery-payment':voidDeliveryPayment(await api('get_order',{order_id:id}));break;
 case 'custom-item':readDraft();customItem();break;case 'edit-custom-item':readDraft();customItem(Number(id));break;
 case 'delete-event':deleteEventRecord('event');break;case 'delete-event-stock':deleteEventRecord('stock',id);break;case 'delete-event-item':deleteEventRecord('item',id);break;case 'import-event-flavors':importEventCatalog(true);break;case 'import-event-products':importEventCatalog(false);break;
 case 'bulk-event-stock':bulkEventStock(id);break;
 case 'new-event':eventForm();break;case 'edit-event':eventForm(event);break;case 'new-event-stock':eventStockForm(null,id);break;case 'edit-event-stock':eventStockForm(event.stock.find(x=>x.id===id));break;
 case 'sell-stock-item':eventItemForm(null,id);break;
 case 'new-event-product':eventProductForm();break;case 'new-variant-item':variantItemForm();break;case 'new-event-item':eventItemForm();break;case 'edit-event-item':eventItemForm(event.items.find(x=>x.id===id));break;
 case 'new-product':productForm();break;case 'edit-product':productForm(catalog.pos_products.find(x=>x.id===id));break;case 'stock-product':stockProduct(catalog.pos_products.find(x=>x.id===id));break;
 case 'delete-product':{const p=catalog.pos_products.find(x=>x.id===id);if(confirm(`Delete ${p.name} from the POS catalog? Existing orders and records will stay intact.`)){await api('pos_delete_product',{id,revision:p.revision});await load();render();}break;}
 case 'open-cash':cashForm('pos_open_cash');break;case 'close-cash':cashForm('pos_close_cash');break;case 'reopen-cash':cashForm('pos_reopen_cash');break;case 'cash-movement':cashForm('pos_cash_movement');break;
 case 'refresh-report':await loadReport();render();break;case 'print-slip':await printOrderSlips(()=>api('get_order',{order_id:id}),{products:[...catalog.products,...catalog.flavors]});break;case 'client-details':await openKitchenOrder(id,'client');break;
  case 'order-photos':await openKitchenOrder(id,'photos');break;
  case 'order-history':await openKitchenOrder(id,'history');break;
  case 'open-order':readDraft();showReceipt(await api('get_order',{order_id:id}));break;
 case 'copy-buyer':readDraft();draft.recipient={name:draft.buyer.name,phone:draft.buyer.phone};render();break;case 'back-review':pending=null;render();break;case 'save-sale':await saveSale();break;
 case 'next-sale':dialog.close();receipt=null;view='sale';mobileCheckout=false;draft=newDraft();dirty=false;resetFolds();render();break;case 'pay-order':payOrder(await api('get_order',{order_id:id}));break;case 'edit-order':if(confirmDiscard())await editOrder(id);break;
 case 'cancel-edit':{if(!confirmDiscard())break;const original=editing;editing=null;dirty=false;resetFolds();draft=newDraft();showReceipt(original);break;}
 }
}
async function run(fn){if(busy)return;try{busy=true;$('#refresh').disabled=true;await fn();}catch(e){flashError(e);}finally{busy=false;$('#refresh').disabled=false;}}
async function switchEvent(selector){
 if(busy){selector.value=eventId;return;}
 if(draft.items.length&&!confirm('Clear the current cart and switch event?')){selector.value=eventId;return;}
 const nextId=selector.value;
 await run(async()=>{
  const previous={catalog,events,event,eventId,orders,draft,report};
  const label=events.find(e=>e.id===nextId)?.name||'event',message=nextId?'Loading '+label+'…':'Clearing event…';
  const finish=progressControls(root,message,{after:$('.event-toolbar')});root.classList.add('pos-event-loading');clearTimeout(status.timer);$('#status').textContent=message;
  try{eventId=nextId;draft=newDraft();await load();if(view==='report')await loadReport();render();if(view==='orders'){historyPage=0;void loadHistory();}status(event?event.name+' is ready.':'Choose an event to begin.');}
  catch(error){({catalog,events,event,eventId,orders,draft,report}=previous);render();throw error;}
  finally{finish();root.classList.remove('pos-event-loading');if($('#status').textContent===message)status('');}
 });
}
function bind(){
 const amendment=$('#amendment-reason');
 if(amendment)amendment.oninput=()=>{draft.reason=amendment.value;};
 const reviewForm=$('#direct-payment-review');
 if(reviewForm){
  reviewForm.onsubmit=event=>{event.preventDefault();run(saveSale);};
  reviewForm.elements.cash_received?.addEventListener('input',()=>{if(reviewForm.elements.cash_received.validity.valid){readDirectPayment(reviewForm);root.querySelector('[data-review-payment]').textContent=reviewPaymentText(pending.quote.total_cents);}});
  for(const name of ['paid','payment_method'])reviewForm.elements[name]?.addEventListener('change',()=>run(()=>{readDirectPayment(reviewForm);render();}));
 }
 root.querySelectorAll('[data-cash-amount]').forEach(b=>b.onclick=()=>run(()=>{readDraft();draft.payment.cash_received_cents=Number(b.dataset.cashAmount);render();}));
 root.querySelectorAll('[data-quantity-plus],[data-quantity-minus]').forEach(b=>b.onclick=()=>run(()=>{readDraft();const i=draft.items[Number(b.dataset.quantityPlus??b.dataset.quantityMinus)];if(b.hasAttribute('data-quantity-plus')){if(i.quantity<10000&&canIncrease(i))i.quantity++;}else if(i.quantity>1)i.quantity--;render();}));
 root.querySelectorAll('[data-payment-method]').forEach(b=>b.onclick=()=>run(()=>{readDraft();draft.payment.method=b.dataset.paymentMethod;render();}));
 root.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>run(()=>addItem(b.dataset.add)));
 root.querySelectorAll('[data-qty]').forEach(i=>i.onchange=()=>run(()=>{readDraft();const n=Number(i.value);if(!Number.isInteger(n)||n<1||n>10000)throw Error('Enter a whole quantity between 1 and 10,000.');draft.items[Number(i.dataset.qty)].quantity=n;render();}));
 root.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>run(()=>{readDraft();draft.items.splice(Number(b.dataset.remove),1);render();}));
 const f=$('#sale-form');if(f){f.onsubmit=e=>{e.preventDefault();run(review);};for(const name of ['method','paid','payment_method','pos_handed_over','delivery_fee_recipient','delivery_fee_pending','gift','discount_kind','discount_value'])f.elements[name]?.addEventListener('change',()=>run(()=>{readDraft();render();}));if(f.elements.fulfillment_date)f.elements.fulfillment_date.onchange=()=>run(async()=>{readDraft();catalog=await api('pos_catalog',{date:draft.fulfillment_date});render();});f.elements.cash_received?.addEventListener('input',e=>{const value=Number(e.target.value);if($('#cash-change'))$('#cash-change').textContent=money(Math.max(0,Math.round(value*100)-estimated()));});}
 $('#search')?.addEventListener('input',e=>{search=e.target.value;const cursor=e.target.selectionStart;readDraft();render();$('#search').focus();$('#search').setSelectionRange(cursor,cursor);});
 $('#show-deleted-events')?.addEventListener('change',e=>run(async()=>{showDeletedEvents=e.target.checked;await load();if(view==='report')await loadReport();render();}));
 $('#event-select')?.addEventListener('change',e=>switchEvent(e.target));
 $('#report-date')?.addEventListener('change',e=>run(async()=>{reportDate=e.target.value;await loadReport();render();}));
}
scope.addEventListener('submit',e=>{if(e.target.id==='pos-history-search'){e.preventDefault();historySearch=e.target.elements.term.value.trim();historyPage=0;void loadHistory();}});
scope.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(b){e.preventDefault();run(()=>action(b.dataset.action,b.dataset.id));}});
root.addEventListener('input',e=>{if(e.target.closest('#sale-form')&&e.target.name)dirty=true;});

$('#refresh').onclick=()=>run(async()=>{if(pending){status('Finish or retry the pending request first.');return;}readDraft();await load();if(view==='report')await loadReport();if(view==='receipt'&&receipt)receipt=await api('get_order',{order_id:receipt.id});render();if(view==='orders')void loadHistory();status('Refreshed.');});
listen(window,'beforeunload',e=>{if(pending||dirty||draft.items.length||editing){e.preventDefault();e.returnValue='';}});
listen(window,'offline',()=>status('Connection lost. Sales require internet.'));
listen(window,'online',()=>status('Connection restored. Refresh to see current stock.'));
const ready=load().then(()=>{if(host.isConnected)render();}).catch(error=>{
  if(!host.isConnected)return;
  root.innerHTML='<p id="page-error" class="notice error" role="alert"></p>';
  flashError(error);
});
return {
  async open(id,intent='receipt'){
    await ready;
    if(busy||pending){status('Finish the current request first.');return;}
    await run(async()=>{
      if(intent==='edit'){if(confirmDiscard())await editOrder(id);return;}
      const order=await api('get_order',{order_id:id});
      if(intent==='delivery'){showReceipt(order);deliveryFeeForm(order);}else showReceipt(order);
    });
  },
  canLeave(){if(busy||pending?.attempted){status('Finish the current request first.');return false;}return confirmDiscard();},
  updateOrder(order){if(receipt?.id===order.id&&view==='receipt')showReceipt(order);},
  destroy(){manifest.remove();lifecycle.abort();clearTimeout(status.timer);if(dialog.open)dialog.close();}
};
}
