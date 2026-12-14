import {acceptsReceipt} from './receipt-refresh.js';
import {orderClock,paymentCountdownMarkup,mountPaymentCountdown} from './payment-countdown.js';
import {temporaryOrderReadFailure} from '../admin/account-return.js';
import {basketLineKey,mergeBasketItems,basketIncreaseLimit,flavorPickerLimit,productDrafts} from './basket-interactions.js';
import {productNavigation} from './product-navigation.js';
import {isCustomTrio,mountTrioBuilder,trioBreakdown} from './trio-builder.js';
import {boxQuestions,boxQuestionFields,validBoxAnswers} from './box-questions.js';
import {mountProductPhotos} from './product-photo-viewer.js?v=icon-only-1';
import {checkoutNavigation} from './checkout-navigation.js';
import {watchSections,watchFirstProductRow} from '../store-motion.js?v=selected-1';
import {mountQuickCart} from './quick-cart.js?v=1';
import {responsiveImage, responsiveImageProps} from '../responsive-images.js?v=card-props-1';
import {checkoutFailure} from './checkout-recovery.js';
import {reviewWindow,reviewPayment} from './checkout-review.js';
import {bindReceiptUpload,receiptProgress} from './receipt-progress.js?v=payment-deadline-1';
import {mountCheckoutNewsletter} from './checkout-newsletter.js';
import {orderEmailMarkup,bindOrderEmail} from './order-email.js?v=order-email-layout-1';
import {deliveryReceiptSection,bindDeliveryReceipt} from './delivery-receipt.js';
import {getNewsletterSettings,subscribeNewsletter} from './newsletter.js';
import {deliveryFeeSummary,separateDeliveryPaid} from '../delivery-fee.js';
import {renderPaymentOptions,bindPaymentOptions} from '../payment-options.js?v=method-picker-1';
import { boxPieces, insideBox, boxDetails, minimumOrderAmount, productDialogHeader, productPreparation, productPurchaseRow } from './box-details.js';
import { pickupProofSection, bindPickupProof } from '../pickup-proof.js';
import {renderOrderTracking} from './order-tracking.js';
import { sortProducts, productCategoryIds } from '../admin/catalog-ordering.js';
import {fulfillmentStatus} from '../admin/refund-status.js';
import {mountCustomerCalendar} from './customer-calendar.js';
import {syncCheckoutFields,socialContactMessage} from '../admin/checkout-fields.js';
import {visibleProductLabel} from '../admin/product-label.js';
import {api,auth,ready,configured,money,escapeHtml as esc,formatDate,toast,upload} from '../admin/client.js';
import {PHOTO_ACCEPT,RECEIPT_HELP,validatePhoto} from '../admin/photo-upload.js';
import {dateInManila,addDays,availability,selectionPrice,selectionLabels,earliestLeadDate,deliveryRestriction,deliveryZone,customerBookingWindow,customerDateIssue,allowsSameDay,sameDayBasketEligible,basketBoxIssue,basketStockIssues,firstAvailableDate,prepareCatalog,flavorStock} from './shop-rules.js';
const $=s=>document.querySelector(s), app=$('#app');
const shopLoadingMarkup=app.innerHTML;
const demo=false;
const storageKey='elio-checkout-v1';
let state={items:[],fulfillment_date:'',method:'pickup',buyer:{},recipient:{},address:{},instructions:'',promo_code:'',idempotency_key:crypto.randomUUID()};
try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved&&Date.now()-saved.saved_at<86400000&&Array.isArray(saved.items))state={...state,...saved}}catch{}
state.method=state.method==='delivery'?'delivery':'pickup';
if(typeof state.fulfillment_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(state.fulfillment_date))state.fulfillment_date='';
let catalog={products:[],categories:[],settings:{},zones:[],inventory:[]},category='all',query='',session=null,quote=null,busy=false,refreshTimer=null,customerCalendar=null;
let removedBasketItem=null,undoTimer=null;
let orderReadId=0,orderRefreshing=false,displayedOrder=null,scheduleReceipt=null;
function clearOrderView(){
  displayedOrder?.stopCountdown?.();
  displayedOrder=null;scheduleReceipt=null;
}
const orderAccessKey=()=>{const p=new URLSearchParams(location.hash.slice(1));return JSON.stringify([p.get('order'),p.get('token'),session?.user?.id||'']);};
let promoRequest=0,promoPending=false,promoQuote=null,promoKey='',promoMessage='',promoTone='';
let draftStorage;try{draftStorage=window.sessionStorage;}catch{}
const productDraftStore=productDrafts(draftStorage);
const productRoutes=productNavigation({dialog:$('#product-dialog'),findProduct:value=>catalog.products.find(p=>p.id===value||p.slug===value)||(value==='your-own'?catalog.products.find(isCustomTrio):null),showProduct:openProduct,onUnavailable:()=>toast('This box is not currently listed in the shop.')});
const bagTrigger=$('[data-open-quick-cart]'),quickCart=mountQuickCart($('#quick-cart-dialog'),{getBasket:()=>$('#cart'),fallbackTrigger:()=>bagTrigger});
let checkoutReturn=null;
function returnCheckoutFocus(){
 const target=checkoutReturn?.getClientRects().length?checkoutReturn:$('#checkout-button');
 checkoutReturn=null;target?.focus({preventScroll:true});
}
const checkoutRoutes=checkoutNavigation({dialog:$('#checkout-dialog'),showDetails:()=>openCheckout(),showReview:()=>renderReview(),canReview:()=>Boolean(quote&&state.items.length),canNavigate:()=>!busy,onClose:returnCheckoutFocus});
const basketHash=()=>['#your-bag','#your-basket'].includes(location.hash);
function showBasket(opener=bagTrigger){
 if(quickCart.open(opener))return true;
 const basket=$('#cart');
 if(!basket||document.querySelector('dialog[open]'))return false;
 basket.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});
 return true;
}
bagTrigger?.addEventListener('click',event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey&&showBasket()){event.preventDefault();event.stopPropagation();}});
const persist=()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({...state,saved_at:Date.now()}))}catch{}};
// Personal codes arrive in a fragment so they are not sent in HTTP referrers.
const selectedVoucher=new URLSearchParams(location.hash.slice(1)).get('voucher');
if(selectedVoucher&&/^[A-Za-z0-9-]{1,50}$/.test(selectedVoucher)){
 state.promo_code=selectedVoucher.toUpperCase();state.voucher_selected=true;persist();history.replaceState(null,'',location.pathname+location.search);
}
const labelsText=labels=>(labels||[]).map(l=>typeof l==='string'?l:l.group_id&&l.group_id!=='flavors'?`${l.group} — ${l.label}${l.surcharge_cents?' (+'+money(l.surcharge_cents)+' per box)':''}`:`${l.quantity} × ${l.label}${l.surcharge_cents ? ` (+${money(l.surcharge_cents)} each; ${money(l.surcharge_cents*l.quantity)} per unit)` : ''}`).join(', ');
const statusLabel=s=>(s||'').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
function productPhotoUrl(value){
 if(typeof value!=='string'||!value.trim())return '';
 try{const url=new URL(value,location.href);return ['https:','http:'].includes(url.protocol)?url.href:''}catch{return ''}
}
const safeImage=value=>esc(productPhotoUrl(value));
const datetime=d=>d?new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(d))+' PHT':'—';
const icon='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5 8h14l-1 12H6L5 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/></svg>';
function lineProduct(line){return catalog.products.find(p=>p.id===line.product_id)}
function orderItem(line){
 const photo=[line.photo_url,lineProduct(line)?.photos?.[0]].filter(value=>typeof value==='string'&&value.trim()).map(safeImage).find(Boolean)||'';
 const flavors=labelsText(line.selection_labels?.length?line.selection_labels:(line.flavor_contents||[]).map(f=>({label:f.name,quantity:f.quantity})));
 return `<div class="cart-line order-product"><div class="order-product-thumbnail" aria-hidden="true"><span>ELIO</span>${photo?`<img ${responsiveImage(line.photo_url||lineProduct(line)?.photos?.[0],'88px')} src="${photo}" alt="" width="88" height="88" loading="lazy" decoding="async">`:''}</div><div class="order-product-details"><h3>${line.quantity} × ${esc(line.name)}</h3><div class="cart-options">${esc(flavors)}</div><small class="muted">${money(line.unit_price_cents)} each</small></div><strong class="order-product-total">${money(line.line_total_cents??line.quantity*line.unit_price_cents)}</strong></div>`;
}
function orderTracking(order){return renderOrderTracking(order,{esc,datetime,requested:new URLSearchParams(location.hash.slice(1)).get('section')==='tracking'});}
function linePrice(line){try{return selectionPrice(lineProduct(line),line.selections||{})}catch{return Number(line.unit_price_cents||0)}}
function subtotal(){return state.items.reduce((sum,line)=>sum+linePrice(line)*line.quantity,0)}
function amountLines(q){const s=q||{subtotal_cents:subtotal(),discount_cents:0,delivery_cents:zoneFee(),total_cents:subtotal()+zoneFee()};return `<div class="totals"><div><span>Products</span><span>${money(s.subtotal_cents)}</span></div>${s.discount_cents?`<div><span>Promo discount</span><span>−${money(s.discount_cents)}</span></div>`:''}<div><span>${state.method==='pickup'?'Pickup':'Delivery'}</span><span>${state.method==='pickup'?'Free':state.address.locality?money(s.delivery_cents):'Choose area'}</span></div><div class="grand-total"><span>Total</span><span>${money(s.total_cents)}</span></div></div>`}
function selectedZone(){return deliveryZone(catalog.zones,state.address.locality,state.method)}
function zoneFee(){return Number(selectedZone()?.fee_cents||0)}
function zoneDescription(description){return typeof description==='string'&&description.trim()?`<div class="help-card delivery-zone-note"><strong>Delivery area information</strong><div class="delivery-zone-text">${esc(description)}</div></div>`:''}
function updateZoneDescription(){const el=$('#delivery-zone-description');if(el)el.innerHTML=zoneDescription(selectedZone()?.description)}
function sameDayEligible(){return sameDayBasketEligible(state.items,catalog.products,catalog.inventory,state.method)}
let deliveryAttempted = false;
function updateFulfillment(){
  const reason=deliveryRestriction(state.items,catalog.products,state.fulfillment_date,catalog.settings),button=$('[data-method="delivery"]'),notice=$('#fulfillment-notice');
  if(button){
    if(reason && (deliveryAttempted || state.method==='delivery'))button.setAttribute('aria-describedby','fulfillment-notice');
    else button.removeAttribute('aria-describedby');
  }
  if(notice){notice.textContent=((deliveryAttempted||state.method==='delivery')&&reason)||customerDateIssue(state.fulfillment_date,catalog.settings,state.method,new Date(),sameDayEligible())||issues()[0]||'';notice.hidden=!notice.textContent}
}
function issues(items=state.items){const dateIssue=customerDateIssue(state.fulfillment_date,catalog.settings,state.method,new Date(),sameDayEligible())||(state.method==='delivery'&&deliveryRestriction(items,catalog.products,state.fulfillment_date,catalog.settings));return [...(dateIssue?[dateIssue]:[]),...basketStockIssues(items,catalog.products,catalog.inventory,state.fulfillment_date,catalog.settings),...items.flatMap(line=>{const p=lineProduct(line);if(!p)return [`${line.name||'An item'} is no longer available. Remove it to continue.`];const a=displayAvailability(p);const totalQty=items.filter(l=>l.product_id===p.id).reduce((s,l)=>s+l.quantity,0);let issues=[];if(!a.available)issues.push(`${p.name}: ${a.reason}`);else if(totalQty<p.min_quantity)issues.push(`${p.name}: add at least ${minimumOrderAmount(p)} across your selected configurations.`);else if(state.fulfillment_date&&totalQty>a.remaining&&!basketBoxIssue(items,state.fulfillment_date,catalog.settings))issues.push(`${p.name}: only ${a.remaining} available on this date.`);try{selectionPrice(p,line.selections)}catch(e){issues.push(`${p.name}: ${e.message}`)}return issues})]}
function displayAvailability(p){
 const result=availability(p,state.fulfillment_date,catalog.settings,catalog.inventory,new Date(),state.method);
 if(result.available&&!state.fulfillment_date&&!firstAvailableDate([], [p], catalog.settings, catalog.inventory,new Date(),state.method))return {...result,available:false,reason:'No available dates yet'};
 return result;
}
function earliestFor(p){if(state.method==='delivery'&&p.pickup_only===true)return 'Pickup only';const lead=earliestLeadDate(p,catalog.settings);if(!lead)return 'No production days configured';if(lead>customerBookingWindow().maxDate)return 'Outside the current booking window';for(let date=lead;date<=customerBookingWindow().maxDate;date=addDays(date,1)){if(availability(p,date,catalog.settings,catalog.inventory,new Date(),state.method).available)return formatDate(date)}return 'No available dates in the current booking window'}
function menuItem(product){
 const status=displayAvailability(product);
 const isCustom=product.kind==='custom_box';
 const flavors=boxPieces(product,catalog.flavors).map(f=>{
   const raw=f.photos?.[0],src=productPhotoUrl(raw);
   return {name:f.name,photo:src?{src,...responsiveImageProps(raw,'34px')}:undefined};
 });
 const pieces=isCustom?product.option_groups?.find(group=>group.id==='flavors')?.required_count
   :product.flavor_contents?.reduce((total,flavor)=>total+Number(flavor.quantity||0),0)||flavors.length;
 const photo=product.photos?.[0],src=productPhotoUrl(photo);
 const days=Number(product.lead_days);
 let prepTime=days>0?`${days} production day${days===1?'':'s'}`:'';
 if(allowsSameDay(product))prepTime=!state.fulfillment_date&&status.available?status.reason:'Same-day eligible';
 return {
   id:product.id,name:product.name,description:product.description,flavors,
   mixLabel:isCustom&&pieces?`Choose any ${pieces}, including repeats`:'',
   price:money(product.price_cents),fromPrice:isCustom,
   quantityLabel:pieces>0?`Box of ${pieces}`:'',
   prepTime,notice:status.available?'':status.reason,label:visibleProductLabel(product.label),
   photo:src?{src,...responsiveImageProps(photo,'(max-width: 540px) calc(100vw - 32px), (max-width: 800px) 45vw, 300px')}:undefined
 };
}
let boxGrid=null,mountBoxGrid;
function unmountBoxGrid(){boxGrid?.unmount();boxGrid=null;}
function placeholder(){return '<div class="empty-state" aria-label="Product photo coming soon"><div class="empty-icon">'+icon+'</div><small>Fresh from our kitchen</small></div>'}
async function renderShop(){
  if(!mountBoxGrid)({mountBoxGrid}=await import('./menu-item-card.js?v=flavor-cards-1'));
  if(new URLSearchParams(location.hash.slice(1)).get('order'))return;
  unmountBoxGrid();
  quickCart.close({restoreFocus:false});
  orderReadId++;orderRefreshing=false;clearOrderView();
  clearTimeout(refreshTimer);customerCalendar?.destroy();customerCalendar=null;
  document.body.classList.remove('viewing-order');
  app.innerHTML=`${catalog.settings.paused?'<div class="notice" role="status">'+esc(catalog.settings.pause_message||'We’re temporarily pausing new orders. Please check back soon.')+'</div>':''}
  <section class="fulfillment-bar" aria-label="Choose fulfillment"><div class="date-field"><span id="fulfillment-date-label">Choose your date</span><div id="customer-date-picker"></div></div><div class="method-toggle" role="group" aria-label="Pickup or delivery"><button data-method="pickup" class="${state.method==='pickup'?'selected':''}" aria-pressed="${state.method==='pickup'}">Pickup</button><button data-method="delivery" class="${state.method==='delivery'?'selected':''}" aria-pressed="${state.method==='delivery'}">Delivery</button></div></section><div id="fulfillment-notice" class="notice" role="status" hidden></div>
  <div class="shop-layout"><section><div class="section-heading" data-store-section="shop-boxes"><h2>Our Cheesecake Boxes</h2><span class="muted">A box for every craving.</span></div><div id="product-grid" class="product-grid"></div></section><aside id="cart" class="panel cart-panel" aria-label="Your basket"></aside></div><button id="mobile-cart" class="mobile-cart" aria-haspopup="dialog" aria-controls="quick-cart-dialog" aria-expanded="false" hidden></button>`;
  boxGrid=mountBoxGrid($('#product-grid'),productRoutes.open);
  renderProducts();renderCart();watchSections(app);
  customerCalendar=mountCustomerCalendar($('#customer-date-picker'),{value:state.fulfillment_date,settings:catalog.settings,method:state.method,allowSameDay:sameDayEligible(),onSelect:date=>{deliveryAttempted=false;state.fulfillment_date=date;quote=null;persist();renderProducts();renderCart();if(configured)void loadInventory();else trioView?.update();}});
  document.querySelectorAll('[data-method]').forEach(button=>button.onclick=()=>{
    deliveryAttempted=button.dataset.method==='delivery';
    if(deliveryAttempted && deliveryRestriction(state.items,catalog.products,state.fulfillment_date,catalog.settings)){
      updateFulfillment();
      return;
    }
    state.method=button.dataset.method;quote=null;persist();renderShop();
  });
}
function renderProducts(){
 const grid=$('#product-grid');if(!grid||!boxGrid)return;
 const categories=(catalog.categories||[]).filter(c=>c.scope==='boxes'&&catalog.products.some(p=>productCategoryIds(p,catalog.categories).includes(c.id))).sort((a,b)=>a.sort_order-b.sort_order||a.name.localeCompare(b.name));
 if(category!=='all'&&!categories.some(c=>c.id===category))category='all';
 let filters=$('#box-category-filters');if(!filters){filters=document.createElement('div');filters.id='box-category-filters';filters.className='box-category-filters';grid.before(filters);}
 filters.hidden=!categories.length;
 filters.innerHTML=[{id:'all',name:'All boxes'},...categories].map(c=>`<button type="button" data-box-category="${esc(c.id)}" aria-pressed="${category===c.id}">${esc(c.name)}</button>`).join('');
 filters.querySelectorAll('button').forEach(button=>button.onclick=()=>{category=button.dataset.boxCategory;renderProducts();filters.querySelector(`[data-box-category="${CSS.escape(category)}"]`)?.focus({preventScroll:true});});
 const products=sortProducts(catalog.products,category==='all'?'':category).filter(p=>category==='all'||productCategoryIds(p,catalog.categories).includes(category));
 boxGrid.render(products.map(menuItem));
 watchFirstProductRow(grid,'shop','[data-product]');
}

function renderCart(focus){const savedFocus=quickCart.captureFocus();customerCalendar?.update({value:state.fulfillment_date,settings:catalog.settings,method:state.method,allowSameDay:sameDayEligible()});updateFulfillment();const count=state.items.reduce((s,l)=>s+l.quantity,0),errors=issues(),limits=state.items.map((_,i)=>basketIncreaseLimit(state.items,i,catalog.products,catalog.inventory,state.fulfillment_date,catalog.settings));$('#cart').innerHTML=`${removedBasketItem?'<div id="basket-undo" class="notice" role="status">'+esc(removedBasketItem.line.name||'Box')+' removed. <button type="button" id="undo-remove" class="button-quiet">Undo</button><span id="undo-error"></span></div>':''}<div class="cart-head"><h2 class="no-margin">Your basket</h2><span class="cart-count">${count}</span></div><div class="basket-plan"><strong>${state.fulfillment_date?`${formatDate(state.fulfillment_date)} · ${statusLabel(state.method)}`:"Choose your fulfillment date"}</strong><button type="button" id="basket-change-date" class="button-quiet">${state.fulfillment_date?"Change date":"Choose date"}</button></div>${!count?`<div class="empty-state"><div class="empty-icon">${icon}</div><h3>A little room for something sweet</h3><p style="font-size:11px">Pick a treat from the menu<br>and make it yours.</p></div>`:state.items.map((line,i)=>`<div class="cart-line"><div><h3>${esc(lineProduct(line)?.name||line.name||'Unavailable item')}</h3>${lineProduct(line)?.pickup_only===true?'<span class="badge pickup-only-badge">Pickup only</span>':''}<div class="cart-options">${esc(lineProduct(line)?selectionLabels(lineProduct(line),line.selections).join('\n'):'Please remove this item.')}</div><div style="margin-top:9px"><div class="quantity-control"><button data-qty="${i}" data-delta="-1" ${line.quantity<=1?'disabled':''} aria-label="Decrease ${esc(line.name||'item')} quantity">−</button><span>${line.quantity}</span><button data-qty="${i}" data-delta="1" ${limits[i].message?`disabled aria-describedby="basket-quantity-limit-${i}"`:""} aria-label="Increase ${esc(line.name||'item')} quantity">+</button></div><button data-remove="${i}" class="remove-line">Remove</button></div>${limits[i].message?`<div id="basket-quantity-limit-${i}" class="notice" role="status" style="margin-top:10px">${esc(limits[i].message)}</div>`:""}</div><span class="line-price">${money(linePrice(line)*line.quantity)}</span></div>`).join('')}
  ${errors.length?`<div class="notice danger" style="margin-top:16px">${[...new Set(errors)].map(esc).join('<br>')}</div>`:''}${count?amountLines():''}<button id="checkout-button" class="button block" ${!count||!state.fulfillment_date||catalog.settings.paused||errors.length||(!configured&&!demo)?'disabled':''}>${demo?'Preview checkout':'Continue to checkout'} <span aria-hidden="true">→</span></button><p class="cart-footnote">${count&&state.fulfillment_date?`${formatDate(state.fulfillment_date)} · ${statusLabel(state.method)}`:'Select your date before checkout'}<br>Full payment · Confirmed after manual review</p>`;
  document.querySelectorAll('[data-qty]').forEach(b=>b.onclick=()=>{const index=Number(b.dataset.qty),line=state.items[index],delta=Number(b.dataset.delta);if(delta>0&&basketIncreaseLimit(state.items,index,catalog.products,catalog.inventory,state.fulfillment_date,catalog.settings).message)return;const key=basketLineKey(line);line.quantity=Math.max(1,line.quantity+delta);quote=null;persist();renderCart({key,delta});});
  document.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{
    const index=Number(b.dataset.remove);removedBasketItem={line:structuredClone(state.items[index]),index};
    clearTimeout(undoTimer);undoTimer=setTimeout(()=>{removedBasketItem=null;$('#basket-undo')?.remove();},30000);
    state.items.splice(index,1);quote=null;persist();renderCart();$('#undo-remove')?.focus({preventScroll:true});
  });
  if($('#undo-remove'))$('#undo-remove').onclick=()=>{
    if(!removedBasketItem)return;
    try{
      const {line,index}=removedBasketItem,p=lineProduct(line);if(!p)throw new Error('This box is no longer available.');
      const available=displayAvailability(p);if(!available.available)throw new Error(available.reason);
      const restored=state.items.slice();restored.splice(Math.min(index,restored.length),0,{...line,unit_price_cents:selectionPrice(p,line.selections)});
      const merged=mergeBasketItems(restored,999),errors=basketStockIssues(merged,catalog.products,catalog.inventory,state.fulfillment_date,catalog.settings);
      if(errors.length)throw new Error(errors[0]);
      state.items=merged;quote=null;removedBasketItem=null;clearTimeout(undoTimer);persist();renderCart({key:basketLineKey(line),delta:1});toast('Your box and flavor choices are back.');
    }catch(error){$('#undo-error').textContent=' '+error.message;}
  };
  $('#basket-change-date').onclick=()=>{
    quickCart.close({restoreFocus:false});
    customerCalendar?.open();
  };
  $('#checkout-button').onclick=()=>{if(!state.fulfillment_date){$('.customer-calendar-trigger')?.focus();toast('Choose a fulfillment date to continue.');return}openCheckout()};
  const mobile=$('#mobile-cart');mobile.hidden=!count;mobile.innerHTML=`<span>${count} ${count===1?'item':'items'} · View basket</span><span>${money(subtotal())}</span>`;mobile.onclick=()=>showBasket(mobile);
  if(focus){const index=state.items.findIndex(line=>basketLineKey(line)===focus.key),same=$('[data-qty="'+index+'"][data-delta="'+focus.delta+'"]'),fallback=$('[data-qty="'+index+'"]:not(:disabled)')||$('[data-remove="'+index+'"]');(same&&!same.disabled?same:fallback)?.focus({preventScroll:true});}
  else quickCart.restoreFocus(savedFocus);
}
let inventoryRequest=0,productPhotos=null,trioView=null;
async function loadInventory(){
  const date=state.fulfillment_date,request=++inventoryRequest;
  trioView?.update('loading');
  try{
    const next=await api('catalog',{fulfillment_date:date});
    if(request!==inventoryRequest||state.fulfillment_date!==date)return false;
    catalog=prepareCatalog(next);
    customerCalendar?.update({value:date,settings:catalog.settings,method:state.method,allowSameDay:sameDayEligible()});
    renderProducts();renderCart();
    if(trioView&&$('#product-dialog').open&&!catalog.products.some(p=>p.id===trioView.productId&&isCustomTrio(p))){productRoutes.close();toast('This trio is no longer listed.');return false;}
    trioView?.update();return true;
  }catch(error){if(request===inventoryRequest){trioView?.update('failed');toast(error.message,'danger');}return false;}
}
function addConfiguredBox(product,selections,quantity){
  if(!Number.isInteger(quantity)||quantity<1||quantity>999)throw Error('Choose a whole quantity from 1 to 999.');
  const current=catalog.products.find(item=>item.id===product.id);
  if(!current||catalog.settings.paused)throw Error('Ordering is currently unavailable.');
  const availability=displayAvailability(current);
  if(!availability.available)throw Error(availability.reason);
  const price=selectionPrice(current,selections);
  const nextItems=mergeBasketItems([...state.items,{product_id:current.id,name:current.name,quantity,selections,unit_price_cents:price}]);
  if(nextItems.some(line=>line.quantity>999))throw Error('Choose no more than 999 boxes per selection.');
  const problems=basketStockIssues(nextItems,catalog.products,catalog.inventory,state.fulfillment_date,catalog.settings);
  if(problems.length)throw Error(problems[0]);
  state.items=nextItems;quote=null;persist();productDraftStore.clear(current.id);renderCart();
  productRoutes.close();toast('Added to your basket.');
}
function openProduct(id){
  quickCart.close({restoreFocus:false});
  productPhotos?.destroy();trioView?.destroy();trioView=null;
  const p=catalog.products.find(p=>p.id===id),dialog=$('#product-dialog'),a=displayAvailability(p);
  const draft=productDraftStore.read(p,state.fulfillment_date,catalog.inventory),selected=draft?.selected||Object.fromEntries((p.option_groups||[]).map(g=>[g.id,{}]));
  const header=productDialogHeader(demo),preparation=productPreparation(p,earliestFor(p));
  const schedule=()=>state.fulfillment_date?`${formatDate(state.fulfillment_date)} · ${statusLabel(state.method)}`:'';
  if(isCustomTrio(p)){
    trioView=mountTrioBuilder(dialog,{
      read:()=>{const current=catalog.products.find(item=>item.id===id)||p;return {product:current,products:catalog.products,items:state.items,inventory:catalog.inventory,settings:catalog.settings,date:state.fulfillment_date,paused:catalog.settings.paused,availability:displayAvailability(current)};},
      header,preparation,draft,schedule,save:(choices,quantity,slots)=>productDraftStore.save(id,choices,quantity,slots),
      commit:(choices,quantity)=>addConfiguredBox(p,choices,quantity),
      close:productRoutes.close,chooseDate:button=>customerCalendar?.open(button),retry:loadInventory,verify:()=>configured?loadInventory():true
    });
    productPhotos=mountProductPhotos({root:dialog.querySelector('[data-product-gallery]'),parent:dialog,photos:p.photos,name:p.name});
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
    return;
  }
  const questions=boxQuestions(p),otherGroups=(p.option_groups||[]).filter(g=>!questions.some(q=>q.id===g.id));
  dialog.innerHTML=`${header}<div class="modal-content">
    <div class="product-dialog-layout fixed-layout">
      <div class="product-visual">
        ${p.photos?.length?'<div data-product-gallery></div>':placeholder()}
        ${preparation}
      </div>
      <div class="product-options">
        <div class="product-intro">
          <h2 id="product-title">${esc(p.name)}</h2>
          <div class="product-summary"><span class="product-price" id="detail-price">${money(p.price_cents)}</span><span>${esc(schedule())}</span></div>
        </div>
        ${allowsSameDay(p)?'<div class="notice">Same-day orders are available before our order cutoff, subject to stock and pickup or delivery availability. Every product in your basket must be eligible for same-day orders.</div>':''}${p.pickup_only===true?'<div class="notice">This product is available for pickup only. Orders containing it must be collected from the kitchen.</div>':''}<p class="muted product-description">${esc(p.description)}</p>${insideBox(p,catalog.flavors)}${boxQuestionFields(questions,selected,{esc,money,storefront:true})}${otherGroups.map((g,gi)=>`<fieldset class="option-group"><legend>${esc(g.label)} <small class="muted">· Choose ${g.required_count}</small></legend>${g.choices.filter(c=>c.active!==false&&flavorStock(c,state.fulfillment_date,catalog.inventory)>0).map(c=>`<div class="option-choice">${g.required_count===1?`<label><input type="radio" name="group-${gi}" data-group="${esc(g.id)}" data-choice="${esc(c.id)}" value="1"> ${esc(c.label)}</label>`:`<label for="choice-${esc(g.id)}-${esc(c.id)}">${esc(c.label)}</label>`}<span class="option-choice-controls"><small>${c.surcharge_cents?'+'+money(c.surcharge_cents):money(0)}</small>${g.required_count!==1?`<span class="option-stepper"><button type="button" data-option-delta="-1" aria-label="Decrease ${esc(c.label)} quantity" disabled>&minus;</button><input id="choice-${esc(g.id)}-${esc(c.id)}" class="option-count" type="number" inputmode="numeric" min="0" max="${g.required_count}" value="0" step="1" data-group="${esc(g.id)}" data-choice="${esc(c.id)}" aria-label="${esc(c.label)} quantity"><button type="button" data-option-delta="1" aria-label="Increase ${esc(c.label)} quantity">+</button></span>`:''}</span></div>`).join('')}<div class="muted" data-group-count="${esc(g.id)}" aria-live="polite" aria-atomic="true" style="font-size:11px;margin-top:8px">0 of ${g.required_count} selected</div></fieldset>`).join('')}${a.available && state.fulfillment_date ? '' : `<div class="notice ${a.available?'':'danger'}" style="margin-top:20px">${a.available?'Choose your fulfillment date in the menu to check availability.':esc(a.reason)}</div>`}<div id="product-error" role="alert"></div>
        ${boxDetails(p)}
      </div>
    </div>
    ${productPurchaseRow()}
  </div>`;
  dialog.querySelector('.close-button').onclick=()=>productRoutes.close();
  productPhotos=mountProductPhotos({root:dialog.querySelector('[data-product-gallery]'),parent:dialog,photos:p.photos,name:p.name});
  const choiceLimit=choice=>flavorPickerLimit(state.items,catalog.products,choice,Number($('#product-quantity').value),catalog.inventory,state.fulfillment_date).maximum;
  function refresh(){
    productDraftStore.save(p.id,selected,Number($('#product-quantity').value));
    let price=Number(p.price_cents);
    for(const g of p.option_groups||[]){
      const total=Object.values(selected[g.id]).reduce((sum,count)=>sum+count,0);
      const remaining=Math.max(0,g.required_count-total);
      for(const c of g.choices)price+=c.surcharge_cents*Number(selected[g.id][c.id]||0);
      const counter=dialog.querySelector('[data-group-count="'+CSS.escape(g.id)+'"]');
      if(counter)counter.textContent=
        total+' of '+g.required_count+' selected'+(remaining===0&&g.required_count!==1?' · Reduce a quantity to choose another option.':'');
      dialog.querySelectorAll('.option-count[data-group="'+CSS.escape(g.id)+'"]').forEach(input=>{
        const count=selected[g.id][input.dataset.choice]||0;
        const choice=g.choices.find(c=>c.id===input.dataset.choice),stockLimit=choiceLimit(choice);
        input.max=String(Math.min(count+remaining,stockLimit));
        input.disabled=remaining===0&&count===0;
        const stepper=input.closest('.option-stepper');
        stepper.querySelector('[data-option-delta="1"]').disabled=remaining===0||count>=stockLimit;
        stepper.querySelector('[data-option-delta="-1"]').disabled=count===0;
        const row=input.closest('.option-choice');let notice=row.querySelector('[data-flavor-stock]');
        if(!notice){notice=document.createElement('small');notice.dataset.flavorStock='';notice.id='flavor-stock-'+g.id+'-'+choice.id;notice.className='muted';notice.setAttribute('role','status');notice.style.cssText='display:block;flex-basis:100%;font-size:11px;line-height:1.6;padding-top:6px';row.style.flexWrap='wrap';row.append(notice);}
        const limited=stockLimit<g.required_count;
        notice.textContent=limited?choice.label+': '+stockLimit+' available per box for this quantity and date. Choose another flavor or date for more.':'';
        notice.hidden=!limited;
        for(const control of [input,stepper.querySelector('[data-option-delta="1"]')]){if(limited)control.setAttribute('aria-describedby',notice.id);else control.removeAttribute('aria-describedby');}
      });
    }
    const stockErrors=basketStockIssues([...state.items,{product_id:p.id,quantity:Number($('#product-quantity').value)||1,selections:selected}],catalog.products,catalog.inventory,state.fulfillment_date,catalog.settings),error=$('#product-error');
    if(stockErrors.length){error.className='notice danger';error.textContent=stockErrors[0];error.dataset.stock='true';}
    else if(error.dataset.stock){error.textContent='';error.className='';delete error.dataset.stock;}
    const missing=questions.length-Object.keys(validBoxAnswers(questions,selected)).length;
    $('#purchase-hint').textContent=missing?'Choose an option to continue':'';
    $('#add-to-cart').disabled=!a.available||catalog.settings.paused||stockErrors.length>0||missing>0;
    $('#detail-price').textContent=money(price);
    $('#add-to-cart').textContent='Add to basket · '+money(price*Number($('#product-quantity').value||1));
  }
  function updateChoice(input){
    const group=p.option_groups.find(g=>g.id===input.dataset.group),choice=input.dataset.choice;
    if(input.type==='radio')selected[group.id]={[choice]:1};
    else{
      // Count the other flavors so typing, pasting and stepping share the same cap.
      const others=Object.entries(selected[group.id]).reduce((sum,[id,count])=>sum+(id===choice?0:count),0);
      const value=Number(input.value);
      const count=Math.min(Math.min(Math.max(0,group.required_count-others),choiceLimit(group.choices.find(c=>c.id===choice))),Math.max(0,Number.isFinite(value)?Math.trunc(value):0));
      selected[group.id][choice]=count;
      if(input.value!=='')input.value=String(count);
    }
    refresh();
  }
  dialog.querySelectorAll('input[data-group]').forEach(input=>{
    input.oninput=()=>updateChoice(input);
    if(input.type==='number')input.onblur=()=>{input.value=String(selected[input.dataset.group][input.dataset.choice]||0)};
  });
  dialog.querySelectorAll('[data-option-delta]').forEach(button=>button.onclick=()=>{
    const input=button.closest('.option-stepper').querySelector('input');
    input.value=String((selected[input.dataset.group][input.dataset.choice]||0)+Number(button.dataset.optionDelta));
    updateChoice(input);
  });
  $('#product-quantity').oninput=refresh;
  if(draft){dialog.querySelectorAll('input[data-group]').forEach(input=>{const count=selected[input.dataset.group]?.[input.dataset.choice]||0;if(input.type==='radio')input.checked=count>0;else input.value=String(count);});$('#product-quantity').value=String(draft.quantity);if(draft.adjusted){$('#product-error').className='notice';$('#product-error').textContent='Some saved choices are no longer available. Please complete your box with the current selection.';}}
  refresh();
  $('#add-to-cart').onclick=()=>{try{addConfiguredBox(p,selected,Number($('#product-quantity').value));}catch(e){$('#product-error').className='notice danger';$('#product-error').textContent=e.message;}};
  if(!dialog.open)dialog.showModal();
}
function inputField(label,name,value='',type='text',required=true,extra=''){return `<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value||'')}" ${required?'required':''} ${extra}></label>`}
function readCheckout(form){const f=new FormData(form);state.buyer={name:String(f.get('buyer_name')||''),email:String(f.get('buyer_email')||''),phone:String(f.get('buyer_phone')||''),social_platform:String(f.get('social_platform')||'').trim(),social_username:String(f.get('social_username')||'').trim()};if(f.has('recipient_name')){state.recipient={name:String(f.get('recipient_name')||''),phone:String(f.get('recipient_phone')||'')};state.address={locality:String(f.get('locality')||''),line1:String(f.get('line1')||''),line2:String(f.get('line2')||''),postal_code:String(f.get('postal_code')||'')};}state.instructions=String(f.get('instructions')||'');state.promo_code=String(f.get('promo_code')||'').trim().toUpperCase();persist()}
function payload(){return {items:state.items.map(({product_id,quantity,selections})=>({product_id,quantity,selections})),fulfillment_date:state.fulfillment_date,method:state.method,buyer:state.buyer,recipient:state.method==='delivery'?state.recipient:null,address:state.method==='delivery'?state.address:null,instructions:state.instructions,promo_code:state.promo_code||null,idempotency_key:state.idempotency_key}}
// Promo checks preview the existing quote; final review always checks again.
function promoContextKey(){
  const p=payload();
  return JSON.stringify({code:p.promo_code,items:p.items,date:p.fulfillment_date,method:p.method,locality:p.address?.locality||'',user:session?.user?.id||'',verified:session?.user?.email_confirmed_at||''});
}
function resetPromoCheck(message=''){
  promoRequest++;promoPending=false;promoQuote=null;promoKey=promoContextKey();
  promoMessage=message||(state.promo_code?'Click Apply code to check your discount.':'');promoTone='';
}
function updatePromoUi(){
  const form=$('#checkout-form');if(!form)return;
  if(promoKey!==promoContextKey())resetPromoCheck();
  const message=$('#promo-status'),apply=$('#apply-promo'),remove=$('#remove-promo');
  message.textContent=promoMessage;message.className=promoMessage?`notice promo-status ${promoTone}`:'promo-status';message.hidden=!promoMessage;
  apply.textContent=promoPending?'Checking…':'Apply code';apply.disabled=busy||promoPending||!state.promo_code;
  apply.setAttribute('aria-busy',String(promoPending));remove.hidden=!state.promo_code;remove.disabled=busy;
  $('#review-order').disabled=busy||promoPending;
  $('#checkout-totals').innerHTML=amountLines(promoQuote);
}
function rememberPromoQuote(checked){
  if(checked?.promo_snapshot?.code!==state.promo_code||!Number.isFinite(checked.discount_cents)||checked.discount_cents<0)throw new Error('This code could not be confirmed. Please try again.');
  promoQuote=checked;promoKey=promoContextKey();promoTone='success';
  promoMessage=checked.discount_cents>0?`${state.promo_code} applied — you saved ${money(checked.discount_cents)}.`:`${state.promo_code} is valid, but gives no discount on this basket.`;
}
async function applyPromoCode(form){
  if(busy||promoPending||form!==$('#checkout-form'))return;
  readCheckout(form);form.elements.namedItem('promo_code').value=state.promo_code;resetPromoCheck();
  if(!state.promo_code){updatePromoUi();return;}
  if(demo||!configured){promoMessage='Promo codes can be checked in the live shop after setup.';promoTone='danger';updatePromoUi();return;}
  if(!session?.user){promoMessage='Sign in with a verified email address to apply a promo code. Your cart is saved.';promoTone='danger';updatePromoUi();return;}
  const request=++promoRequest,key=promoKey,requestPayload=payload();
  const isCurrent=()=>request===promoRequest&&form.isConnected&&form===$('#checkout-form')&&$('#checkout-dialog').open&&key===promoContextKey();
  promoPending=true;promoMessage='Checking your code…';updatePromoUi();
  try{
    const checked=await api('quote',requestPayload);
    if(!isCurrent())return;
    rememberPromoQuote(checked);
  }catch(error){
    if(isCurrent()){promoQuote=null;promoTone='danger';promoMessage=error.message||'We could not check this code. Please try again.';}
  }finally{
    if(request===promoRequest){promoPending=false;if(form===$('#checkout-form'))updatePromoUi();}
  }
}
function openCheckout(){
  if(checkoutRoutes.navigating)return;
  if(checkoutRoutes.step==='review'&&!checkoutRoutes.restoring){checkoutRoutes.back();return;}
  const dialog=$('#checkout-dialog'),s=catalog.settings;
  const dateIssue=customerDateIssue(state.fulfillment_date,s,state.method,new Date(),sameDayEligible())||issues()[0];
  if(!state.fulfillment_date||dateIssue){quickCart.close({restoreFocus:false});if(dialog.open)checkoutRoutes.close();toast(dateIssue||'Choose a fulfillment date to continue.','danger');$('#fulfillment-date')?.focus();return;}
  checkoutReturn=quickCart.close({restoreFocus:false})||checkoutReturn;
  if(!state.buyer.email&&session?.user?.email)state.buyer.email=session.user.email;
  if(!promoQuote||promoKey!==promoContextKey())resetPromoCheck();
  dialog.innerHTML=`<div class="modal-head"><div><span class="eyebrow">${demo?'Sample checkout':'One more little step'}</span><h2 id="checkout-title">Your order details</h2></div><button class="close-button" aria-label="Close checkout">×</button></div><div class="modal-content"><form id="checkout-form"><div class="checkout-grid"><div><div class="checkout-section"><h3>1. Your details</h3><p class="muted" style="font-size:12px">${session?`Signed in as ${esc(session.user.email)}.`:'Checking out as a guest? That’s fine. <a id="checkout-signin" href="account.html?next=order.html">Sign in</a> to use a promo code or keep your orders together.'}</p>${inputField('Buyer name','buyer_name',state.buyer.name,'text',true,'autocomplete="name" maxlength="150"')}<div class="field-row">${inputField('Email address','buyer_email',state.buyer.email,'email',true,'autocomplete="email" maxlength="254"')}${inputField('Contact number','buyer_phone',state.buyer.phone,'tel',true,'autocomplete="tel" inputmode="tel" maxlength="40"')}</div><div id="checkout-newsletter" hidden></div><div class="field-row social-contact-row"><label class="field">Social platform <span class="muted">(We may contact you about your order)</span><select name="social_platform" required aria-describedby="social-contact-help"><option value="">Choose a platform</option><option value="facebook" ${state.buyer.social_platform==='facebook'?'selected':''}>Facebook</option><option value="instagram" ${state.buyer.social_platform==='instagram'?'selected':''}>Instagram</option><option value="na" ${state.buyer.social_platform==='na'?'selected':''}>N/A</option></select></label>${inputField('Social username','social_username',state.buyer.social_username,'text',true,`maxlength="100" aria-describedby="social-contact-help" ${['facebook','instagram','na'].includes(state.buyer.social_platform)?'':'disabled'}`)}</div><p id="social-contact-help" class="muted" style="font-size:12px">Enter your username or profile name, or N/A if unavailable.</p></div>
  <div class="checkout-section"><h3>2. ${state.method==='pickup'?'Pickup':'Delivery'} details</h3><div class="checkout-fulfillment-summary">
    <span class="badge">${formatDate(state.fulfillment_date)} · ${statusLabel(state.method)}</span>
    ${state.method==='delivery' ? '<button type="button" class="recipient-copy" id="copy-buyer-recipient" aria-label="Use my details for the recipient"><span>Use my details</span></button>' : ''}
  </div>${state.method==='pickup'?`<div class="help-card pickup-details"><strong class="pickup-text">${esc(s.pickup_address||'Pickup address pending configuration')}</strong>${s.pickup_hours?`<div class="pickup-text">${esc(s.pickup_hours)}</div>`:''}${s.pickup_instructions?`<div class="pickup-text">${esc(s.pickup_instructions)}</div>`:''}</div>`:`<div class="field-row">${inputField('Recipient name','recipient_name',state.recipient.name,'text',true,'maxlength="150"')}${inputField('Recipient contact number','recipient_phone',state.recipient.phone,'tel',true,'autocomplete="tel" inputmode="tel" maxlength="40"')}</div><label class="field">Delivery area<select required name="locality"><option value="">Choose your city / barangay</option>${catalog.zones.filter(z=>z.active).flatMap(z=>z.localities.map(l=>`<option value="${esc(l)}" ${state.address.locality===l?'selected':''}>${esc(l)} · ${money(z.fee_cents)}</option>`)).join('')}</select><small>We can deliver only to the listed locations.</small></label><div id="delivery-zone-description" aria-live="polite">${zoneDescription(selectedZone()?.description)}</div>${inputField('House / building, street, and complete address','line1',state.address.line1,'text',true,'autocomplete="address-line1" maxlength="400"')}${inputField('Unit / landmark <span class="muted">Optional</span>','line2',state.address.line2,'text',false,'autocomplete="address-line2" maxlength="200"')}${inputField('Postal code <span class="muted">Optional</span>','postal_code',state.address.postal_code,'text',false,'autocomplete="postal-code" maxlength="20"')}<div class="notice">Delivery may arrive anytime within <strong>${esc(s.delivery_window||'9:00 AM – 6:00 PM')}</strong>. Our team books the courier manually, usually in the morning. Morning arrival and exact times are not guaranteed.</div>`}<label class="field">${state.method==='delivery'?'Delivery instructions':'Order note'} <span class="muted">Optional</span><textarea name="instructions" maxlength="1000">${esc(state.instructions)}</textarea></label></div><details class="checkout-section checkout-promo" ${state.promo_code?'open':''}><summary>Have a promo code?</summary><div class="promo-code-controls"><label class="field">One code per order<input name="promo_code" value="${esc(state.promo_code||'')}" maxlength="50" placeholder="Enter a code" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="promo-help promo-status"></label><button type="button" id="apply-promo" class="button">Apply code</button></div><p id="promo-help" class="muted promo-help">Requires a signed-in account with verified email. Delivery is excluded from discounts and minimum spend.</p><div id="promo-status" class="promo-status" role="status" aria-live="polite" aria-atomic="true" hidden></div><button type="button" id="remove-promo" class="button-quiet promo-remove" hidden>Remove code</button></details></div><aside class="checkout-aside"><h3>Made for your day</h3>${state.items.map(l=>`<div style="font-size:12px;margin:15px 0"><strong>${l.quantity} × ${esc(lineProduct(l)?.name||l.name)}</strong><div class="muted" style="font-size:10px">${esc(selectionLabels(lineProduct(l),l.selections).join(', '))}</div></div>`).join('')}<div id="checkout-totals">${amountLines()}</div><small class="muted">We’ll recheck prices and availability before you place the order.</small><div class="help-card"><strong>How payment works</strong>After submitting, pay the full amount using our provided account details and upload your receipt within 30 minutes. We’ll review it and confirm your order.</div>${demo?'<div class="notice" style="margin-top:15px">Sample checkout only. Please do not enter personal information or make a payment.</div>':''}</aside></div><div id="checkout-error" role="alert"></div><div class="dialog-actions"><button type="button" id="back-to-menu" class="button-quiet">Back to menu</button><button class="button" type="submit" id="review-order">Review order →</button></div></form></div>`;
  dialog.querySelector('.close-button').onclick=()=>checkoutRoutes.close();$('#back-to-menu').onclick=()=>dialog.close();const form=$('#checkout-form');if($('#checkout-signin'))$('#checkout-signin').onclick=()=>readCheckout(form);syncCheckoutFields(form);
  void mountCheckoutNewsletter($('#checkout-newsletter'),form.elements.buyer_email,session?.user?.email||'');
  form.oninput=form.onchange=()=>{syncCheckoutFields(form);readCheckout(form);quote=null;updatePromoUi();updateZoneDescription()};
  const copyRecipient=$('#copy-buyer-recipient');
  if(copyRecipient)copyRecipient.onclick=()=>{
    const fields=form.elements;
    for(const key of ['buyer_name','buyer_phone'])if(!fields[key].reportValidity()){fields[key].focus();return;}
    fields.recipient_name.value=fields.buyer_name.value;
    fields.recipient_phone.value=fields.buyer_phone.value;
    fields.recipient_phone.dispatchEvent(new Event('input',{bubbles:true}));
    fields.locality.focus();
  };
  $('#apply-promo').onclick=()=>applyPromoCode(form);
  form.elements.namedItem('promo_code').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();applyPromoCode(form)}};
  $('#remove-promo').onclick=()=>{form.elements.namedItem('promo_code').value='';readCheckout(form);quote=null;resetPromoCheck('Promo code removed.');updatePromoUi();form.elements.namedItem('promo_code').focus()};
  dialog.onclose=()=>{resetPromoCheck();if(!dialog.open&&checkoutReturn)returnCheckoutFocus();};
  updatePromoUi();
  form.onsubmit=async e=>{
    e.preventDefault();if(busy||promoPending||checkoutRoutes.navigating)return;syncCheckoutFields(form);if(!form.reportValidity())return;readCheckout(form);
    const socialError=socialContactMessage(state.buyer.social_platform,state.buyer.social_username);if(socialError)return checkoutError(socialError);
    const requestPayload=payload(),snapshot=JSON.stringify(requestPayload),userId=session?.user?.id;
    const reviewButton=$('#review-order');busy=true;updatePromoUi();reviewButton.textContent='Checking your order…';
    try{
      let checked;
      if(demo){
        if(state.promo_code)throw new Error('Promo validation needs the connected backend and a verified account. Leave the sample code field empty.');
        checked={items:state.items.map(l=>({...l,name:lineProduct(l).name,unit_price_cents:linePrice(l),line_total_cents:linePrice(l)*l.quantity,selection_labels:selectionLabels(lineProduct(l),l.selections)})),subtotal_cents:subtotal(),discount_cents:0,delivery_cents:zoneFee(),total_cents:subtotal()+zoneFee(),delivery_zone_name:selectedZone()?.name||'',delivery_zone_description:selectedZone()?.description||''};
      }else checked=await api('quote',requestPayload);
      if(!form.isConnected||form!==$('#checkout-form')||!dialog.open)return;
      if(snapshot!==JSON.stringify(payload())||userId!==session?.user?.id)throw new Error('Your details changed while we checked the order. Please review again.');
      quote=checked;if(state.promo_code)rememberPromoQuote(checked);renderReview();
    }catch(error){
      if(form.isConnected&&form===$('#checkout-form')&&dialog.open){quote=null;resetPromoCheck();checkoutError(error.message);}
    }finally{
      busy=false;if(form===$('#checkout-form'))reviewButton.textContent='Review order →';updatePromoUi();
    }
  };
  checkoutRoutes.enter('details');if(!dialog.open)dialog.showModal();
  if(state.voucher_selected&&state.promo_code&&!promoQuote)void applyPromoCode(form);
}
function checkoutError(message){const el=$('#checkout-error');el.className='notice danger';el.textContent=message;el.scrollIntoView({block:'nearest'})}
function renderReview(){
  checkoutRoutes.enter('review');
  const dialog=$('#checkout-dialog');dialog.innerHTML=`<div class="modal-head"><div><span class="eyebrow">${demo?'Design preview only':'Please check everything'}</span><h2 id="checkout-title">Ready for a little sweetness?</h2></div><button class="close-button" aria-label="Close review">×</button></div><div class="modal-content"><div class="checkout-grid"><div><div class="notice">${demo?'This is a sample review. No order will be saved and no email will be sent.':'Your stock and any promo use are reserved only when you submit this order.'}</div><h3>${formatDate(state.fulfillment_date)} · ${statusLabel(state.method)}</h3>${reviewWindow(state.method,catalog.settings,esc)}<p>${esc(state.buyer.name)}<br>${esc(state.buyer.email)} · ${esc(state.buyer.phone)}</p>${state.method==='delivery'?`<p><strong>Recipient:</strong> ${esc(state.recipient.name)} · ${esc(state.recipient.phone)}<br>${esc([state.address.line1,state.address.line2,state.address.locality,state.address.postal_code].filter(Boolean).join(', '))}</p>${zoneDescription(quote.delivery_zone_description)}`:`<p class="pickup-text">${esc(catalog.settings.pickup_address||'')}</p>`}${quote.items.map(l=>`<div class="cart-line"><div><strong>${l.quantity} × ${esc(l.name)}</strong><div class="cart-options">${trioBreakdown(l,lineProduct(l))||esc(labelsText(l.selection_labels?.length?l.selection_labels:(l.flavor_contents||[]).map(f=>({label:f.name,quantity:f.quantity}))))}</div></div><strong>${money(l.line_total_cents??l.unit_price_cents*l.quantity)}</strong></div>`).join('')}${state.instructions?`<p style="margin-top:18px">Note: ${esc(state.instructions)}</p>`:''}</div><aside class="checkout-aside"><h3>Your final total</h3>${amountLines(quote)}${state.promo_code?`<p class="notice success promo-status"><strong>${esc(state.promo_code)} applied</strong><br>${quote.discount_cents>0?`You saved ${money(quote.discount_cents)}.`:'This code gives no discount on this basket.'}</p>`:''}${reviewPayment()}</aside></div><div id="checkout-error" role="alert"></div><div class="dialog-actions"><button class="button-quiet" id="edit-checkout">Edit details</button><button class="button" id="place-order" ${demo?'disabled':''}>Place order · ${money(quote.total_cents)}</button></div>${demo?'<p class="muted" style="font-size:12px;margin-top:16px">Once the backend is configured, this step will save the order, reserve the selected date’s quantities, and display your manual payment details.</p>':''}</div>`;
  dialog.querySelector('.close-button').onclick=()=>checkoutRoutes.close();$('#edit-checkout').onclick=openCheckout;
  let needsReview=false;
  const refreshReview=async()=>{
    const snapshot=JSON.stringify(payload()),userId=session?.user?.id,oldQuote=quote,controls=[...dialog.querySelectorAll('button')];
    busy=true;controls.forEach(button=>button.disabled=true);$('#place-order').textContent='Checking the latest total…';
    try{
      const checked=await api('quote',payload());
      if(!dialog.open||!controls[0]?.isConnected)return;
      if(snapshot!==JSON.stringify(payload())||userId!==session?.user?.id)throw new Error('Your details changed while we checked the order. Please review again.');
      quote=checked;if(state.promo_code)rememberPromoQuote(checked);renderReview();
      const notice=$('#checkout-error');notice.className='notice';notice.textContent=oldQuote.total_cents!==checked.total_cents?'The total changed from '+money(oldQuote.total_cents)+' to '+money(checked.total_cents)+'. Please review it before placing your order.':'Availability and your total were rechecked. Please review before placing your order.';notice.scrollIntoView({block:'nearest'});
    }catch(error){if(dialog.open&&controls[0]?.isConnected)checkoutError(error.message);}
    finally{busy=false;if(controls[0]?.isConnected){controls.forEach(button=>button.disabled=false);$('#place-order').textContent='Review updated total';}}
  };
  $('#place-order').onclick=async()=>{if(busy||demo||checkoutRoutes.navigating)return;if(needsReview)return refreshReview();busy=true;$('#place-order').disabled=true;$('#place-order').textContent='Saving your order…';try{const expected_quote=Object.fromEntries(['items','subtotal_cents','discount_cents','delivery_cents','total_cents','delivery_zone_name','delivery_zone_description'].filter(k=>Object.hasOwn(quote,k)).map(k=>[k,quote[k]]));const order=await api('create_order',{...payload(),expected_quote});state.items=[];removedBasketItem=null;clearTimeout(undoTimer);state.promo_code='';state.idempotency_key=crypto.randomUUID();persist();await checkoutRoutes.finish(`#order=${encodeURIComponent(order.id)}${order.access_token?'&token='+encodeURIComponent(order.access_token):''}`);window.dispatchEvent(new Event('elio-private-order'));await renderOrder(order)}catch(e){const recovery=checkoutFailure(e);needsReview=recovery.reviewAgain===true;checkoutError(recovery.message);$('#place-order').disabled=false;$('#place-order').textContent=recovery.button}finally{busy=false}};
  const title=$('#checkout-title');title.tabIndex=-1;title.focus({preventScroll:true});dialog.scrollTop=0;
}
async function renderOrder(provided=null){
  if(!provided&&busy&&$('#proof-form')?.getAttribute('aria-busy')==='true'&&$('#proof-form').dataset.orderId===new URLSearchParams(location.hash.slice(1)).get('order'))return;
  customerCalendar?.destroy();customerCalendar=null;const params=new URLSearchParams(location.hash.slice(1)),id=params.get('order'),token=params.get('token');document.body.classList.add('viewing-order');
  if(!id)return renderShop();
  unmountBoxGrid();
  quickCart.close({restoreFocus:false});
  if(!configured){app.innerHTML='<div class="panel empty-state"><h1>Order access needs backend setup</h1><p>Your order link will work once the configured shop services are connected.</p><a href="order.html" class="button-secondary">Back to shop</a></div>';return}
  const accessKey=orderAccessKey();if(!provided&&orderRefreshing&&displayedOrder?.key===accessKey)return;
  clearTimeout(refreshTimer);
  const request=++orderReadId,isCurrent=()=>request===orderReadId&&accessKey===orderAccessKey();
  const previousOrder=displayedOrder,previousForm=$('#proof-form');
  const preserveDetails=previousOrder?.key===accessKey&&previousOrder.order.id===id&&!!$('#refresh-order');
  const preserve=previousOrder?.key===accessKey&&previousForm?.dataset.orderId===id;
  const proof=preserve?previousForm.elements.proof:null,reference=preserve?previousForm.elements.payment_reference:null;
  const oldRefresh=$('#refresh-order'),oldSubmit=preserve?previousForm.querySelector('[type=submit]'):null,submitDisabled=oldSubmit?.disabled;
  const previousSchedule=scheduleReceipt;
  orderRefreshing=!provided;
  if(!provided&&(preserve||preserveDetails)){if(oldRefresh){oldRefresh.disabled=true;oldRefresh.textContent='Refreshing…';}if(oldSubmit)oldSubmit.disabled=true;}
  else if(!provided)app.innerHTML='<div class="loading" role="status">Opening your order…</div>';
  try{
    const order=provided||await api('get_order',{order_id:id},token);
    if(!isCurrent())return;
    clearOrderView();
    const now=orderClock(order),deadline=Date.parse(order.payment_deadline);
    const view={key:accessKey,order,now,stopCountdown:null};
    displayedOrder=view;
    const s=catalog.settings,refunded=fulfillmentStatus(order)==='refunded';
    const active=!refunded&&!['cancelled','expired'].includes(order.fulfillment_status);
    const proofPaused=active&&order.uploads_paused===true,canProof=acceptsReceipt(order,now());
    const timedPayment=canProof&&Number.isFinite(deadline)&&!['direct','in_person'].includes(order.order_source);
    const copyReference='<button class="button-quiet no-print" id="copy-order-reference" type="button">Copy order ID</button>';
    const courierNote='<p class="muted" style="font-size:12px">Use this order ID in your courier’s booking notes.</p>';
    const details=`<div class="order-details">${orderTracking(order)}${pickupProofSection(order)}<section class="panel order-section"><h2>Your treats</h2>${order.items.map(orderItem).join('')}<div class="totals"><div><span>Products</span><span>${money(order.subtotal_cents)}</span></div><div><span>Discount${order.promo_snapshot?.code?' · '+esc(order.promo_snapshot.code):''}</span><span>−${money(order.discount_cents)}</span></div><div><span>${order.method==='pickup'?'Pickup':'Delivery'}</span><span>${esc(deliveryFeeSummary(order,money))}</span></div><div class="grand-total"><span>Current order total</span><span>${money(order.total_cents)}</span></div>${separateDeliveryPaid(order)?`<div><span>Separate delivery payment received</span><span>${money(separateDeliveryPaid(order))}</span></div>`:''}${order.paid_amount_cents!=null?`<div><span>Original approved payment</span><span>${money(order.paid_amount_cents)}</span></div>`:''}</div>${!refunded&&order.payment_status==='paid'&&order.paid_amount_cents+separateDeliveryPaid(order)!==order.total_cents&&!['pending','quoted','courier'].includes(order.delivery_charge?.state)?'<p class="muted" style="font-size:11px">Your order was updated after payment approval. Any agreed adjustment is handled directly with our team. Payment remains Paid.</p>':''}</section><section class="panel order-section"><h2>${statusLabel(order.method)} & contact details</h2><div class="info-grid"><div><strong>Fulfillment date</strong>${formatDate(order.fulfillment_date)}</div><div><strong>Buyer</strong>${esc(order.buyer.name)}<br>${esc(order.buyer.email)}<br>${esc(order.buyer.phone)}</div>${order.method==='delivery'?`<div><strong>Recipient</strong>${esc(order.recipient.name)}<br>${esc(order.recipient.phone)}</div><div><strong>Delivery address</strong>${esc([order.address.line1,order.address.line2,order.address.locality,order.address.postal_code].filter(Boolean).join(', '))}</div><div style="grid-column:1/-1"><strong>Delivery window</strong>${esc(order.delivery_window||s.delivery_window||'9:00 AM – 6:00 PM')}<br><small>Exact arrival time cannot be selected or guaranteed. The team books your courier manually.</small></div>${order.delivery_zone_description?`<div style="grid-column:1/-1">${zoneDescription(order.delivery_zone_description)}</div>`:''}`:`<div><strong>Pickup address</strong><div class="pickup-text">${esc(order.pickup_address||s.pickup_address||'Contact the kitchen for pickup details.')}</div></div><div class="pickup-details"><strong>Pickup hours & instructions</strong><div class="pickup-text">${esc(order.pickup_hours||s.pickup_hours||'')}</div><div class="pickup-text">${esc(order.pickup_instructions||s.pickup_instructions||'')}</div></div>`}${order.instructions?`<div style="grid-column:1/-1"><strong>Your instructions</strong>${esc(order.instructions)}</div>`:''}</div>${timedPayment?courierNote:''}</section><section class="panel order-section"><h2>Order updates</h2><ul class="timeline">${(order.history||[]).filter(h=>h.action!=='staff_note').slice().reverse().map(h=>`<li>${esc(statusLabel(h.action))}${h.reason?`<br>${esc(h.reason)}`:''}<small>${datetime(h.at)}</small></li>`).join('')||'<li>Your order has been received.</li>'}</ul></section></div>`;
    const paymentColumn=`<aside>${deliveryReceiptSection(order,{esc,money,accept:PHOTO_ACCEPT,paymentOptions:()=>renderPaymentOptions(order,s,{esc,purpose:'delivery',amountCents:order.delivery_charge.fee_cents})})}<section class="panel order-section initial-payment"><h2>${refunded?'Order refunded':canProof?'Your next step: payment':!active?'Order closed':order.payment_status==='under_review'?'Your payment is under review':order.payment_status==='paid'?'Payment approved':'Order payment'}</h2>${refunded?'<div class="notice">Our team has marked this order as refunded. Your original payment record is kept for reference. Contact the kitchen if you have questions about your refund.</div>':proofPaused?`<div class="notice"><strong>Payment-proof uploads are paused for maintenance.</strong><p>${order.order_source==='direct'?'Your payment link has no automatic expiry.':'Your payment deadline is paused too. You have '+Math.ceil((order.payment_seconds_remaining||0)/60)+' minute(s) remaining when uploads reopen.'} Your reserved items remain held.</p><p>Please return after maintenance to upload your receipt.</p></div>`:canProof?`${timedPayment?paymentCountdownMarkup(deadline,datetime(order.payment_deadline),now):'<p class="muted">Pay the full amount and upload your proof of payment. This payment link stays open until payment is submitted or our team closes the order.</p>'}${renderPaymentOptions(order,s,{esc})}<div class="notice">${money(order.total_cents)} due in full. Your reserved quantities are held while a timely receipt is under review.</div><form id="proof-form"><label class="field">Proof of payment <span class="muted">Required</span><input name="proof" type="file" required accept="${PHOTO_ACCEPT}"><small>${RECEIPT_HELP}</small></label>${inputField('Payment reference <span class="muted">Optional</span>','payment_reference','','text',false,'maxlength="200"')}<div id="proof-error" role="alert"></div><div id="proof-progress" role="status" aria-live="polite" aria-atomic="true"></div><button type="submit" class="button block">Submit payment proof</button></form>`:!active&&order.payment_status!=='paid'?'<div class="notice">This order is closed and cannot accept payment proof. If you already sent payment, contact our team before taking any further payment action. Your unpaid reservation has been released.</div>':order.payment_status==='under_review'?receiptProgress('received'):order.payment_status==='paid'?`<div class="notice success">Your initial payment of ${money(order.paid_amount_cents??order.total_cents)} was approved.</div><p class="muted" style="font-size:12px">${order.fulfillment_status==='cancelled'?'This order was cancelled. Cancellation does not confirm a refund; please contact the team.':'We’ll update this page as your order is prepared.'}</p>`:`<div class="notice">${!active?'This order is closed and cannot accept payment proof.':'The payment-proof deadline has passed. Refresh to see its updated status.'} If you already sent payment, contact us before taking any further payment action. Otherwise, you can place a new order when available.</div>`}${order.payment_reference?`<p style="font-size:11px">Payment reference: ${esc(order.payment_reference)}</p>`:''}</section><section class="help-card"><strong>Need a hand with your order?</strong>For changes, concerns, or cancellation requests, please contact our kitchen and mention <strong style="display:inline">${esc(order.reference)}</strong>.${s.contact_phone?`<p>${esc(s.contact_phone)}</p>`:''}${s.contact_email?`<p>${esc(s.contact_email)}</p>`:''}<p style="margin-top:10px"><a href="mailto:elio.cheesecakes@gmail.com">Contact Elio Basque Cheesecake →</a></p></section><p class="muted no-print" style="font-size:10px;margin-top:16px">Keep this private link safe. Anyone with the full link can view this order.</p></aside>`;
    app.innerHTML=`<a href="order.html" class="muted" style="font-size:12px">← Back to the menu</a><div class="order-title${timedPayment?' payment-due-title':''}"><div><span class="eyebrow">${timedPayment?'Your order':'Your order with Elio Basque Cheesecake'}</span><h1>${esc(order.reference)}</h1>${timedPayment?'':copyReference+courierNote}<p class="muted" style="font-size:12px">Placed ${datetime(order.created_at)}</p><div class="order-statuses"><span class="badge ${order.payment_status==='paid'?'success':''}">${statusLabel(order.payment_status)}</span><span class="badge">${statusLabel(fulfillmentStatus(order))}</span></div></div><div class="no-print order-title-actions">${timedPayment?copyReference:'' }<button class="button-quiet" id="refresh-order">Refresh status</button></div></div><div id="order-refresh-status" role="status" hidden></div>
    ${orderEmailMarkup(order,token)}<div class="order-layout${timedPayment?' payment-due':''}">${timedPayment?paymentColumn+details:details+paymentColumn}</div>`;
    if(timedPayment&&provided&&!previousOrder){
      const title=app.querySelector('.order-title h1');title.tabIndex=-1;title.focus({preventScroll:true});app.scrollIntoView({block:'start',behavior:'instant'});
    }
    bindDeliveryReceipt(app.querySelector('[data-delivery-receipt]'), { upload: (file,reference) => upload(file,{kind:'delivery',order_id:id,token,payment_reference:reference}), refresh: () => renderOrder() });
    bindOrderEmail(app.querySelector('#order-email-form'), {
      save: email => api('add_order_email', { order_id: id, email }, token),
      subscribe: email => subscribeNewsletter(email, 'checkout'), newsletterSettings: getNewsletterSettings,
    });
    bindPickupProof(app.querySelector('[data-pickup-proof]'), { loadPhoto: () => api('pickup_proof_url', { order_id: id }, token) });
    app.querySelectorAll('.order-product-thumbnail img').forEach(img=>{const fallback=()=>img.remove();img.addEventListener('error',fallback,{once:true});if(img.complete&&!img.naturalWidth)fallback()});
    bindPaymentOptions(app,order,s,{esc});
    if(params.get('section')==='tracking'){const tracking=$('#delivery-tracking');tracking?.scrollIntoView({block:'start'});tracking?.focus({preventScroll:true});}
    $('#copy-order-reference').onclick=async()=>{try{await navigator.clipboard.writeText(order.reference);toast('Order ID copied.')}catch{toast('Select and copy the order ID shown above.')}};
    $('#refresh-order').onclick=()=>renderOrder();
    if(proofPaused)refreshTimer=setTimeout(()=>{if(!busy)renderOrder()},30000);
    if(canProof){
      const form=$('#proof-form');form.dataset.orderId=id;
      if(proof&&reference){form.elements.proof.replaceWith(proof);form.elements.payment_reference.replaceWith(reference);}
      const countdown=app.querySelector('[data-payment-countdown]');
      const refreshWhenIdle=()=>{if(form.isConnected&&accessKey===orderAccessKey()&&!busy&&!orderRefreshing)void renderOrder();};
      const schedule=()=>{
        clearTimeout(refreshTimer);
        const wait=Number.isFinite(deadline)?Math.max(1000,deadline-now()+1000):60000;
        refreshTimer=setTimeout(()=>{if(Number.isFinite(deadline)||!form.elements.proof.files.length)refreshWhenIdle();},Math.min(wait,2147483647));
      };
      function paymentWindowEnded(){
        if(form.getAttribute('aria-busy')==='true')return 'Your receipt is being submitted. Keep this page open for confirmation.';
        form.closest('.initial-payment').classList.add('payment-window-ended');
        form.querySelector('[type=submit]').disabled=true;
        return 'Check your order status before sending payment. If you already paid, contact the kitchen.';
      }
      if(countdown)view.stopCountdown=mountPaymentCountdown(countdown,{deadline,now,onElapsed:paymentWindowEnded,onReturn:refreshWhenIdle});
      bindReceiptUpload(form,{
        upload,validatePhoto,orderId:id,token,readOrder:()=>api('get_order',{order_id:id},token),
        onReceived:current=>{if(form.isConnected&&accessKey===orderAccessKey())return renderOrder(current);},
        canStart:()=>{if(busy||orderRefreshing)return false;if(!acceptsReceipt(order,now())){void renderOrder();return false;}return true;},
        refreshControl:$('#refresh-order'),onBusy:value=>{busy=value;if(value)clearTimeout(refreshTimer);},
        onAccepted:()=>{view.stopCountdown?.();view.stopCountdown=null;countdown?.remove();},
        onSettled:({accepted})=>{
          if(accepted||!form.isConnected)return;
          if(countdown&&!acceptsReceipt(order,now()))countdown.querySelector('[data-clock-detail]').textContent=paymentWindowEnded();
          schedule();
        }
      });
      scheduleReceipt=schedule;schedule();
    }
  }catch(e){
    if(!isCurrent())return;
    if(preserve&&previousForm.isConnected&&acceptsReceipt(previousOrder.order,previousOrder.now())&&temporaryOrderReadFailure(e)){
      const notice=$('#order-refresh-status');notice.hidden=false;notice.className='notice danger';notice.textContent='We couldn’t refresh the order. Your selected receipt and reference are still here. Try Refresh status again.';
      previousSchedule?.();return;
    }
    if(preserveDetails&&temporaryOrderReadFailure(e)){
      const notice=$('#order-refresh-status');notice.hidden=false;notice.className='notice danger';notice.textContent='We couldn’t refresh your order. These are the last loaded details. Try Refresh status again.';return;
    }
    clearOrderView();app.innerHTML=`<div class="panel empty-state"><h1>We couldn’t open that order</h1><p>${esc(e.message)}</p><p>Use the complete secure link in your email, or sign in to the account used for this order.</p><a href="account.html?next=order.html" class="button-secondary">My account</a> <a href="mailto:elio.cheesecakes@gmail.com" class="button-quiet">Contact the kitchen</a></div>`}
  finally{if(isCurrent()){orderRefreshing=false;if(oldRefresh?.isConnected){oldRefresh.disabled=false;oldRefresh.textContent='Refresh status';}if(oldSubmit?.isConnected)oldSubmit.disabled=submitDisabled||!acceptsReceipt(previousOrder.order,previousOrder.now());}}
}
window.addEventListener('elio-maintenance-change',()=>{if(location.hash.includes('order=')&&!busy)renderOrder();});
async function init(){
 app.setAttribute('aria-busy','true');
 app.innerHTML=new URLSearchParams(location.hash.slice(1)).has('order')?'<div class="loading" role="status">Opening your order…</div>':shopLoadingMarkup;
 try{
 await ready;
 // Flavor descriptions load independently; ordering uses the authoritative catalog below.
 if(auth){const {data}=await auth.getSession();session=data.session;auth.onAuthStateChange((event,next)=>{const changed=session?.user?.id!==next?.user?.id;session=next;updatePromoUi();if(changed&&location.hash.includes('order=')){orderReadId++;orderRefreshing=false;clearOrderView();setTimeout(()=>renderOrder(),0);}});}
  if(configured)catalog=prepareCatalog(await api('catalog'));else catalog.settings.paused=true;
  state.items=mergeBasketItems(state.items,999);
  if(!state.fulfillment_date)state.fulfillment_date=firstAvailableDate(state.items,catalog.products,catalog.settings,catalog.inventory,new Date(),state.method);
  persist();
  if(new URLSearchParams(location.hash.slice(1)).has('order'))await renderOrder();
  else {await renderShop();productRoutes.restore();if(basketHash())showBasket();}
 }catch(e){app.innerHTML=`<div class="panel empty-state"><h2>The menu is taking a little longer</h2><p>${esc(e.message)}</p><button class="button" id="retry-menu">Try again</button></div>`;$('#retry-menu').onclick=()=>location.reload();}
 finally{app.removeAttribute('aria-busy');}
}
window.addEventListener('hashchange',async()=>{if(location.hash.includes('order='))renderOrder();else{if(document.body.classList.contains('viewing-order'))await renderShop();if(basketHash())showBasket();}});
init();
