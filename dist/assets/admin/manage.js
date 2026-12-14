import {staffTools, staffHas, limitedStaff, canVisit, teamPanel, setTeamEditor, teamPayload} from './team-access.js';
import {createAdminReads} from './admin-reads.js';
import {createEditorDraft} from './editor-draft.js';
import {canEditDeliveryTracking,isUpcomingOrder,matchesOrderView,orderNextStep,orderQuickPanel,reviewSince,reviewWait} from './order-dashboard.js?v=staff-permissions-1';
import {adminOrderView,inventoryMonthDrafts} from './progress-state.js';
import {temporaryOrderReadFailure} from './account-return.js';
import {mountBackup} from './backup.js';
import {mountMarketingInsights} from './marketing-insights.js';
import {renderAttention,loadAttentionCalendar} from './needs-attention.js';
import {deliveryFeeSummary,separateDeliveryPaid} from '../delivery-fee.js';
import {mountAccounting, mountDeliveryAccounting} from './accounting-manager.js?v=category-filter-1';
import {mountCalendar} from './calendar-manager.js?v=summary-1';
import {mountMaintenance} from './maintenance-admin.js?v=bounded-start-1';
import {mountWebsitePhotos} from './website-photos.js?v=intro-1';
import {mountVoucherCampaigns} from './voucher-campaigns.js?v=email-copy-1';
import {mountAffiliates} from './affiliates-admin.js?v=mobile-audit-1';
import {monthRange} from './accounting.js?v=shared-categories-1';
import {confirmDialog} from './site-dialog.js?v=branded-dialogs-1';
import { PHOTO_ACCEPT, PHOTO_HELP, validatePhoto } from './photo-upload.js';
import { createNewsletterAdmin } from './newsletter-admin.js';
import { deliveryTrackingUrl } from '../delivery-tracking.js';
import {faqView,bindFaqView} from './faqs.js';
import { flavorVideoField, bindFlavorVideoField } from './flavor-video-field.js';
import { boxInformation } from '../shop/box-details.js';
import { flavorDetailFields, readFlavorDetails } from './flavor-details.js';
import { productCategoryIds, sortProducts, categoryFields } from './catalog-ordering.js';
import { mountCatalogOrder } from './catalog-order.js';
import { buildProduction, renderProduction } from './production.js';
import { productionCalendar, bindProductionCalendar } from './production-calendar.js';
import { api, auth, ready, configured, money, escapeHtml, manilaDate, formatDate, toast, upload, websiteVisitorStats, calendarConnection } from './client.js';
import { prepareOrderSave, normalizeOrderEditReason } from './order-edit-save.js';
import { confirmOrderTotalChange } from './order-edit-confirmation.js';
import { confirmFlavorRemoval } from './flavor-confirmation.js';
import { socialContactMessage } from './checkout-fields.js';
import { fulfillmentStatus, matchesFulfillmentStatus, isActiveFulfillment, needsPaymentReview } from './refund-status.js';
import { renderProductPhotos, bindProductPhotoOrder } from './product-photos.js';
import { printOrderSlips } from './order-slips.js?v=flavor-details-1';
import { orderItemDetails, renderOrderFlavors } from './order-item-details.js';
import { INSULATED_BAG_QUESTION_ID, insulatedBagQuestion } from '../shop/box-questions.js';
import { pickupProofSection, bindPickupProof } from '../pickup-proof.js';
import { mountOrderPhotos, orderPhotosMarkup } from './order-photos.js';
import { privateOrderLinkField, bindPrivateOrderLink } from './private-order-link.js';
import { mountLiveChecklist } from './live-checklist.js';
import { mountOrderChecklists } from './order-checklists.js';
import { productLabelSettings, labelTextColor, MAX_LABEL_LENGTH } from './product-label.js';
import { dateCalendar, bindDateCalendars, calendarDates, calendarMonthDays } from './date-calendar.js';
import { boxLimitKey, inheritBoxLimit, boxLimitSelection, boxLimitChanges, quantitySelection, quantitySaveRows, quantityStatus, bulkQuantityDrafts } from './daily-quantities.js';
import { analyticsDateRange, buildAnalytics } from './analytics.js';
import { renderFlavorMenus, flavorMenuFields, menuMonths, menuFor, monthLabel, lineupChanged } from './flavor-menus.js?v=menu-photos-2';
import { renderAnalytics } from './analytics-view.js';
import { mountAnalyticsChart } from './analytics-chart.js';
import {renderPaymentEditor,mountPaymentEditor,readPaymentEditor} from './payment-options-editor.js';
import { renderWebsiteVisitors, createVisitorPoller } from './website-visitors.js';

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
const esc = escapeHtml;
const dashboardNavigation=$('#dashboard-navigation'),compactNavigation=matchMedia('(max-width:760px)');
function syncNavigationSize(){if(dashboardNavigation)dashboardNavigation.open=!compactNavigation.matches;}
syncNavigationSize();compactNavigation.addEventListener('change',syncNavigationSize);

let unmountAnalyticsChart=()=>{};
const clone = value => JSON.parse(JSON.stringify(value));
const uid = () => crypto.randomUUID();
// Capture the record version when its editor opens, never at save time.
const editRevision = record => Number(record?.edit_revision) || 0;
const editorVersion = form => form.hasAttribute('data-edit-revision') ? { expected_revision: Number(form.dataset.editRevision) } : {};
const CLOSED = new Set(['cancelled', 'expired', 'completed']);
const PAYMENT = ['awaiting_payment', 'under_review', 'paid', 'rejected', 'cancelled'];
const FULFILLMENT = ['pending_confirmation', 'confirmed', 'preparing', 'ready_for_pickup', 'out_for_delivery', 'completed', 'refunded', 'cancelled', 'expired'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const state = { view: 'overview', role: null, connected: false, products: [], categories: [], inventory: [], promos: [], zones: [], orders: [], settings: {}, staff: [], filters: { search: '', payment: '', fulfillment: '', date: '', method: '', refund: '', upcoming: false }, inventoryDates: [manilaDate()], inventoryDrafts: {} };
let posController=null,loadingPOS=null;
let staffUserId=null,bootstrapRequest=0,orderEditBaseline=null;
let progressStorage;try{progressStorage=window.sessionStorage;}catch{}
const orderView=adminOrderView(progressStorage),monthDrafts=inventoryMonthDrafts();
const rememberOrderView=()=>{if(state.connected)orderView.save(staffUserId,state.view,state.filters,state.orderTaskView);};
state.inventoryMonth = manilaDate().slice(0,7);
state.quantityMode = 'replace';
state.lineupDrafts = {};
state.productionRange = {from:manilaDate(),to:manilaDate()};
state.productionMode = 'range';
state.productFilters = { search: '', status: '', category: '' };
state.promoFilter = '';
state.promoSearch = '';
state.accountingFilter = monthRange(manilaDate().slice(0,7));
state.printSelection = new Set();
state.orderTaskView='all';state.selectedOrderId=null;let orderOpenRequest=0;
state.orderPage=0;state.orderPageSize=50;state.orderTotal=0;state.orderPageLoading=false;
const adminReads=createAdminReads(api);let scopedGeneration=0,scopedPendingKey=null,scopedError=null,orderSearchTimer=null;
const reviewQueueOnly = () => limitedStaff(state) && !staffHas(state,'orders') && staffHas(state,'payments');
const needsDeliveryReview = order => order?.order_source==='direct' && order.delivery_charge?.state==='quoted' && order.delivery_charge.proof_status==='under_review' && order.payment_status==='paid' && !order.refund_label && !['cancelled','expired','refunded'].includes(order.fulfillment_status);
const orderRights = () => ({canReview:staffHas(state,'payments'),canPos:staffHas(state,'pos')});
let activeOrder = null;
let productDraft = null;
let productCopy = null;
const catalogDraft=createEditorDraft({confirm:confirmDialog,noun:'item',extra:()=>catalogDraft.form?.dataset.form==='product'?productDraft?.photos||[]:null});
const settingsDraft=createEditorDraft({confirm:confirmDialog,noun:'shop settings'});
window.addEventListener('beforeunload',event=>{if(state.connected&&(catalogDraft.dirty()||catalogDraft.busy()||settingsDraft.dirty()||settingsDraft.busy())){event.preventDefault();event.returnValue='';}});
let clearPhotoDrag = () => {};
let catalogOrderController = null;
let affiliatesController = null;
let marketingController = null;
let initialAffiliate = null;
let calendarController = null;
let checklistController = null;
function stopChecklist() {
  checklistController?.destroy();
  checklistController = null;
}
window.addEventListener('pagehide', stopChecklist);
window.addEventListener('pageshow', event => {
  if (event.persisted && state.connected && state.view === 'checklist') render();
});
let websitePhotosController = null;
let maintenanceController = null;
let voucherCampaignsController = null;
state.calendarFilters = {};
const catalogScope = () => ['menus','flavors'].includes(state.view) ? 'flavors' : 'boxes';
const areaCategories = () => state.categories.filter(c => c.scope === catalogScope());
let editDraft = null;
let modalReturnFocus = null;
let promoStatusTimer = null;
state.analyticsFilter = { period: 'this_month', ...analyticsDateRange('this_month', manilaDate()) };
const visitorPoller = createVisitorPoller({
  fetchReport: websiteVisitorStats,
  onChange(traffic) {
    state.websiteTraffic = traffic;
    const panel = $('#website-visitors');
    if (panel && state.view === 'analytics') panel.innerHTML = renderWebsiteVisitors(traffic, esc);
  },
});
function syncVisitorPolling() { visitorPoller.setActive(state.connected && state.view === 'analytics' && !document.hidden); }
document.addEventListener('visibilitychange', syncVisitorPolling);
window.addEventListener('pagehide', () => visitorPoller.setActive(false));
window.addEventListener('pageshow', syncVisitorPolling);
document.addEventListener('visibilitychange', syncPromoStatuses);
window.addEventListener('pageshow', syncPromoStatuses);
window.addEventListener('pagehide', () => clearTimeout(promoStatusTimer));
const modal = $('#admin-dialog');
bindDateCalendars($('#workspace'));
bindProductionCalendar($('#workspace'));
const label = value => String(value || '').replaceAll('_', ' ').replace(/^\w/, c => c.toUpperCase());
const badge = value => `<span class="badge ${esc(value)}${value === 'refunded' ? ' refund' : ''}">${esc(label(value))}</span>`;
const orderPaymentBadges = order => badge(order.payment_status) + (order.gift === true ? ' ' + badge('gift') : '');
const humanDate = value => value ? formatDate(value) : '—';
const dateTime = value => value ? new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) + ' PHT' : '—';
const amount = cents => (Number(cents || 0) / 100).toFixed(2);
const cents = value => Math.round(Number(value || 0) * 100);
const safeImage = value => typeof value === 'string' && (/^https?:\/\//.test(value) || /^assets\//.test(value)) ? value : '';
const list = value => String(value || '').split(/\r?\n/).map(v => v.trim()).filter(Boolean);
const stockProducts = () => state.products.filter(p => p.kind === 'flavor' && !p.collection_hidden && menuFor(state,state.inventoryMonth+'-01').flavor_ids.includes(p.id));
const areaProducts = () => state.products.filter(p => !p.deleted_at && (state.view === 'flavors' ? p.kind === 'flavor' : p.kind !== 'flavor'));
const productNoun = (plural = false) => state.view === 'flavors' ? (plural ? 'flavors' : 'flavor') : (plural ? 'boxes' : 'box');
const owner = () => !state.connected || state.role === 'owner';
const readonly = () => state.connected && state.role !== 'owner' ? '<p class="notice">Only an owner can change this section.</p>' : '';
const locked = () => !state.connected ? 'disabled title="Connect the backend before saving"' : '';
const ownerLocked = () => !state.connected || state.role !== 'owner' ? 'disabled' : '';
const option = (value, text, selected) => `<option value="${esc(value)}" ${String(selected) === String(value) ? 'selected' : ''}>${esc(text)}</option>`;
const options = (values, selected, first = 'All') => `${first === null ? '' : option('', first, selected)}${values.map(v => option(v, label(v), selected)).join('')}`;
const input = (name, text, value = '', type = 'text', attrs = '', hint = '') => `<label class="field">${esc(text)}<input ${type === 'number' && /step="1"/.test(attrs) && name !== 'value' ? 'data-quantity-stepper' : ''} name="${esc(name)}" type="${type}" value="${esc(value ?? '')}" ${attrs}>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
const textarea = (name, text, value = '', hint = '', attrs = '') => `<label class="field">${esc(text)}<textarea name="${esc(name)}" ${attrs}>${esc(value ?? '')}</textarea>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
const select = (name, text, markup, attrs = '') => `<label class="field">${esc(text)}<select name="${esc(name)}" ${attrs}>${markup}</select></label>`;
function socialFields(buyer) {
  const platform = String(buyer.social_platform || '').trim().toLowerCase();
  return `<div class="field-row">${select('social_platform', 'Social platform', option('', 'Not recorded', platform) + option('facebook', 'Facebook', platform) + option('instagram', 'Instagram', platform) + option('na', 'N/A', platform))}${input('social_username', 'Username / profile name', platform === 'na' ? 'N/A' : buyer.social_username, 'text', `maxlength="100" ${platform ? 'required' : 'disabled'} ${platform === 'na' ? 'readonly' : ''} data-social-platform="${esc(platform)}"`, 'Enter the customer’s username or profile name, or N/A if unavailable. Older orders may have no social contact recorded.')}</div>`;
}
function syncAdminSocial(form) {
  const platform = form.elements.namedItem('social_platform');
  const username = form.elements.namedItem('social_username');
  if (!platform || !username) return;
  const choice = platform.value;
  username.disabled = !choice;
  username.required = Boolean(choice);
  username.readOnly = choice === 'na';
  if (!choice) username.value = '';
  else if (choice === 'na') username.value = 'N/A';
  else if (username.dataset.socialPlatform === 'na') username.value = '';
  username.dataset.socialPlatform = choice;
}
const check = (name, text, checked = false, attrs = '') => `<label class="check-field"><input type="checkbox" name="${esc(name)}" ${checked ? 'checked' : ''} ${attrs}><span>${esc(text)}</span></label>`;
const formError = '<div class="form-error" role="alert"></div>';
const actions = (text = 'Save changes', permission = 'owner') => `<div class="dialog-actions"><button type="button" class="button button-secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button" ${permission === 'owner' ? ownerLocked() : locked()}>${esc(text)}</button></div>`;
const fieldValue = (form, name) => form.elements.namedItem(name)?.value?.trim() ?? '';
const fieldChecked = (form, name) => Boolean(form.elements.namedItem(name)?.checked);
const heading = (title, subtitle, buttons = '') => `<div class="view-heading"><div><span class="eyebrow">Elio Basque Cheesecake</span><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${buttons ? `<div class="row-actions">${buttons}</div>` : ''}</div>`;
const empty = (title, description, action = '') => `<div class="empty-state"><div class="empty-icon" aria-hidden="true">♧</div><h3>${esc(title)}</h3><p>${esc(description)}</p>${action}</div>`;

function setupNotice() {
  if (state.connected) return '';
  if (new URL(location.href).searchParams.get('preview') === '1') return '<div class="notice"><strong>Read-only dashboard preview.</strong> These are draft catalog items. Changes cannot be saved here. <a href="manage.html">Open the connected dashboard</a></div>';
  return `<div class="notice"><strong>Draft dashboard · backend setup pending.</strong> You can explore the layout and forms. Saving, accounts, uploads, orders, and email delivery become available after the setup steps are completed.</div>`;
}
function showDialog(title, content) {
  if (catalogOrderController && !catalogOrderController.canLeave()) return false;
  catalogOrderController?.destroy(); catalogOrderController=null;
  clearPhotoDrag();
  if (!modal.open) modalReturnFocus = document.activeElement;
  $('#dialog-title').textContent = title;
  $('#dialog-body').innerHTML = content;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  const body = $('#dialog-body'), firstControl = $('input:not([type=hidden]), select, textarea, button', body), initialFocus = document.activeElement;
  requestAnimationFrame(() => {
    // A delayed frame must not move focus after someone has started editing.
    if (modal.open && firstControl?.isConnected && document.activeElement === initialFocus && !body.contains(document.activeElement)) firstControl.focus();
  });
}
async function closeDialog() { if(!await catalogDraft.canLeave())return;catalogDraft.clear(); if(!await canLeaveOrderEditor())return;orderEditBaseline=null;editDraft=null; if(catalogOrderController && !catalogOrderController.canLeave())return;catalogOrderController?.destroy();catalogOrderController=null;clearPhotoDrag(); modal.close(); modalReturnFocus?.focus?.(); }
modal.addEventListener('cancel',event=>{event.preventDefault();closeDialog();});
// A native close request can be non-cancelable after browser activation is
// consumed. Route editor Escape through the draft guard before native closing.
modal.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||!$('#dialog-body [data-form="order-edit"],#dialog-body [data-form="order-contact"],#dialog-body [data-form="product"],#dialog-body [data-form="flavor-menu-editor"]'))return;
  event.preventDefault();event.stopPropagation();closeDialog();
});
$('#dialog-close').addEventListener('click', closeDialog);

const newsletterAdmin = createNewsletterAdmin({products:()=>state.products,connected:()=>state.connected,owner:()=>state.role==='owner',showDialog,closeDialog});
const newsletterOffers = createNewsletterAdmin({connected:()=>state.connected,owner:()=>state.role==='owner',showDialog,closeDialog,offersOnly:true});

async function refresh() {
  if (!configured) return;
  const request=++bootstrapRequest,userId=staffUserId;
  const result = await api('admin_bootstrap',{scope:'core'});
  if(request!==bootstrapRequest||userId!==staffUserId)return;
  if(!['owner','staff'].includes(result.role))throw new Error('Staff access is required.');
  if(!state.connected&&!location.hash&&!new URL(location.href).searchParams.has('order')){const saved=orderView.restore(staffUserId);if(saved){state.view=saved.view;state.filters=saved.filters;state.orderTaskView=saved.taskView||'all';}}
  if(!state.connected && ['#accounting','#affiliates','#maintenance','#website-photos','#backup','#marketing'].includes(location.hash) && result.role==='owner')state.view=location.hash.slice(1);
  if(!state.connected && ['#orders','#checklist','#pos'].includes(location.hash))state.view=location.hash.slice(1);
  if(!state.connected && /^#calendar(?:\?|$)/.test(location.hash))state.view='calendar';
  const permissionsChanged=state.connected && (state.role!==result.role || JSON.stringify(state.staff_permissions)!==JSON.stringify(result.staff_permissions));
  if(permissionsChanged){
    if(modal.open)modal.close();
    activeOrder=null;orderOpenRequest++;state.staff=[];state.selectedOrderId=null;state.orderPage=0;state.printSelection.clear();
    state.analyticsReport=null;state.productionReport=null;
  }
  Object.assign(state, result, { connected: true, scopedReads:result.orders_mode==='scoped', analyticsUpdatedAt: new Date().toISOString() });
  if(!canVisit(state,state.view))state.view='overview';
  adminReads.invalidate();scopedGeneration++;scopedPendingKey=null;scopedError=null;
  state.promos = state.promos.filter(promo => !promo.newsletter_managed && !promo.affiliate_managed);
  state.products.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
  state.categories.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
  const reviews = state.scopedReads?state.reporting.order_summary.review:state.orders.filter(needsPaymentReview).length;
  $('#review-count').textContent = reviews;
  $('#review-count').hidden = reviews === 0;
  $('#shop-status').textContent = state.settings.paused ? 'New orders paused' : 'Shop accepting orders';
  if(state.scopedReads&&['orders','analytics','production'].includes(state.view)){const view=state.view,params=scopedParams(view);await adminReads.load(view,params);if(request!==bootstrapRequest||userId!==staffUserId)return;}
  if(state.scopedReads&&state.view==='orders'&&staffHas(state,'orders')&&state.printSelection.size){const valid=new Set((await api('admin_order_ids',orderFilters())).ids);state.printSelection.forEach(id=>{if(!valid.has(id))state.printSelection.delete(id);});}
  render();
}
function render() {
  if(!canVisit(state,state.view))state.view='overview';
  for(const button of $$('#admin-nav .sidebar-link')){
    if(!canVisit(state,button.dataset.view)){button.hidden=true;button.dataset.permissionHidden='true';}
    else if(button.dataset.permissionHidden){delete button.dataset.permissionHidden;button.hidden=false;}
  }
  const ordersLabel=$('#orders-nav-label');if(ordersLabel)ordersLabel.textContent=reviewQueueOnly()?'Payment review':'Orders';
  rememberOrderView();
  if(state.view==='pos'&&state.connected&&loadingPOS&&$('#pos-manager'))return;
  posController?.destroy();posController=null;loadingPOS=null;
  $('[data-view="checklist"]').hidden = !state.connected||!canVisit(state,'checklist');
  if (state.view === 'checklist' && state.connected && checklistController) {
    checklistController.refresh();
    return;
  }
  stopChecklist();
  const marketingNav=$('[data-view="marketing"]');if(marketingNav)marketingNav.hidden=!state.connected||state.role!=='owner';
  if(state.view==='marketing' && state.connected && owner() && $('#marketing-insights-manager'))return;
  marketingController?.destroy();marketingController=null;
  const offersNav=$('[data-view="offers"]');if(offersNav)offersNav.hidden=!state.connected||state.role!=='owner';
  if(state.view==='offers' && state.connected && state.role==='owner' && $('#voucher-campaigns-manager'))return;
  voucherCampaignsController?.destroy();voucherCampaignsController=null;
  if(state.view!=='maintenance' || !state.connected || state.role!=='owner'){maintenanceController?.destroy();maintenanceController=null;}
  const backupNav=$('[data-view="backup"]');if(backupNav)backupNav.hidden=!state.connected||state.role!=='owner';
  if(state.view==='backup'&&$('#backup-manager')&&state.connected&&owner())return;
  const photosNav=$('[data-view="website-photos"]');if(photosNav)photosNav.hidden=!state.connected||state.role!=='owner';
  if(state.view==='website-photos' && state.connected && state.role==='owner' && $('#website-photos-manager'))return;
  websitePhotosController?.destroy();websitePhotosController=null;
  if(state.view==='calendar' && $('#order-calendar-manager') && calendarController){calendarController.refresh();return;}
  calendarController?.destroy();calendarController=null;
  const maintenanceNav=$('[data-view="maintenance"]');if(maintenanceNav)maintenanceNav.hidden=!state.connected||state.role!=='owner';
  if(state.view==='maintenance' && $('#maintenance-manager') && state.role==='owner')return;
  const affiliatesNav = $('[data-view="affiliates"]');
  if(affiliatesNav)affiliatesNav.hidden=!state.connected||state.role!=='owner';
  if(state.view==='affiliates' && state.connected && state.role==='owner' && $('#affiliates-manager')){affiliatesController?.refresh();return;}
  affiliatesController?.destroy();affiliatesController=null;
  const accountingNav = $('[data-view="accounting"]');
  if(accountingNav)accountingNav.hidden=!state.connected||state.role!=='owner';
  if(state.view==='accounting' && state.connected && state.role==='owner' && $('#accounting-manager')){
    $('#accounting-manager').dispatchEvent(new Event('accounting-refresh'));
    return;
  }
  const newsletterNav = $('[data-view="newsletter"]');
  if (newsletterNav) newsletterNav.hidden = state.connected && state.role !== 'owner';
  $$('.sidebar-link').forEach(button => { button.classList.toggle('active', button.dataset.view === state.view); button.setAttribute('aria-current', button.dataset.view === state.view ? 'page' : 'false'); });
  const currentPage=$('#dashboard-current-page');if(currentPage){const active=$('#admin-nav .sidebar-link.active');currentPage.textContent=active?.textContent.trim().replace(/\d+$/, '').trim()||'Overview';}
  if(!scopedViewReady())return;
  const views = { backup:()=>'<div id="backup-manager"></div>', offers:()=>'<div id="voucher-campaigns-manager"></div>', 'website-photos':()=>'<div id="website-photos-manager"></div>', calendar:()=>'<div id="order-calendar-manager"></div>', maintenance:()=>'<div id="maintenance-manager"></div>', affiliates:()=>'<div id="affiliates-manager"></div>', accounting:()=>'<div id="accounting-manager"></div>', overview: overviewView, analytics: analyticsView, orders: ordersView, flavors: productsView, menus: flavorMenusView, boxes: productsView, inventory: inventoryView, production: productionView, promos: promosView, newsletter:newsletterAdmin.render, faqs:()=>faqView(state), settings: settingsView, team: teamView };
  unmountAnalyticsChart();
  views.pos = () => '<div id="pos-manager"></div>';
  views.checklist = () => '<div id="live-order-checklist"></div>';
  views.marketing=()=>'<div id="marketing-insights-manager"></div>';
  const heldSettings=state.view==='settings'&&state.connected&&(settingsDraft.dirty()||settingsDraft.busy())?settingsDraft.form:null;
$('#workspace').innerHTML = setupNotice() + views[state.view]();
  if(limitedStaff(state)){
    for(const link of $$('#workspace [data-view]'))if(!canVisit(state,link.dataset.view))link.remove();
    if(!staffHas(state,'payments'))for(const action of $$('#workspace [data-intent="proof"],#workspace [data-intent="approve"]'))action.remove();
  }
  if(state.connected&&state.view==='pos'){
const host=$('#pos-manager');
    host.innerHTML='<p role="status">Opening POS…</p>';
    loadingPOS=import('./pos.js?v=staff-permissions-1').then(({mountPOS})=>{
      if(!host.isConnected||!state.connected)return;
      posController=mountPOS(host,{role:state.role,canReviewPayments:staffHas(state,'payments'),openKitchenOrder:openPOSDetails,onOrderSaved:()=>{void refresh().catch(()=>toast('Refresh the dashboard to update its order totals.'));}});
      return posController;
    }).catch(()=>{
      if(host.isConnected)host.innerHTML='<p role="alert">The POS could not open. <button type="button" class="button button-secondary" data-action="retry-pos">Try again</button></p>';
    });
  }
  if (state.connected && state.view === 'checklist') {
    checklistController = mountLiveChecklist($('#live-order-checklist'), {
      products: state.products,
      loadOrders: () => api('order_checklist'),
      setPrepared: (order, prepared) => api('set_order_prepared', {
        order_id: order.id, content_key: order.content_key, prepared,
      }),
    });
  }
  if (state.connected && state.view === 'orders' && staffHas(state,'orders')) {
    mountOrderChecklists($('#order-checklists'), { api, today: manilaDate(), initialDate: state.filters.date });
  }
  if(heldSettings)$('[data-form=settings]').replaceWith(heldSettings);
  if(state.view==='overview'&&state.connected&&staffHas(state,'orders'))void loadAttentionCalendar($('#workspace'),{api,esc,dateTime});
  if(state.view==='backup')mountBackup($('#backup-manager'),{api,owner:state.connected&&owner(),esc,money});
  if(state.view==='marketing')marketingController=mountMarketingInsights($('#marketing-insights-manager'),{api,owner:state.connected&&owner(),esc,money,today:manilaDate(),openOrder,openAffiliate(id){initialAffiliate=id;state.view='affiliates';render();}});
  if(state.view==='offers')voucherCampaignsController=mountVoucherCampaigns($('#voucher-campaigns-manager'),{owner:state.connected&&state.role==='owner'});
  if(state.view==='website-photos')websitePhotosController=mountWebsitePhotos($('#website-photos-manager'),{owner:state.connected&&state.role==='owner',settings:state.settings,onSaved:settings=>{state.settings=settings}});
  unmountAnalyticsChart=state.view==='analytics'?mountAnalyticsChart($('#workspace')):()=>{};
  if(state.view==='calendar')calendarController=mountCalendar($('#order-calendar-manager'),{api,calendarConnection,role:state.role,connected:state.connected,openOrder,toast,esc,filters:state.calendarFilters});
  if(state.view==='maintenance')maintenanceController=mountMaintenance($('#maintenance-manager'),{owner:state.connected&&state.role==='owner'});
  if(state.view==='accounting')mountAccounting($('#accounting-manager'),{api,role:state.role,connected:state.connected,money,escapeHtml:esc,today:manilaDate(),filters:state.accountingFilter,openOrder});
  if(state.view==='affiliates'){affiliatesController=mountAffiliates($('#affiliates-manager'),{role:state.role,connected:state.connected,initialAffiliate});initialAffiliate=null;}
  if(state.view==='settings'&&!heldSettings){mountPaymentEditor($('#workspace'),{esc,disabled:Boolean(ownerLocked())});settingsDraft.mount($('[data-form=settings]'),{reset:true});}
  if(state.view!=='settings'||!state.connected)settingsDraft.clear();
  if(state.view==='team'&&owner()){
    const form=$('[data-form="staff"]');
    form.elements.role.onchange=()=>{form.querySelector('fieldset').hidden=form.elements.role.value!=='staff';};
    form.elements.email.onchange=()=>{const email=form.elements.email.value.trim().toLowerCase();setTeamEditor(form,state.staff.find(person=>person.email.toLowerCase()===email));};
  }
  if(state.view==='faqs')bindFaqView(state,$('#workspace'),render);
  if(state.view==='newsletter')newsletterAdmin.mount($('#workspace'));
  if(state.view==='promos' && owner())newsletterOffers.mount($('#workspace'));
  syncVisitorPolling();
  syncPromoStatuses();if(state.view==='orders')syncOrderPrintSelection();
}
function orderFilters(){return reviewQueueOnly()?{task:'review'}:{...state.filters,task:state.orderTaskView};}
function scopedParams(view=state.view){
 if(view==='orders')return {...orderFilters(),page:state.orderPage,limit:state.orderPageSize};
 if(view==='analytics'){const filter=state.analyticsFilter;return filter.period==='custom'?{start:filter.start,end:filter.end}:analyticsDateRange(filter.period,manilaDate());}
 return {...state.productionRange};
}
function applyScopedRead(view,value){
 if(view==='orders'){state.orders=value.orders;state.orderTotal=value.total;state.orderPage=value.page;state.orderPageLoading=false;}
 else if(view==='analytics')state.analyticsReport=value;
 else if(view==='production')state.productionReport=value;
}
function scopedViewReady(){
 if(!state.connected||!state.scopedReads||!['orders','analytics','production'].includes(state.view))return true;
 const view=state.view,params=scopedParams(view),key=adminReads.key(view,params),value=adminReads.peek(view,params);
 if(value){applyScopedRead(view,value);return true;}
 const title={orders:'Orders',analytics:'Analytics',production:'Production'}[view];
 if(scopedError?.key===key){$('#workspace').innerHTML=heading(title,'Your saved data is still available.')+`<section class="panel"><p class="notice danger" role="alert">${esc(scopedError.message)}</p><button class="button" data-action="refresh">Try again</button></section>`;return false;}
 $('#workspace').innerHTML=heading(title,'Loading your latest shop information…')+'<section class="panel"><p role="status">Loading…</p></section>';
 if(scopedPendingKey!==key){const epoch=scopedGeneration;scopedPendingKey=key;adminReads.load(view,params).then(()=>{
  if(epoch!==scopedGeneration||!state.connected)return;scopedPendingKey=null;if(state.view===view&&adminReads.key(view,scopedParams(view))===key)render();
 }).catch(error=>{if(epoch!==scopedGeneration||!state.connected)return;scopedPendingKey=null;scopedError={key,message:error.message||'Could not load this view. Please try again.'};if(state.view===view)render();});}
 return false;
}
function orderPagination(){
 if(!state.scopedReads)return '';
 const total=state.orderTotal,start=total?state.orderPage*state.orderPageSize+1:0,end=Math.min(total,(state.orderPage+1)*state.orderPageSize),busy=state.orderPageLoading;
 return `<div class="order-pagination"><p class="muted" role="status">${busy?'Loading matching orders…':`Showing ${start}–${end} of ${total} matching orders`}</p><div class="row-actions"><button type="button" class="button button-secondary" data-action="order-page" data-direction="-1" ${busy||!state.orderPage?'disabled':''}>Previous</button><button type="button" class="button button-secondary" data-action="order-page" data-direction="1" ${busy||end>=total?'disabled':''}>Next</button></div></div>${reviewQueueOnly()?'':'<p class="help-text">The checkbox selects this page. Select all matching orders to print across pages. CSV export includes every matching order.</p>'}`;
}
function showOrderLoading(){
 if(state.view!=='orders'||!$('#order-table'))return;
 state.orderPageLoading=true;state.selectedOrderId=null;syncOrderQuickPanel();$('#order-table').innerHTML='<p class="muted" role="status">Loading matching orders…</p>';$('#order-count').textContent='Loading…';$('#order-pagination').innerHTML=orderPagination();syncOrderPrintSelection();
 const all=$('[data-action=select-matching-orders]');if(all)all.disabled=true;
}
async function requestOrderPage(){
 if(!state.connected||!state.scopedReads||state.view!=='orders')return;
 const params=scopedParams('orders'),key=adminReads.key('orders',params),epoch=scopedGeneration;showOrderLoading();
 try{const value=await adminReads.load('orders',params);if(epoch!==scopedGeneration||state.view!=='orders'||adminReads.key('orders',scopedParams('orders'))!==key)return;applyScopedRead('orders',value);if($('#order-table'))updateOrderResults();else render();}
 catch(error){if(epoch!==scopedGeneration||state.view!=='orders'||adminReads.key('orders',scopedParams('orders'))!==key)return;if(!$('#order-table')){scopedError={key,message:error.message};render();return;}$('#order-table').innerHTML=`<p class="notice danger" role="alert">${esc(error.message||'Could not load matching orders. Refresh and try again.')}</p>`;$('#order-count').textContent='Results unavailable';}
}

function flavorMenusView() {
  return heading('Flavor menus', 'Plan the flavors you showcase, month by month.', `<button class="button button-secondary" data-action="categories">Arrange categories</button><button class="button button-secondary" data-action="reorder-products" ${ownerLocked()}>Arrange flavors</button><button class="button button-secondary" data-view="flavors">Photos & ordering settings</button><button class="button" data-action="edit-flavor-menu" ${ownerLocked()}>+ Add flavor</button>`) + readonly() + '<p class="notice">Lineups determine which flavors can have stock for each month. Publish a lineup to show it and allow orders. Hidden flavors cannot be ordered. Shop closures always take priority.</p>' + renderFlavorMenus(state, { today: manilaDate(), esc, disabled: ownerLocked() });
}
function editFlavorMenu(id) {
  const flavor = state.products.find(p => p.id === id);
  showDialog(flavor ? 'Edit ' + flavor.name : 'Add a flavor', `<form data-form="flavor-menu-editor" ${flavor ? `data-edit-revision="${editRevision(flavor)}"` : ''}>${formError}${flavorMenuFields(state,id,{ today: manilaDate(),esc,input,textarea,select,option,check,disabled:ownerLocked() })}${flavorVideoField(flavor,ownerLocked())}${actions(flavor ? 'Save flavor' : 'Add to collection')}${flavor && owner() ? `<div class="subsection product-delete-section"><button type="button" class="button button-secondary danger" data-action="delete-product" data-id="${esc(flavor.id)}">Delete flavor</button></div>` : ''}</form>`);
  const form = $("[data-form=flavor-menu-editor]");
  form.dataset.expectedCurrentMonth = String(fieldChecked(form, "current_month"));
  form.dataset.expectedNextMonth = String(fieldChecked(form, "next_month"));
  catalogDraft.mount(form,{reset:true});
  bindFlavorVideoField(form);
}
function productionView() {
  const report=state.scopedReads?state.productionReport:buildProduction(state.orders,state.productionRange.from,state.productionRange.to);
  return heading('Production', 'Your confirmed orders, translated into cheesecake pieces and boxes.', `<button class="button button-secondary" data-action="refresh" ${locked()}>Refresh orders</button>`) + `<section class="panel production-date-panel"><form data-form="production-range" class="production-filter">${formError}${productionCalendar(state.productionRange,manilaDate(),state.productionMode)}<div class="production-picker-footer"><span>Totals use pickup / delivery dates.</span><button class="button" type="submit">View production</button></div></form></section>` + renderProduction(report,{esc,dateLabel:humanDate});
}
function analyticsView() {
  return heading('Analytics', 'Your orders, sales and most-loved flavors.', `<button class="button button-secondary" data-action="refresh" ${locked()}>Refresh analytics</button>`) + renderAnalytics(state, { today: manilaDate(), money, escapeHtml: esc, formatDate });
}
function overviewView() {
  if(limitedStaff(state)&&!staffHas(state,'orders')){
    const tools=staffTools.filter(tool=>staffHas(state,tool.key));
    return heading('Your kitchen tools','Choose a tool to get started.')+'<div class="team-shortcuts">'+tools.map(tool=>`<button class="button button-secondary" data-view="${tool.view}">${esc(tool.label)}</button>`).join('')+'</div>';
  }
  const today = manilaDate();
  const backup = state.connected && owner() ? state.backup_health : null;
  const warnBackup = backup && ['error', 'stale'].includes(backup.state);
  const todayOrders = state.scopedReads?null:state.orders.filter(o => o.fulfillment_date === today && isActiveFulfillment(o));
  const reviews = state.scopedReads?null:state.orders.filter(needsPaymentReview);
  const upcoming = state.scopedReads?state.reporting.overview_orders:state.orders.filter(isUpcomingOrder).sort((a, b) => a.fulfillment_date.localeCompare(b.fulfillment_date));
  const activeProducts = state.products.filter(p => p.active).length;
  return heading('A little overview', `Your kitchen, at a glance. ${humanDate(today)} · Manila`, `<button class="button button-secondary" data-action="refresh" ${locked()}>Refresh</button>${owner()?'<button class="button button-secondary" data-view="newsletter" data-newsletter-tab="campaigns">Create newsletter</button>':''}<a class="button" href="order.html">Open shop ↗</a>`) +
    `<div class="metric-grid">${[
      ['Today’s orders', state.scopedReads?state.reporting.order_summary.today:todayOrders.length, 'Pickup and delivery, active orders'],
      ['Payments to review', state.scopedReads?state.reporting.order_summary.review:reviews.length, 'Proof received · quantities held'],
      ['Upcoming orders', state.scopedReads?state.reporting.order_summary.upcoming:upcoming.length, 'Open orders, including overdue'],
      ['Active products', activeProducts, 'Availability set by product and date']
    ].map(([title, value, note]) => `<div class="panel metric-card"><div class="metric-label">${title}<span aria-hidden="true">↗</span></div><div class="metric-value">${value}</div><div class="metric-note">${note}</div></div>`).join('')}</div>
    ${warnBackup ? `<div class="notice danger" id="backup-warning" role="status"><strong>Order backup needs attention</strong><p>${backup.last_success_at ? 'Last verified copy: ' + esc(dateTime(backup.last_success_at)) : 'The first copy is awaiting verification.'}</p><button type="button" class="button button-secondary" data-view="backup">Open backup</button></div>` : ''}
    ${state.connected?renderAttention(state,{esc,dateTime}):''}
    <section class="panel"><div class="section-heading"><h2>Coming out of the kitchen</h2><button class="button button-quiet" data-action="upcoming">View all →</button></div>${upcoming.length ? orderTable(upcoming.slice(0, 7), true) : empty('Your next bake starts here', 'Scheduled orders will appear here as customers check out. Set up your products and daily quantities to get started.')}</section>
    ${state.settings.paused ? '<p class="notice" style="margin-top:22px">New orders are paused. Existing order links and valid payment-proof uploads remain available.</p>' : ''}
    ${state.connected ? emailStatusCard() : ''}`;
}
function emailStatusCard() {
  const rows = Array.isArray(state.email_status) ? state.email_status : [];
  const counts = rows.reduce((result, row) => { result[row.status] = (result[row.status] || 0) + 1; return result; }, {});
  const problems = rows.filter(row => row.last_error && row.status !== 'sent' && !row.reviewed_at);
  const reviewed = rows.filter(row => row.last_error && row.status !== 'sent' && row.reviewed_at);
  return `<section class="panel" style="margin-top:22px"><div class="section-heading"><h2>Email delivery</h2></div>${rows.length ? `<p class="muted">Latest ${rows.length} notifications: ${Object.entries(counts).map(([status, count]) => `${count} ${label(status).toLowerCase()}`).map(esc).join(' · ')}</p>` : '<p class="muted">No order notifications queued yet. Email sending requires the configured email service and scheduler.</p>'}${problems.map(row => `<div class="notice email-alert ${row.status === 'skipped' ? '' : 'danger'}"><strong>${esc(label(row.event_type))}</strong> · ${esc(state.orders.find(o => o.id === row.order_id)?.reference || 'Order notification')}<p>${esc(row.last_error)}</p><button class="button button-secondary" data-action="review-email-alert" data-id="${esc(row.id)}">Acknowledge &amp; dismiss</button></div>`).join('')}${reviewed.length ? `<details class="email-reviewed"><summary>Reviewed notifications (${reviewed.length})</summary>${reviewed.map(row => `<p><strong>${esc(label(row.event_type))}</strong> · ${esc(label(row.status))}<br>${esc(row.last_error)}</p>`).join('')}</details>` : ''}<p class="help-text no-margin">Queued or pending messages have not been confirmed delivered. A sent status means the email provider accepted the message; check the recipient inbox during acceptance testing.</p></section>`;
}
function filteredOrders() {
  if(state.scopedReads)return state.orders;
  const f = state.filters;
  const query = f.search.toLowerCase();
  return state.orders.filter(o => matchesOrderView(o,state.orderTaskView,manilaDate()) && (!query || `${o.reference} ${o.buyer?.name || ''} ${o.buyer?.email || ''} ${o.buyer?.phone || ''}`.toLowerCase().includes(query)) && (!f.payment || (f.payment === 'under_review' ? needsPaymentReview(o) : o.payment_status === f.payment)) && matchesFulfillmentStatus(o, f.fulfillment) && (!f.date || o.fulfillment_date === f.date) && (!f.method || o.method === f.method) && (!f.refund || Boolean(o.refund_label) === (f.refund === 'yes')) && (!f.upcoming || isUpcomingOrder(o))).sort((a, b) => (state.orderTaskView==='review'||f.payment==='under_review') ? reviewSince(a)-reviewSince(b)||String(b.id).localeCompare(String(a.id)) : f.upcoming ? a.fulfillment_date.localeCompare(b.fulfillment_date) : b.created_at.localeCompare(a.created_at));
}
function orderTable(orders, compact = false) {
  const selectionHeader=compact?'':`<th class="order-select-cell"><input type="checkbox" id="select-print-orders" aria-label="${state.scopedReads?'Select this page for printing':'Select all shown orders for printing'}"></th>`;
  if (!orders.length) return empty('No orders to show', 'Orders matching your filters will appear here.');
  return `<div class="table-wrap"><table class="data-table"><thead><tr>${selectionHeader}<th>Order / customer</th><th>Fulfillment</th><th>Payment</th>${compact ? '' : '<th>Next step</th>'}<th>Total</th></tr></thead><tbody>${orders.map(order => `<tr ${!compact?`data-order-row="${esc(order.id)}" class="${order.id===state.selectedOrderId?'order-selected':''}"`:''}>${compact ? '' : `<td class="order-select-cell"><input type="checkbox" data-print-order="${esc(order.id)}" aria-label="Select ${esc(order.reference)} for printing" ${state.printSelection.has(order.id) ? 'checked' : ''}></td>`}<td><button class="table-link" data-action="open-order" data-id="${esc(order.id)}">${esc(order.reference)}</button><small>${esc(order.buyer?.name || 'Client not recorded')}${order.refund_label ? ' · Refund label' : ''}</small></td><td>${esc(humanDate(order.fulfillment_date))}<small>${esc(order.order_source==='in_person'?'In-person sale':label(order.method))}</small></td><td>${orderPaymentBadges(order)}${needsPaymentReview(order)?`<small>${esc(reviewWait(order))}</small>`:''}</td>${compact ? '' : `<td><span class="order-next-heading">${esc(orderNextStep(order,orderRights()).title)}</span>${badge(fulfillmentStatus(order))}<button type="button" class="table-link order-select-action" data-action="select-order" data-id="${esc(order.id)}" aria-label="Quick actions for ${esc(order.reference)}" aria-controls="order-quick-panel" aria-expanded="${order.id===state.selectedOrderId}">Quick actions →</button></td>`}<td>${money(order.total_cents)}</td></tr>`).join('')}</tbody></table></div>`;
}
function syncOrderPrintSelection() {
  if (state.view !== 'orders') return;
  const shown = new Set(filteredOrders().map(order => order.id));
  if(!state.scopedReads)state.printSelection.forEach(id => { if (!shown.has(id)) state.printSelection.delete(id); });
  const count = state.printSelection.size;
  const all = $('#select-print-orders');
  const pageSelected=[...shown].filter(id=>state.printSelection.has(id)).length;
  if(all){all.checked=shown.size>0&&pageSelected===shown.size;all.indeterminate=pageSelected>0&&pageSelected<shown.size;all.disabled=state.orderPageLoading;}
  $$('[data-print-order]').forEach(box => { box.checked = state.printSelection.has(box.dataset.printOrder); });
  const status = $('#print-selection-count');
  if(status)status.textContent=`${count} selected${state.scopedReads?' across pages':''}`;
  const button = $('[data-action="print-selected-orders"]');
  if (button) { button.disabled = !count || !state.connected || state.orderPageLoading; button.textContent = count ? `Print selected (${count})` : 'Print selected'; }
  const clear = $('[data-action="clear-print-selection"]');
  if (clear) clear.disabled = !count;
}
async function loadPrintOrders(ids) {
  const orders = new Array(ids.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
    while (next < ids.length) {
      const index = next++;
      orders[index] = await api('get_order', { order_id: ids[index] });
    }
  }));
  return orders;
}
function ordersView() {
  if(reviewQueueOnly()){
    const rows=state.orders.filter(o=>needsPaymentReview(o)||needsDeliveryReview(o)).map(o=>`<tr><td><button class="table-link" data-action="open-order" data-id="${esc(o.id)}">${esc(o.reference)}</button><small>${needsDeliveryReview(o)?'Delivery fee':esc(reviewWait(o))}</small></td><td>${money(needsDeliveryReview(o)?o.delivery_charge.fee_cents:o.total_cents)}</td><td><button class="button button-secondary" data-action="open-order" data-id="${esc(o.id)}">Review receipt</button></td></tr>`).join('');
    return heading('Payment review','Check submitted receipts against the amount received.')+
      (rows?`<section class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Amount due</th><th>Receipt</th></tr></thead><tbody>${rows}</tbody></table></div>${orderPagination()}</section>`:empty('No payments to review','New receipts will appear here.'));
  }
  const f = state.filters,shown=filteredOrders();
  if(!shown.some(o=>o.id===state.selectedOrderId))state.selectedOrderId=null;
  return heading('Orders', 'From the first checkout to the final handoff.', `<button class="button button-secondary" data-action="export-orders" ${locked()}>Export CSV</button><button class="button" data-action="refresh" ${locked()}>Refresh orders</button>`) + orderViewTabs() + (state.connected ? '<details class="panel order-checklist-print-panel" id="order-checklists"></details>' : '') + `<div class="orders-dashboard${state.selectedOrderId?' has-order-selection':''}"><section class="panel"><div class="filters"><label>Search<input type="search" id="order-search" data-filter="search" placeholder="Reference, name, email, or phone" value="${esc(f.search)}"></label><label>Payment<select data-filter="payment">${options(PAYMENT, f.payment, 'All payment statuses')}</select></label><label>Fulfillment<select data-filter="fulfillment">${options(FULFILLMENT, f.fulfillment, 'All fulfillment statuses')}</select></label><label>Method<select data-filter="method">${options(['pickup', 'delivery'], f.method, 'Pickup & delivery')}</select></label></div><div class="filter-secondary">${input('filter-date', 'Fulfillment date', f.date, 'date', 'data-filter="date"')}${select('filter-refund', 'Refund label', option('', 'All orders', f.refund) + option('yes', 'With Refund label', f.refund) + option('no', 'Without Refund label', f.refund), 'data-filter="refund"')}<label class="check-field no-margin"><input type="checkbox" data-filter="upcoming" ${f.upcoming ? 'checked' : ''}>Upcoming (including overdue)</label><button class="button button-quiet" data-action="clear-filters">Clear filters</button></div><div class="section-heading"><h2 class="order-view-title">${orderViewTitle()}</h2><p class="muted no-margin" id="order-count">${state.scopedReads?state.orderTotal:filteredOrders().length} orders</p></div><div class="order-print-actions"><p id="print-selection-count" aria-live="polite">0 selected</p><button class="button button-secondary" data-action="print-selected-orders" disabled>Print selected</button><button class="button button-quiet" data-action="clear-print-selection" disabled>Clear selection</button>${state.scopedReads?`<button class="button button-quiet" data-action="select-matching-orders" ${!state.orderTotal?'disabled':''}>Select all ${state.orderTotal} matching orders</button>`:''}</div><div id="order-table">${orderTable(shown)}</div><div id="order-pagination">${orderPagination()}</div></section><aside class="panel order-quick-panel" id="order-quick-panel" aria-label="Selected order" ${state.selectedOrderId?'':'hidden'}>${currentOrderPanel()}</aside></div>`;
}
function orderViewTitle(){return {all:'All orders',review:'Needs review',awaiting_payment:'Awaiting payment',today:'Due today'}[state.orderTaskView]||'All orders';}
function orderViewTabs(){return `<div class="order-view-tabs" role="group" aria-label="Order views">${[['review','Needs review'],['awaiting_payment','Awaiting payment'],['today','Due today'],['all','All orders']].map(([id,title])=>`<button type="button" class="button" data-action="order-view" data-order-view="${id}" aria-pressed="${state.orderTaskView===id}">${title}<span>${state.scopedReads?state.reporting.order_summary[id]:state.orders.filter(o=>matchesOrderView(o,id,manilaDate())).length}</span></button>`).join('')}</div>`;}
function currentOrderPanel(){const order=state.orders.find(o=>o.id===state.selectedOrderId);return order?`<button type="button" class="order-quick-close" data-action="close-quick-order" aria-label="Close quick actions">×</button>${orderQuickPanel(order,{...orderRights(),escapeHtml:esc,money,formatDate:humanDate,locked:!state.connected})}`:'';}
function syncOrderQuickPanel(){
 const panel=$('#order-quick-panel');panel.hidden=!state.selectedOrderId;panel.innerHTML=currentOrderPanel();
 panel.closest('.orders-dashboard').classList.toggle('has-order-selection',!!state.selectedOrderId);
 $$('#order-table [data-order-row]').forEach(row=>{const selected=row.dataset.orderRow===state.selectedOrderId;row.classList.toggle('order-selected',selected);row.querySelector('[data-action="select-order"]').setAttribute('aria-expanded',String(selected));});
}
function closeQuickOrder(){
 const trigger=$(`#order-table [data-action="select-order"][data-id="${CSS.escape(state.selectedOrderId||'')}"]`);
 state.selectedOrderId=null;syncOrderQuickPanel();trigger?.focus({preventScroll:true});
}
function updateOrderResults(){
 const orders=filteredOrders();if(!orders.some(o=>o.id===state.selectedOrderId))state.selectedOrderId=null;
 $('#order-table').innerHTML=orderTable(orders);$('#order-count').textContent=`${state.scopedReads?state.orderTotal:orders.length} orders`;
 if($('#order-pagination'))$('#order-pagination').innerHTML=orderPagination();
 const selectAll=$('[data-action=select-matching-orders]');if(selectAll){selectAll.textContent=`Select all ${state.orderTotal} matching orders`;selectAll.disabled=!state.orderTotal||state.orderPageLoading;}
 syncOrderQuickPanel();syncOrderPrintSelection();
}
function selectQuickOrder(id){
 if(!filteredOrders().some(o=>o.id===id))return;state.selectedOrderId=id;
 syncOrderQuickPanel();
 if(innerWidth<=1250)$('#order-quick-panel').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});
}
function filteredProducts() {
  const { search, status, category } = state.productFilters;
  const query = search.trim().toLowerCase();
  const categoryIds = new Set(state.categories.map(c => c.id));
  return sortProducts(areaProducts(),category).filter(product =>
    (!query || product.name.toLowerCase().includes(query)) &&
    (!status || Boolean(product.kind==='flavor' ? !product.collection_hidden : product.active) === (status === 'active')) &&
    (!category || (category === '__uncategorized__' ? !productCategoryIds(product,areaCategories()).length : productCategoryIds(product,areaCategories()).includes(category)))
  );
}
function productFiltersActive() {
  const f = state.productFilters;
  return Boolean(f.search || f.status || f.category);
}
function productResults(products) {
  if (!areaProducts().length) return `<section class="panel">${empty('Room for something delicious', 'Your ordering catalog starts empty. Add your own products, photos, and prices when you’re ready.', `<button class="button" data-action="new-product" ${owner() ? '' : 'disabled'}>+ Add your first ${productNoun()}</button>`)}</section>`;
  return products.length ? `<div class="product-grid">${products.map(product => `<article class="panel product-card"><div class="product-photo">${safeImage(product.photos?.[0]) ? `<img src="${esc(safeImage(product.photos[0]))}" alt="${esc(product.name)}" loading="lazy">` : '<span aria-hidden="true">♧</span>'}</div><div class="product-card-body"><h3>${esc(product.name)}</h3><p class="muted product-card-category">${esc(state.categories.filter(c=>productCategoryIds(product,state.categories).includes(c.id)).map(c=>c.name).join(' · ') || 'Uncategorized')}</p><div class="product-card-meta"><span class="product-card-note ${product.kind === 'flavor' ? 'product-card-lineup' : 'product-card-inventory'}">${product.kind === 'flavor' ? (product.collection_hidden ? 'Hidden from collection' : menuMonths(state,manilaDate()).filter(month=>menuFor(state,month).flavor_ids.includes(product.id)).map(month=>monthLabel(month)+' lineup').join(' · ') || 'Full collection only') : product.kind === 'custom_box' ? 'Uses flavor-piece inventory' : 'Uses included flavors’ inventory'}</span><span class="product-card-status">${product.kind === 'flavor' ? `<span class="badge product-card-mobile-only">${product.collection_hidden ? 'Hidden' : 'Active'}</span>` : ''}${product.allow_same_day === true ? '<span class="badge">Same-day eligible</span> ' : ''}${product.pickup_only ? '<span class="badge">Pickup only</span> ' : ''}${product.kind==='flavor' ? '' : badge(product.active ? 'shown_in_shop' : 'hidden_from_shop')}</span></div>${product.kind !== 'flavor' ? `<p class="help-text product-production-days">${Number(product.lead_days) || 0} production day${Number(product.lead_days) === 1 ? '' : 's'}</p>` : ''}${product.kind === 'set' && product.box_flavors?.some(id=>state.products.some(f=>f.id===id&&f.deleted_at)) ? '<p class="notice danger">Unavailable · contains a deleted flavor</p>' : ''}<div class="product-card-bottom"><strong class="product-card-price">${money(product.price_cents)}${product.kind === 'flavor' ? ' / piece extra' : ''}</strong><div class="product-card-actions">${owner() ? `<button type="button" class="button button-quiet" data-action="duplicate-product" data-id="${esc(product.id)}" aria-label="Duplicate ${esc(product.name)}" ${ownerLocked()}>Duplicate</button>` : ''}<button class="button button-quiet" data-action="edit-product" data-id="${esc(product.id)}">${owner() ? (product.kind === 'flavor' ? 'Edit flavor' : 'Edit box') : 'View item'} →</button>${owner() ? `<button type="button" class="button button-secondary danger product-card-mobile-only" data-action="delete-product" data-id="${esc(product.id)}" aria-label="Delete ${esc(product.name)}" ${ownerLocked()}>Delete</button>` : ''}</div></div></div></article>`).join('')}</div>` : `<section class="panel">${empty('No matching products', 'Try another product name, status, or category, or clear the filters.')}</section>`;
}
function updateProductResults() {
  const products = filteredProducts();
  $('#product-results').innerHTML = productResults(products);
  $('#product-count').textContent = `Showing ${products.length} of ${areaProducts().length} ${productNoun(areaProducts().length !== 1)}`;
  $('[data-action="clear-product-filters"]').disabled = !productFiltersActive();
}
function productsView() {
  const f = state.productFilters;
  if (f.category && f.category !== '__uncategorized__' && !state.categories.some(c => c.id === f.category)) f.category = '';
  const products = filteredProducts();
  return heading(state.view === 'flavors' ? 'Flavors' : 'Boxes & sets', state.view === 'flavors' ? 'Flavor photos and per-piece surcharges. Choose monthly availability in Flavor menus.' : 'Fixed sets and custom boxes, each beautifully boxed.', `<button class="button button-secondary" data-action="categories">Arrange categories</button><button class="button button-secondary" data-action="reorder-products" ${ownerLocked()}>Arrange ${productNoun(true)}</button><button class="button" data-action="new-product" ${owner() ? '' : 'disabled'}>+ Add ${productNoun()}</button>`) + readonly() +
    `<div class="product-filters" role="search" aria-label="Filter products"><label class="field product-search">Search products<input id="product-search" type="search" data-product-filter="search" placeholder="Search by product name" value="${esc(f.search)}" aria-controls="product-results" autocomplete="off"></label>${select('product-status', 'Status', option('', 'All statuses', f.status) + option('active', state.view==='flavors'?'Visible in collection':'Shown in shop', f.status) + option('hidden', state.view==='flavors'?'Hidden from collection':'Hidden', f.status), 'data-product-filter="status" aria-controls="product-results"')}${select('product-category', 'Category', option('', 'All categories', f.category) + areaCategories().map(c => option(c.id, c.name, f.category)).join('') + option('__uncategorized__', 'Uncategorized', f.category), 'data-product-filter="category" aria-controls="product-results"')}</div>` +
    `<div class="product-filter-summary"><p class="muted no-margin" id="product-count" role="status">Showing ${products.length} of ${areaProducts().length} ${productNoun(areaProducts().length !== 1)}</p><button type="button" class="button button-quiet" data-action="clear-product-filters" ${productFiltersActive() ? '' : 'disabled'}>Clear filters</button></div><div id="product-results">${productResults(products)}</div>`;
}
const monthlyBoxDefault = () => state.box_defaults?.[state.inventoryMonth + '-01'] ?? null;
function inventoryView() {
  const months=menuMonths(state,manilaDate());
  if (!months.some(m=>m.startsWith(state.inventoryMonth))) {state.inventoryMonth=months[0].slice(0,7);state.inventoryDates=[];state.inventoryDrafts={};}
  const days=calendarMonthDays(state.inventoryMonth).filter(d=>d && d>=manilaDate()), first=days[0],last=days.at(-1);
  return heading('Daily quantities', 'Set the total boxes and individual flavor pieces available for each fulfillment date.') + `<section class="panel quantity-month-tools">${select('inventory_month','Monthly lineup',months.map(m=>option(m.slice(0,7),monthLabel(m)+(menuFor(state,m).published?'':' · Hidden / preparation only'),state.inventoryMonth)).join(''),'id="inventory-month"')}<button type="button" class="button button-secondary" data-action="inventory-whole-month" ${locked()}>Select whole month</button><div class="quantity-range">${input('quantity_from','From',first,'date',`min="${first}" max="${last}"`)}${input('quantity_to','To',last,'date',`min="${first}" max="${last}"`)}<button type="button" class="button button-secondary" data-action="inventory-range" ${locked()}>Select date range</button></div><p>Selections stay within this month. Past dates are excluded. Save quantities to apply your edits.</p></section>` +
    `<section class="panel quantity-default-panel"><h2>Automatic daily stock</h2>
    <form data-form="monthly-box-default" data-month="${state.inventoryMonth}-01">${formError}<div><h3>Boxes per day · ${monthLabel(state.inventoryMonth+'-01')}</h3><p>Each date starts with this many boxes across website and POS direct orders. You can set a different limit for an individual date below. Leave blank for no box limit.</p></div><div class="quantity-default-controls">${input('monthly_box_default','Default boxes per day',monthlyBoxDefault() ?? '','number','min="0" max="1000000" step="1" inputmode="numeric" placeholder="No limit" '+ownerLocked())}<button type="submit" class="button button-secondary" ${ownerLocked()}>Save box default</button></div></form>
    <form data-form="inventory-default">${formError}<div><h3>Pieces per flavor</h3><p>This default applies to each flavor on unconfigured dates in this month’s and next month’s lineups. Ordered pieces count toward the total.</p></div><div class="quantity-default-controls">${input('inventory_default','Default pieces per flavor',state.inventory_default ?? 0,'number','required min="0" max="1000000" step="1" inputmode="numeric" '+ownerLocked())}<button type="submit" class="button button-secondary" ${ownerLocked()}>Save default</button></div></form></section>` +
    `<form data-form="inventory">${formError}${select('quantity_mode','How to apply quantities',option('replace','Replace quantities on selected dates',state.quantityMode)+option('fill_unconfigured','Fill only unconfigured dates',state.quantityMode),'id="quantity-mode"')}<div class="quantity-layout"><aside class="panel quantity-calendar">${dateCalendar('inventory_dates', 'Select dates', state.inventoryDates, 'Choose one or more fulfillment dates.', manilaDate(), !state.connected, { saveLabel: 'Save quantities', selectionLabel: 'Apply quantities to these dates', minDate: manilaDate(), fixedMonth: state.inventoryMonth })}<p class="quantity-explainer">Only this month’s lineup is shown. Fixed sets and custom boxes share these piece quantities. Saving stock never reopens a closed shop or fulfillment date.</p></aside><section class="panel quantity-products"><div id="daily-box-limit">${boxLimitFields()}</div><div class="quantity-products-heading"><div><h2>Flavor quantities</h2><p>Automatic starting total: ${Number(state.inventory_default ?? 0)} pieces per flavor / day</p></div><span>${stockProducts().length} stock items</span></div><p class="quantity-help">Totals include quantities already ordered. Removing a flavor from its lineup clears unsold stock; adding it back uses your automatic daily stock. Hidden lineups remain closed to customer orders.</p><div class="quantity-bulk"><div>${input('bulk_quantity','Set all flavors to','', 'number','min="0" max="1000000" step="1" inputmode="numeric" placeholder="Total" '+locked())}<button type="button" class="button button-secondary" data-action="bulk-quantities" ${locked()}>Apply to all flavors</button></div><p>Applies to every flavor below on your selected dates. Review the totals, then click Save quantities.</p></div><div id="quantity-products">${inventoryProducts()}</div><div class="quantity-save"><p id="quantity-save-summary" aria-live="polite">${inventorySaveSummary()}</p><button type="button" class="button button-secondary" data-action="reset-quantities">Reset edits</button><button type="submit" class="button" ${locked()}>Save quantities</button></div></section></div></form>`;
}
function boxLimitFields() {
  const selection = boxLimitSelection(state.inventoryDates, state.daily_box_limits, state.inventoryDrafts, monthlyBoxDefault(), state.quantityMode);
  const disabled = !state.connected || !state.inventoryDates.length ? 'disabled' : '';
  return `<h2>Daily box limit</h2><p>Website and POS direct orders share this total. Pop-up sales use their own stock.</p>
    <label for="daily-box-capacity">Maximum boxes per date</label>
    <div class="quantity-input-row"><input id="daily-box-capacity" data-quantity-id="${boxLimitKey}" type="number" min="0" max="1000000" step="1" inputmode="numeric" value="${esc(selection.value)}" placeholder="${selection.mixed ? 'Mixed' : 'No limit'}" aria-describedby="box-limit-status" ${disabled}>
    <button type="button" class="button button-quiet" data-action="unlimit-quantity" data-id="${boxLimitKey}" aria-label="Remove daily box limit" ${disabled}>No limit</button></div>
    <small id="box-limit-status" aria-live="polite">${esc(selection.status)}</small>
    <button type="button" class="button button-quiet" data-action="inherit-box-limit" ${state.quantityMode === 'fill_unconfigured' ? 'disabled' : disabled}>Use monthly default</button>`;
}
function inventorySaveSummary() {
  const dates = state.inventoryDates.length;
  const count = Object.keys(state.inventoryDrafts).filter(id => id !== boxLimitKey).length;
  const changes = [Object.hasOwn(state.inventoryDrafts, boxLimitKey) && 'Daily box limit', count && `${count} edited product${count === 1 ? '' : 's'}`].filter(Boolean);
  if (changes.length && state.quantityMode === 'fill_unconfigured') return 'Only unconfigured quantities on selected dates will change.';
  return changes.length ? `${changes.join(' and ')} will apply to ${dates} selected date${dates === 1 ? '' : 's'}.` : dates ? `${dates} date${dates === 1 ? '' : 's'} selected. Saved limits are shown; mixed limits stay unchanged until edited.` : 'Select at least one date to begin.';
}
function inventoryProducts() {
  const rows = products => products.map(product => {
    const value = quantitySelection(product.id, state.inventoryDates, state.inventory, state.inventoryDrafts, state.quantityMode);
    const id = `quantity-${product.id}`, disabled = !state.connected || !state.inventoryDates.length;
    const photo = safeImage(product.photos?.[0]);
    return `<div class="quantity-product" data-quantity-product="${esc(product.id)}"><div class="quantity-photo">${photo ? `<img src="${esc(photo)}" alt="" loading="lazy">` : '<span>No photo</span>'}</div><div class="quantity-product-name"><label for="${esc(id)}">${esc(product.name)}</label><small>${product.kind === 'flavor' ? 'Individual pieces' : 'Boxes / sets'}</small>${product.active ? '' : `<span class="quantity-hidden">Hidden from menu</span>`}</div><div class="quantity-control-field"><label class="sr-only" for="${esc(id)}">${esc(product.name)} total quantity per date</label><div class="quantity-input-row"><input id="${esc(id)}" data-quantity-id="${esc(product.id)}" data-quantity-stepper type="number" min="0" max="1000000" step="1" inputmode="numeric" value="${esc(value.value)}" placeholder="${value.mixed ? 'Mixed' : 'No limit'}" aria-describedby="${esc(id)}-status" ${disabled ? 'disabled' : ''}><button type="button" class="button button-quiet" data-action="unlimit-quantity" data-id="${esc(product.id)}" aria-label="Remove limit for ${esc(product.name)}" ${disabled ? 'disabled' : ''}>No limit</button></div><small id="${esc(id)}-status" data-quantity-status>${esc(quantityStatus(value, state.inventoryDates))}</small></div></div>`;
  }).join('');
  return stockProducts().length ? rows(stockProducts()) : empty('No flavors in this lineup', 'Assign flavors to this month in Flavor menus before setting quantities.');
}
function updateInventoryProducts() {
  $('#daily-box-limit').innerHTML = boxLimitFields();
  $('#quantity-products').innerHTML = inventoryProducts();
  $('#quantity-save-summary').textContent = inventorySaveSummary();
}
function promoStatus(promo, now = Date.now()) {
  const expires = Date.parse(promo.expires_at);
  if (Number.isFinite(expires) && expires <= now) return 'expired';
  return promo.active ? 'active' : 'inactive';
}
function syncPromoStatuses() {
  clearTimeout(promoStatusTimer);
  promoStatusTimer = null;
  if (state.view !== 'promos' || document.hidden) return;
  const results = $('#promo-results');
  if (!results) return;
  const now = Date.now();
  results.innerHTML = promoResults(now);
  const nextExpiry = state.promos.reduce((next, promo) => {
    const expires = Date.parse(promo.expires_at);
    return expires > now ? Math.min(next, expires) : next;
  }, Infinity);
  if (Number.isFinite(nextExpiry)) promoStatusTimer = setTimeout(syncPromoStatuses, Math.min(nextExpiry - now, 2147483647));
}
function promoUsage(promo) {
  const counts = [promo.usage_count, promo.redeemed_count, promo.reserved_count];
  if (!counts.every(value => Number.isSafeInteger(value) && value >= 0)) return '<span class="muted">Usage unavailable</span>';
  return `<strong>${promo.usage_count} / ${promo.global_limit}</strong><small>${promo.redeemed_count} paid · ${promo.reserved_count} reserved</small>`;
}
function filteredPromos(now = Date.now()) {
  const search=state.promoSearch.trim().toLocaleLowerCase();
  return state.promos.filter(promo => (!state.promoFilter || promoStatus(promo, now) === state.promoFilter)&&(!search||promo.code.toLocaleLowerCase().includes(search)));
}
function promoResults(now = Date.now()) {
  const promos = filteredPromos(now);
  return `<p class="muted" role="status">Showing ${promos.length} of ${state.promos.length} promo codes</p><section class="panel">${promos.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Code</th><th>Discount</th><th>Minimum products</th><th>Uses / total limit</th><th>Per account</th><th>Expires · Manila</th><th>Status</th><th></th></tr></thead><tbody>${promos.map(promo => `<tr><td><strong>${esc(promo.code)}</strong></td><td>${promo.kind === 'percent' ? `${promo.value}%` : money(promo.value)}${promo.cap_cents && promo.kind === 'percent' ? `<small>Up to ${money(promo.cap_cents)}</small>` : ''}</td><td>${money(promo.min_subtotal_cents)}</td><td>${promoUsage(promo)}</td><td>${promo.per_account_limit} uses</td><td>${esc(dateTime(promo.expires_at))}</td><td>${badge(promoStatus(promo, now))}</td><td><div class="row-actions"><button class="table-link" data-action="edit-promo" data-id="${esc(promo.id)}">Edit</button><button type="button" class="table-link" data-action="delete-promo" data-id="${esc(promo.id)}" aria-label="Delete promo ${esc(promo.code)}" ${ownerLocked()}>Delete</button></div></td></tr>`).join('')}</tbody></table></div>` : empty(state.promos.length ? 'No matching promo codes' : 'A thoughtful extra, when you’re ready', state.promos.length ? 'Try another code or status to see your other promo codes.' : 'Create percentage or fixed-amount discounts with minimum spend and usage limits.')}</section>`;
}
function promosView() {
  return heading('A little treat', 'Promo codes for customers with verified email accounts.', `<button class="button" data-action="new-promo" ${owner() ? '' : 'disabled'}>+ Create promo code</button>`) + readonly() +
    `<h2 class="regular-promo-heading">Regular promo codes</h2><div class="filter-secondary regular-promo-filters">${input('promo-search', 'Search codes', state.promoSearch, 'search', 'id="promo-search" placeholder="Search regular codes" aria-controls="promo-results"')}${select('promo-status-filter', 'Status', option('', 'All promo codes', state.promoFilter) + option('active', 'Active', state.promoFilter) + option('expired', 'Expired', state.promoFilter) + option('inactive', 'Inactive', state.promoFilter), 'id="promo-status-filter" aria-controls="promo-results" aria-describedby="promo-filter-help"')}<p id="promo-filter-help" class="muted">Inactive codes have not expired, but are disabled or not yet activated.</p></div><div id="promo-results">${promoResults()}</div><p class="muted">Discounts apply to products and option surcharges. Delivery fees are excluded. Paid and reserved uses both count toward the total limit. Reservations include orders awaiting payment or payment review; expired, rejected or cancelled unpaid orders release them. Paid cancellations and refunds remain counted.</p>${owner()?`<div class="newsletter-promo-section">${newsletterOffers.render()}</div>`:''}`;
}
function deletePromoDialog(id) {
  const promo = state.promos.find(item => item.id === id);
  if (!promo) throw new Error('Promo code not found. Refresh the dashboard and try again.');
  showDialog('Delete promo code', `<form data-form="delete-promo" data-id="${esc(id)}">${formError}<p>Delete <strong>${esc(promo.code)}</strong>?</p><p class="muted">This removes the code from your promo list and stops new uses. Existing order discounts and usage history are kept.</p><p class="notice">This cannot be undone from the dashboard. The code name cannot be reused. To stop it temporarily, edit the code and turn off “Make this code active” instead.</p><div class="dialog-actions"><button type="button" class="button button-secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button button-danger" ${ownerLocked()}>Delete promo code</button></div></form>`);
}
function weekdayFields(name, title, values) {
  return `<h3>${esc(title)}</h3><div class="weekday-options">${DAYS.map((day, i) => `<label><input name="${name}" type="checkbox" value="${i}" ${(values ?? [0, 1, 2, 3, 4, 5, 6]).includes(i) ? 'checked' : ''}>${day}</label>`).join('')}</div>`;
}
function settingsView() {
  const s = state.settings;
  return heading('Shop settings', 'The practical details behind every happy order.') + readonly() + `<form data-form="settings" data-edit-revision="${editRevision(s)}" class="shop-settings">${formError}<div class="settings-grid"><section class="panel"><h2>Your business</h2>${input('shop_name', 'Shop name', s.shop_name || 'Elio Basque Cheesecake', 'text', 'required maxlength="120"')}${input('contact_email', 'Contact email', s.contact_email, 'email', 'required')}${input('contact_phone', 'Contact number', s.contact_phone, 'tel', 'required maxlength="40"')}${input('site_url', 'Ordering website URL', s.site_url || '', 'url', 'placeholder="https://your-preview.example"', 'Use the preview URL during testing. Order emails link to this site.')}</section><section class="panel"><h2>Pickup</h2>${textarea('pickup_address', 'Pickup address', s.pickup_address, '', 'required')}${input('pickup_hours', 'Opening hours', s.pickup_hours, 'text', 'placeholder="Enter your actual pickup hours"')}${textarea('pickup_instructions', 'Pickup instructions', s.pickup_instructions)}</section>${renderPaymentEditor(s,{esc,disabled:Boolean(ownerLocked())})}<section class="panel full-span"><h2>Delivery & reminders</h2><div class="settings-columns"><div>${input('delivery_window', 'Delivery window', s.delivery_window || '', 'text', 'required') }<p class="help-text">Customers choose a date only. Arrival may be anytime in this window; morning courier booking is not a promised morning arrival.</p></div><div>${input('reminder_time', 'Fulfillment-day reminder time · Manila', s.reminder_time || '08:00', 'time', 'required')}${check('reminders_enabled', 'Send reminders for active paid orders due that day', s.reminders_enabled)}<p class="help-text">Requires a configured email service and scheduler. Saved settings alone do not confirm email delivery.</p></div></div></section><section class="panel full-span"><h2>Production schedule</h2><div class="settings-columns"><div>${weekdayFields('production_weekdays', 'Production weekdays', s.production_weekdays)}${input('cutoff_time', 'Optional order cutoff · Manila', s.cutoff_time || '', 'time', '', 'Before the cutoff, today counts if it is an eligible production day. At or after the cutoff, counting starts tomorrow. Leave blank to always start counting tomorrow.')}<p class="help-text">The fulfillment day does not count as a production day. With a 12 PM cutoff and all production days open: a two-day product ordered on September 19 before noon is ready September 21; at or after noon, September 22. Excluded production dates are skipped.</p></div><div>${dateCalendar('nonproduction_dates', 'Additional non-production dates', s.nonproduction_dates, 'These dates do not count toward product lead times. They do not close pickup or delivery bookings.', manilaDate(), Boolean(ownerLocked()), { mode: 'closures' })}</div></div></section><section class="panel full-span"><h2>Fulfillment availability</h2>${weekdayFields('fulfillment_weekdays', 'Pickup & delivery weekdays', s.fulfillment_weekdays)}<div class="settings-columns"><div>${dateCalendar('blocked_dates', 'Dates closed to new fulfillment bookings', s.blocked_dates, 'No new pickup or delivery bookings on these dates. Existing bookings stay intact. These dates can still be production days.', manilaDate(), Boolean(ownerLocked()), { mode: 'closures' })}</div><div>${dateCalendar('delivery_blocked_dates', 'Dates closed to new delivery bookings', s.delivery_blocked_dates, 'Delivery is unavailable on these dates. Pickup remains available unless also closed above. Existing bookings stay intact.', manilaDate(), Boolean(ownerLocked()), { mode: 'closures' })}</div></div></section><section class="panel full-span"><h2>Ordering status</h2>${check('paused', 'Pause new orders', s.paused !== false)}${textarea('pause_message', 'Message while orders are paused', s.pause_message || '', 'Existing order access and eligible proof uploads stay available.')}</section></div><div class="dialog-actions settings-save"><button class="button" ${ownerLocked()} type="submit">Save shop settings</button></div></form><section class="panel settings-zones"><div class="section-heading"><h2>Delivery zones</h2><button class="button button-secondary" data-action="new-zone" ${owner() ? '' : 'disabled'}>+ Add zone</button></div>${state.zones.length ? state.zones.map(zone => `<div class="zone-card"><div class="section-heading no-margin"><strong>${esc(zone.name)} · ${money(zone.fee_cents)}</strong><span>${badge(zone.active ? 'active' : 'inactive')} <button class="button button-quiet" data-action="edit-zone" data-id="${esc(zone.id)}">Edit</button></span></div><p>${esc(zone.localities.join(' · '))}</p>${zone.description ? `<p class="zone-description">${esc(zone.description)}</p>` : ''}</div>`).join('') : empty('Define where you deliver', 'Add specific city / barangay combinations and their fixed fees. Checkout blocks addresses outside your active covered locations.')}</section>`;
}
function teamView() {
  return heading('Your kitchen team','Choose the tools each person can use.') + readonly() +
    teamPanel(state.staff,{esc,badge,input,select,option,formError,disabled:ownerLocked()});
}

function openProduct(id) {
  catalogDraft.clear();
  productCopy = null;
  productDraft = clone(state.products.find(p => p.id === id) || { kind: state.view === 'flavors' ? 'flavor' : 'set', box_flavors: [], price_confirmed: false, in_rotation: true, name: '', description: '', category_id: '', price_cents: 0, min_quantity: 1, lead_days: 1, active: false, pickup_only: false, allow_same_day: false, photos: [], option_groups: [], sort_order: 0 });
  renderProductDialog();
}
function duplicateProduct(id) {
  catalogDraft.clear();
  if (!owner() || !state.connected) return;
  const source = state.products.find(p => p.id === id && !p.deleted_at);
  if (!source) return;
  // Copy editable catalog details only. Identity, stock, menus and history belong to the original.
  const fields = ['kind','description','box_details','care_instructions','category_id','category_ids','price_cents','min_quantity','minimum_order_unit','lead_days','pickup_only','allow_same_day','photos','box_questions','box_flavors','tagline','collection_details','texture_video_path','label'];
  productDraft = clone(Object.fromEntries(fields.filter(key => source[key] !== undefined).map(key => [key,source[key]])));
  const names = new Set(state.products.map(p => p.name.toLocaleLowerCase()));
  let name, number = 1;
  do { const suffix = number === 1 ? ' (copy)' : ` (copy ${number})`; name = source.name.slice(0,160-suffix.length).trimEnd()+suffix; number++; } while (names.has(name.toLocaleLowerCase()));
  Object.assign(productDraft, { name, active: false, collection_hidden: source.kind === 'flavor', price_confirmed: true, in_rotation: source.kind === 'flavor', sort_order: Math.max(0,...areaProducts().map(p => Number(p.sort_order)||0))+1 });
  if (source.kind === 'flavor') productDraft.tagline ??= window.ELIO_CONTENT?.flavors.find(f => f.id === source.slug)?.line ?? '';
  productCopy = { id: crypto.randomUUID(), name: source.name };
  renderProductDialog();
}
function captureProduct() {
  const form = $('[data-form="product"]');
  if (!form) return;
  Object.assign(productDraft, { kind: fieldValue(form, 'kind') || productDraft.kind, price_confirmed: true, in_rotation: productDraft.kind==='flavor' ? true : productDraft.in_rotation, name: fieldValue(form, 'name'), description: fieldValue(form, 'description'), category_ids: $$('[name=category_ids]:checked',form).map(el=>el.value), category_id: $('[name=category_ids]:checked',form)?.value || null, price_cents: cents(fieldValue(form, 'price')), min_quantity: Number(fieldValue(form, 'min_quantity')), lead_days: Number(fieldValue(form, 'lead_days')), active: productDraft.kind==='flavor' ? !productDraft.collection_hidden : fieldChecked(form, 'active'), pickup_only: fieldChecked(form, 'pickup_only'), allow_same_day: fieldChecked(form, 'allow_same_day'), label: productLabelSettings({ enabled: fieldChecked(form, 'label_enabled'), text: fieldValue(form, 'label_text'), color: fieldValue(form, 'label_color') }) });
  if (form.elements.collection_hidden) {
    productDraft.collection_hidden = form.elements.collection_hidden.checked;
    productDraft.active = !productDraft.collection_hidden;
  }
  if (productDraft.kind !== 'flavor') {
    productDraft.box_details = fieldValue(form, 'box_details').trim();
    productDraft.care_instructions = fieldValue(form, 'care_instructions').trim();
    productDraft.minimum_order_unit = fieldValue(form, 'minimum_order_unit').trim() || 'box';
    for (const [gi, question] of (productDraft.box_questions || []).entries()) {
      if (question.id === INSULATED_BAG_QUESTION_ID) {
        productDraft.box_questions[gi] = insulatedBagQuestion(cents(fieldValue(form, 'insulated_price_' + gi)));
        continue;
      }
      question.label = fieldValue(form, 'group_label_' + gi).trim();
      for (const [ci, choice] of question.choices.entries()) {
        choice.label = fieldValue(form, `choice_label_${gi}_${ci}`).trim();
        choice.surcharge_cents = cents(fieldValue(form, `choice_price_${gi}_${ci}`));
      }
    }
  }
  if (productDraft.kind === 'set') productDraft.box_flavors = $$('[data-box-flavor]', form).map(select => select.value).filter(Boolean);
  if (productDraft.kind === 'flavor') Object.assign(productDraft, { tagline: fieldValue(form,'tagline'), collection_details: readFlavorDetails(form), texture_video_path: fieldValue(form,'texture_video_path') || null, min_quantity: 1, lead_days: 0, pickup_only: false, allow_same_day: false });
  productDraft.option_groups = [];
}
function boxQuestionFields(questions) {
  return questions.map((question, gi) => {
    if (question.id === INSULATED_BAG_QUESTION_ID) return `<fieldset class="option-group">
      <legend>Insulated bag with ice</legend>
      <p class="muted">Customers choose Yes or No.</p>
      ${input('insulated_price_' + gi, 'Extra price for Yes · PHP', amount(question.choices.find(choice => choice.id === 'yes')?.surcharge_cents), 'number', 'min="0" max="1000000" step="0.01"')}
      <button type="button" class="button button-quiet" data-action="remove-group" data-index="${gi}">Remove insulated bag preset</button>
    </fieldset>`;
    return `<fieldset class="option-group">
    <legend>Question ${gi + 1}</legend>
    ${input('group_label_' + gi, 'Question', question.label, 'text', 'required maxlength="160" placeholder="What packaging would you like?"')}
    ${question.choices.map((choice, ci) => `<div class="field-row">
      ${input(`choice_label_${gi}_${ci}`, 'Choice ' + (ci + 1), choice.label, 'text', 'required maxlength="240"')}
      ${input(`choice_price_${gi}_${ci}`, 'Extra price per box · PHP', amount(choice.surcharge_cents), 'number', 'min="0" max="1000000" step="0.01"')}
      <button type="button" class="button button-quiet" data-action="remove-choice" data-group="${gi}" data-index="${ci}" aria-label="Remove choice ${ci + 1} from question ${gi + 1}">Remove choice</button>
    </div>`).join('')}
    <div class="row-actions"><button type="button" class="button button-secondary" data-action="add-choice" data-index="${gi}">+ Add choice</button>
    <button type="button" class="button button-quiet" data-action="remove-group" data-index="${gi}">Remove question</button></div>
    </fieldset>`;
  }).join('');
}
function refreshBoxQuestions(focus) {
  $('[data-box-questions]').innerHTML = boxQuestionFields(productDraft.box_questions);
  $('[data-action="add-insulated-bag"]').disabled = productDraft.box_questions.some(question => question.id === INSULATED_BAG_QUESTION_ID);
  $(focus)?.focus();
  catalogDraft.sync();
}
function productLabelEditor(value) {
  const saved = productLabelSettings(value);
  return `<div class="subsection product-label-editor"><h3>Product label</h3><p class="muted">An optional badge on this product’s shop photo. For example: Best seller, New, or Make it yours.</p>${check('label_enabled', 'Show product label', saved.enabled, ownerLocked())}<div class="field-row">${input('label_text', 'Label text', saved.text, 'text', `maxlength="${MAX_LABEL_LENGTH}" placeholder="e.g. Best seller"`, `Up to ${MAX_LABEL_LENGTH} characters.`)}${input('label_color', 'Label color', saved.color, 'color', '', 'Text automatically uses black or white for readability.')}</div><div class="product-label-preview"><span class="muted">Preview</span><span class="product-label" data-label-preview></span><span class="muted" data-label-empty>No label will appear on this product.</span></div></div>`;
}
function updateProductLabelPreview() {
  const form = $('[data-form="product"]');
  const enabled = fieldChecked(form, 'label_enabled');
  const text = form.elements.namedItem('label_text');
  const color = form.elements.namedItem('label_color');
  text.disabled = color.disabled = !enabled || Boolean(ownerLocked());
  text.required = enabled;
  text.setCustomValidity(enabled && !text.value.trim() ? 'Enter text for your product label, or turn the label off.' : '');
  const saved = productLabelSettings({ enabled, text: text.value, color: color.value });
  const preview = $('[data-label-preview]', form);
  preview.hidden = !enabled;
  preview.textContent = saved.text || 'Your label';
  preview.style.backgroundColor = saved.color;
  preview.style.color = labelTextColor(saved.color);
  $('[data-label-empty]', form).hidden = enabled;
}
function canReorderPhotos() {
  const form = $('[data-form="product"]');
  return Boolean(form && !ownerLocked() && !$('button[type="submit"]', form).disabled && form.dataset.busy !== 'true');
}
function bindPhotoOrder() {
  clearPhotoDrag();
  clearPhotoDrag = bindProductPhotoOrder($('#product-photo-order .photo-list'), {
    canMove: canReorderPhotos,
    onMove(from, to) {
      if (!canReorderPhotos() || from === to) return;
      const [photo] = productDraft.photos.splice(from, 1);
      productDraft.photos.splice(to, 0, photo);
      $('#product-photo-order').innerHTML = renderProductPhotos(productDraft.photos, { escapeHtml: esc, safeImage, disabled: false });
      bindPhotoOrder();catalogDraft.sync();
      $('#photo-order-status').textContent = `Photo moved to position ${to + 1} of ${productDraft.photos.length}.${to === 0 ? ' This is the menu cover.' : ''}`;
      $(`[data-photo-move="${to}"]`).focus({ preventScroll: true });
    },
  });
}
function updateProductPhotos() {
  // Keep the form and its focus intact; only the thumbnail list needs repainting.
  const anchor = $('#product-photos'), before = anchor?.getBoundingClientRect().top;
  clearPhotoDrag();
  $('#product-photo-order').innerHTML = renderProductPhotos(productDraft.photos, { escapeHtml: esc, safeImage, disabled: Boolean(ownerLocked()) });
  bindPhotoOrder();catalogDraft.sync();
  if (anchor && Number.isFinite(before)) modal.scrollTop += anchor.getBoundingClientRect().top - before;
  $('#photo-order-status').textContent = `${productDraft.photos.length} photo${productDraft.photos.length === 1 ? '' : 's'}. Save the item to keep your changes.`;
}
function renderProductDialog() {
  const p = productDraft;
  const kind = p.kind || 'set';
  const flavor = kind === 'flavor';
  const info = flavor ? null : boxInformation(p);
  const draftPublication = Boolean(productCopy || (p.id && (flavor ? p.collection_hidden : !p.active)));
  const editingFlavor = flavor && p.id && !productCopy;
  const names = { flavor: 'flavor', set: 'fixed box', custom_box: 'custom box' };
  const boxChoices = state.products.filter(item => item.kind === 'flavor' && !item.deleted_at);
  const savedFlavor = value => boxChoices.find(item => item.id === value || item.slug === value)?.id || '';
  showDialog(productCopy ? 'Duplicate ' + names[kind] : p.id ? 'Edit ' + p.name : 'Add ' + names[kind], `<form data-form="product" ${draftPublication ? 'data-product-publication="true"' : ''}>${formError}
    ${draftPublication && !editingFlavor ? `<p class="notice">${productCopy ? `Copy of <strong>${esc(productCopy.name)}</strong>. ` : ''}Save a draft to keep this item hidden, or publish when it is ready.${flavor ? ' Publishing adds it to the full collection. Choose its monthly lineups separately in Flavor menus.' : ''}</p>` : ''}
    ${flavor ? '<input type="hidden" name="kind" value="flavor">' : select('kind', 'Box type', option('set', 'Fixed box / set', kind) + option('custom_box', 'Custom box of three', kind), p.id ? 'disabled' : '')}
    ${input('name', flavor ? 'Flavor name' : 'Box name', p.name, 'text', 'required maxlength="160"')}
    ${flavor ? input('tagline', 'Tagline', p.tagline ?? window.ELIO_CONTENT?.flavors.find(f=>f.id===p.slug)?.line ?? '', 'text', 'maxlength="100"', 'For example: Classic and creamy. Shown on the flavor card and popup.') : ''}
    ${textarea('description', flavor ? 'Brief description' : 'Description', p.description, 'Describe the flavor or what makes this box special.', 'maxlength="6000"')}
    ${info ? `<section class="subsection"><h3>Shop popup details</h3><p class="help-text">Clear a field to hide that section in this box’s shop popup.</p>
      ${textarea('box_details', 'What’s in the box', info.box_details, '', 'rows="4" maxlength="6000" ' + ownerLocked())}
      ${textarea('care_instructions', 'Care & serving', info.care_instructions, '', 'rows="3" maxlength="6000" ' + ownerLocked())}</section>` : ''}
    <div class="field-row">${input('price', flavor ? 'Surcharge per piece · PHP' : kind === 'set' ? 'Fixed price per box · PHP' : 'Base price per box · PHP', amount(p.price_cents), 'number', 'required min="0" max="1000000" step="0.01"', flavor ? 'Use 0 for flavors included in the base box price.' : kind === 'set' ? 'The full set price. Flavor surcharges apply only to custom boxes.' : '')}</div>
    ${flavor && !productCopy ? `<section class="subsection"><h3>Visibility</h3>${check('collection_hidden', 'Hide flavor', p.collection_hidden === true, ownerLocked())}<p class="help-text">Hiding removes this flavor from all public collections and monthly lineups. To offer it again, unhide it and add it to a lineup.</p></section>` : ''}
    ${flavor || draftPublication ? '' : check('active', 'Show this product in shop', p.active)}
    ${kind === 'set' ? `<section class="subsection"><h3>Inside this box</h3><p class="muted">Choose a flavor for each of the three pieces. Repeats are welcome. Each box uses these flavors’ stock. If any required flavor is unavailable, the set is sold out.</p><div class="field-row three">${[0,1,2].map(i => select('box_flavor_' + i, 'Cheesecake ' + (i + 1), option('', 'Choose a flavor', savedFlavor(p.box_flavors?.[i])) + boxChoices.map(f => option(f.id, f.name, savedFlavor(p.box_flavors?.[i]))).join(''), 'data-box-flavor required')).join('')}</div></section>` : ''}
    ${kind === 'custom_box' ? '<p class="notice">Customers choose exactly three pieces. Each flavor adds its own surcharge and uses its own daily stock. Manage those choices in Flavors.</p>' : ''}
    ${flavor ? '<p class="notice">Inventory is counted in individual pieces and shared across all boxes. Set a quantity for each date in Daily quantities. Unavailable flavors also make their fixed sets unavailable.</p>' : `<section class="subsection"><h3>Ordering & fulfillment</h3><div class="field-row">${input('min_quantity', 'Minimum quantity per order', p.min_quantity || 1, 'number', 'required min="1" max="9999" step="1"')}${input('minimum_order_unit', 'Minimum order label', p.minimum_order_unit || 'box', 'text', 'maxlength="40"', 'Shown after a minimum of 2 or more. Use box for “boxes”, or enter your wording, such as “trays”.')}</div><div class="field-row">${input('lead_days', 'Full production days', p.lead_days || 0, 'number', 'required min="0" max="365" step="1"')}</div>${check('pickup_only', 'Pickup only', p.pickup_only === true)}${check('allow_same_day', 'Allow same-day orders (requires 0 production days)', p.allow_same_day === true)}</section>`}
    ${flavor ? '' : `<section class="subsection"><h3>Box questions</h3><p class="muted">Customers choose one answer per question. Leave the extra price at zero for an included choice.</p><div data-box-questions>${boxQuestionFields(p.box_questions || [])}</div><div class="row-actions"><button type="button" class="button button-secondary" data-action="add-group">+ Add question</button><button type="button" class="button button-secondary" data-action="add-insulated-bag" ${p.box_questions?.some(question => question.id === INSULATED_BAG_QUESTION_ID) ? 'disabled' : ''}>+ Add insulated bag preset</button></div></section>`}
    ${flavor ? flavorDetailFields(p,{input,textarea,disabled:ownerLocked()}) : ''}
    ${categoryFields(p,areaCategories(),esc,ownerLocked())}
    ${productLabelEditor(p.label)}
    <section class="subsection"><h3>Photos</h3><p class="muted">${PHOTO_HELP} Product photos are public. The first photo is the cover.</p><p class="help-text" id="photo-order-help">Drag photos to rearrange them, or focus a photo and use the arrow keys. Save the item to keep your photo changes.</p><div id="product-photo-order">${renderProductPhotos(p.photos, { escapeHtml: esc, safeImage, disabled: Boolean(ownerLocked()) })}</div><p id="photo-order-status" class="sr-only" role="status" aria-live="polite"></p>${input('photos', 'Upload photos', '', 'file', `accept="${PHOTO_ACCEPT}" multiple id="product-photos" ` + ownerLocked())}</section>
    ${flavor ? flavorVideoField(p,ownerLocked()) : ''}
    ${draftPublication ? `<div class="dialog-actions"><button type="button" class="button button-secondary" data-action="close-dialog">Cancel</button><button type="submit" class="button button-secondary" name="publication" value="${editingFlavor ? 'save' : 'draft'}" ${ownerLocked()}>${editingFlavor ? 'Save changes' : 'Save draft'}</button><button type="submit" class="button" name="publication" value="publish" ${ownerLocked()}>Publish product</button></div>` : actions(p.id ? 'Save changes' : 'Create ' + names[kind])}${p.id && owner() ? `<div class="subsection product-delete-section"><button type="button" class="button button-secondary danger" data-action="delete-product" data-id="${esc(p.id)}">Delete ${names[kind]}</button><p class="help-text">Existing orders and records are preserved.</p></div>` : ''}
  </form>`);
  bindPhotoOrder();
  updateProductLabelPreview();
  const form = $('[data-form=product]');
  catalogDraft.mount(form);
  bindFlavorVideoField(form);
  for (const name of ['label_enabled', 'label_text', 'label_color']) $('[data-form="product"]').elements.namedItem(name).addEventListener('input', updateProductLabelPreview);
  $('[data-form="product"]').elements.namedItem('kind').addEventListener('change', () => { captureProduct(); renderProductDialog(); });
}

function categoriesDialog() { catalogOrderDialog('categories'); }
function catalogOrderDialog(kind) {
 const scope=catalogScope(),items=kind==='categories'?areaCategories():state.products.filter(p=>!p.deleted_at&&(p.kind==='flavor')===(scope==='flavors'));
 if(showDialog(kind==='categories'?'Arrange '+scope+' categories':'Arrange '+scope,'<div id="catalog-order-root"></div>')===false)return;
 catalogOrderController=mountCatalogOrder($('#catalog-order-root'),{kind,scope,items,categories:areaCategories(),editable:!ownerLocked(),api,escapeHtml:esc,safeImage,onSaved:items=>{const ids=new Set(items.map(p=>p.id));const field=kind==='categories'?'categories':'products';state[field]=[...state[field].filter(p=>!ids.has(p.id)),...items];state.categories.sort((a,b)=>a.sort_order-b.sort_order||a.name.localeCompare(b.name));render();}});
}
function categoryDialog(id) {
  const c = state.categories.find(item => item.id === id) || { name: '', sort_order: 0 };
  showDialog(c.id ? 'Edit category' : 'Add category', `<form data-form="category" data-id="${esc(c.id || '')}" ${c.id ? `data-edit-revision="${editRevision(c)}"` : ''}>${formError}${input('name', 'Category name', c.name, 'text', 'required maxlength="100"')}${c.id ? `<button type="button" class="button button-quiet" data-action="delete-category" data-id="${esc(c.id)}" ${ownerLocked()}>Remove category</button><p class="help-text">Products keep their other categories and inventory. Those with no categories still appear under All.</p>` : ''}${actions(c.id ? 'Save category' : 'Add category')}</form>`);
}
function zoneDialog(id) {
  const z = state.zones.find(zone => zone.id === id) || { name: '', description: '', localities: [], fee_cents: 0, active: true };
  showDialog(z.id ? 'Edit delivery zone' : 'Add delivery zone', `<form data-form="zone" data-id="${esc(z.id || '')}" ${z.id ? `data-edit-revision="${editRevision(z)}"` : ''}>${formError}<div class="field-row">${input('name', 'Zone name', z.name, 'text', 'required')}${input('fee', 'Fixed delivery fee · PHP', amount(z.fee_cents), 'number', 'required min="0" step="0.01"')}</div>${textarea('localities', 'Covered city / barangay locations', z.localities.join('\n'), 'One complete location per line, for example “City / Barangay”. Customers select one exact covered location and enter their street address separately. Do not list the same location in multiple active zones.', 'required rows="5"')}${textarea('description', 'Delivery-zone description (optional)', z.description || '', 'Shown to customers when they choose a covered location. For example: If one Lalamove motorcycle is not enough for your order, we will contact you to arrange delivery. This message does not add a fee automatically.', 'maxlength="2000" rows="4"')}${check('active', 'Allow delivery to this zone', z.active)}${actions('Save zone')}</form>`);
}
function localTimestamp(value) { return value ? new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16) : ''; }
function promoDialog(id) {
  const p = state.promos.find(promo => promo.id === id) || { code: '', kind: 'percent', value: 10, min_subtotal_cents: 0, cap_cents: null, per_account_limit: 1, global_limit: 100, expires_at: '', active: false };
  showDialog(p.id ? 'Edit promo code' : 'Create promo code', `<form data-form="promo" data-id="${esc(p.id || '')}" ${p.id ? `data-edit-revision="${editRevision(p)}"` : ''}>${formError}<div class="field-row">${input('code', 'Promo code', p.code, 'text', 'required maxlength="40" pattern="[A-Za-z0-9_-]+" autocomplete="off"')}${select('kind', 'Discount type', option('percent', 'Percentage', p.kind) + option('fixed', 'Fixed amount · PHP', p.kind), 'id="promo-kind"')}</div><div class="field-row">${input('value', p.kind === 'percent' ? 'Discount percentage' : 'Discount · PHP', p.kind === 'percent' ? p.value : amount(p.value), 'number', `required min="${p.kind === 'percent' ? '1' : '.01'}" step="${p.kind === 'percent' ? '1' : '.01'}" ${p.kind === 'percent' ? 'max="100"' : ''} id="promo-value"`)}${input('min_subtotal', 'Minimum product subtotal · PHP', amount(p.min_subtotal_cents), 'number', 'required min="0" step="0.01"')}</div><div class="field-row">${input('cap', 'Maximum percentage discount · PHP', p.cap_cents == null ? '' : amount(p.cap_cents), 'number', `min="0" step="0.01" ${p.kind === 'percent' ? '' : 'disabled'}`, 'Optional. Available only for percentage discounts.')}${input('expires_at', 'Expires at · Manila time', localTimestamp(p.expires_at), 'datetime-local', 'required')}</div><div class="field-row">${input('per_account_limit', 'Maximum uses per verified account', p.per_account_limit, 'number', 'required min="1" step="1"')}${input('global_limit', 'Maximum total uses', p.global_limit, 'number', 'required min="1" step="1"')}</div>${check('active', 'Make this code active', p.active)}<p class="muted">Saved orders keep their reserved discount rules if this code is later edited, expires, or is deactivated. Paid cancellations do not restore a use.</p>${actions('Save promo code')}</form>`);
}

function selectionParts(item) {
  if (Array.isArray(item.selection_labels) && item.selection_labels.length) return item.selection_labels.map(v => typeof v === 'string' ? v : `${v.group ? v.group + ': ' : ''}${v.quantity || v.count ? `${v.quantity || v.count} × ` : ''}${v.label || v.name || ''}${Number(v.surcharge_cents) > 0 ? ` (+${money(v.surcharge_cents)} each; +${money(v.surcharge_cents * (v.quantity || v.count || 1))} per unit)` : ''}`);
  if (item.flavor_contents?.length) return item.flavor_contents.map(f => `${f.quantity} × ${f.name}`);
  const product = state.products.find(p => p.id === item.product_id);
  return Object.entries(item.selections || {}).flatMap(([groupId, choices]) => Object.entries(choices).filter(([, count]) => Number(count) > 0).map(([choiceId, count]) => { const group = product?.option_groups?.find(g => g.id === groupId); const choice = group?.choices.find(c => c.id === choiceId); return `${choice?.label || choiceId} × ${count}${Number(choice?.surcharge_cents) > 0 ? ` (+${money(choice.surcharge_cents)} each; +${money(choice.surcharge_cents * count)} per unit)` : ''}`; }));
}
function selectionText(item) { return selectionParts(item).join(' · '); }
function orderItemOptions(item, product, gift = false, formatSurcharge) {
  const { flavors, insulated, extras } = orderItemDetails(item, product, formatSurcharge);
  const choices = renderOrderFlavors(flavors, { products: state.products, esc, money: gift ? null : money });
  return `${choices}${insulated ? `<small class="order-packing">Insulated · ${esc(insulated)}</small>` : ''}${extras.length ? `<ul class="order-item-options" aria-label="Product options">${extras.map(part => `<li>${esc(part)}</li>`).join('')}</ul>` : ''}`;
}
function itemTable(items, gift = false) {
  return `<div class="table-wrap"><table class="data-table order-items-table"><thead><tr><th>Product & flavors</th><th>Units</th><th>Unit price</th><th>Subtotal</th></tr></thead><tbody>${items.map(item => {
    const product = state.products.find(entry => entry.id === item.product_id);
    return `<tr><td class="order-item-product"><strong class="order-item-name">${esc(item.name)}</strong>${orderItemOptions(item, product, gift)}</td><td>${item.quantity}</td><td>${money(item.unit_price_cents)}</td><td>${money(item.line_total_cents ?? item.quantity * item.unit_price_cents)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

function totals(order) {
  if (order.gift) return `<div class="order-total"><div class="grand-total"><span>Gift total</span><span>${money(order.total_cents)}</span></div></div>`;
  return `<div class="order-total"><div><span>Product subtotal</span><span>${money(order.subtotal_cents)}</span></div><div><span>Discount${order.promo_snapshot?.code ? ` · ${esc(order.promo_snapshot.code)}` : ''}</span><span>− ${money(order.discount_cents)}</span></div><div><span>Delivery fee</span><span>${esc(deliveryFeeSummary(order,money))}</span></div><div class="grand-total"><span>Current total</span><span>${money(order.total_cents)}</span></div>${separateDeliveryPaid(order)?`<div><span>Separate delivery payment received</span><span>${money(separateDeliveryPaid(order))}</span></div>`:''}${order.payment_status === 'paid' ? `<div><span>Original approved payment</span><span>${money(order.paid_amount_cents)}</span></div>` : ''}</div>`;
}
function deliveryTrackingForm(order) {
  if (order.method !== 'delivery') return '';
  const link=deliveryTrackingUrl(order.delivery_tracking_url);
  const editable=staffHas(state,'orders')&&canEditDeliveryTracking(order);
  return `<section class="detail-section delivery-tracking-admin"><h3>Delivery tracking</h3>${link?`<p><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open current tracking link ↗</a></p>`:''}${editable?`<form data-form="delivery-tracking">${formError}${input('tracking_url','Tracking link',order.delivery_tracking_url||'','url','maxlength="2048" placeholder="https://…" aria-describedby="tracking-help"')}<small class="help-text" id="tracking-help">Paste the booking link from Lalamove or Grab.</small><button class="button button-secondary" type="submit">Save tracking link</button></form>`:`<p class="muted">${order.payment_status!=='paid'&&!CLOSED.has(order.fulfillment_status)?'Tracking can be added after payment is approved.':link?'This order is closed. Its last tracking link is shown above.':'No tracking link was added to this order.'}</p>`}</section>`;
}
async function openOrder(id) {
  if(showDialog('Opening order', '<p class="loading-text">Loading the saved order and its history…</p>')===false)return false;
  const request=++orderOpenRequest,userId=staffUserId,loading=$('#dialog-body').firstElementChild;
  activeOrder=null;
  const current=()=>request===orderOpenRequest&&userId===staffUserId&&state.connected&&modal.open&&loading?.isConnected;
  try { const order=await api('get_order',{order_id:id});if(!current())return false;activeOrder=order;renderOrderDialog();return true; }
  catch(error){if(current())showDialog('Unable to open order', '<p class="notice danger">'+esc(error.message)+'</p>');return false;}
}
async function openPOSDetails(id,section){
  if(!await openOrder(id))return;
  if(section==='client'){contactDialog();return;}
  const target=section==='photos'?$('#dialog-body [data-order-photos]'):$('#dialog-body .history-block');
  if(target){target.tabIndex=-1;target.focus();}
}
async function enterPOS(id,intent){
  if(!canVisit(state,'pos'))return;
  if(modal.open)await closeDialog();
  if(modal.open)return;
  state.view='pos';
  const url=new URL(location.href);
  url.hash='pos';url.searchParams.delete('order');url.searchParams.delete('section');
  history.replaceState(null,'',url);
  render();
  const controller=posController||await loadingPOS;
  await controller?.open(id,intent);
}
async function quickOrderAction(id,intent){
 if(!state.connected||!['owner','staff'].includes(state.role)||!await openOrder(id))return;
 const order=activeOrder,userId=staffUserId,next=orderNextStep(order,orderRights());
 if(intent==='proof'){const button=$('[data-action="view-proof"]',modal);if(button)await onAction(button);return;}
 if(intent==='tracking'){$('[name="tracking_url"]',modal)?.focus();return;}
 if(intent==='approve'&&next.action==='approve'){orderActionDialog('approve_payment');return;}
 if(intent==='pos'&&next.action==='pos'){await enterPOS(order.id,'edit');return;}
 if(intent==='progress'&&next.action==='progress'){
  const confirmed=await confirmDialog('Update '+order.reference+' to '+label(next.status).toLowerCase()+'?',{title:next.label,confirmLabel:next.label,cancelLabel:'Keep current status',parentDialog:modal});
  if(confirmed&&activeOrder===order&&staffUserId===userId&&state.connected&&modal.open)await updateActive('set_fulfillment',orderMutationPayload({status:next.status}));
 }
}
function renderOrderDialog() {
  orderEditBaseline=null;editDraft=null;
  const o = activeOrder;
  if(reviewQueueOnly() && (!staffHas(state,'pos')||!['direct','in_person'].includes(o.order_source)||state.view==='orders')){
    if(needsPaymentReview(o))return orderActionDialog('approve_payment');
    if(needsDeliveryReview(o))return showDeliveryReview(o);
    return showDialog(o.reference,`<p id="print-order">${esc(o.delivery_charge?.proof_status?label(o.delivery_charge.proof_status)+' delivery receipt':label(o.payment_status))}</p>`);
  }
  const canProgress = staffHas(state,'orders') && o.payment_status === 'paid' && isActiveFulfillment(o);
  const statuses = ['confirmed', 'preparing', o.method === 'pickup' ? 'ready_for_pickup' : 'out_for_delivery', 'completed'];
  const address = o.address ? [o.address.line1, o.address.line2, o.address.locality, o.address.postal_code].filter(Boolean).join('\n') : '';
  const notes = o.staff_notes || (o.history || []).filter(event => event.action === 'staff_note').map(event => ({ note: event.reason }));
  showDialog(o.reference, `<div id="print-order"><p class="muted">Placed ${esc(dateTime(o.created_at))} · Revision ${o.revision}</p><div class="order-status-row">${orderPaymentBadges(o)} ${badge(fulfillmentStatus(o))}</div><div class="order-detail-grid"><section class="detail-section"><h3>Buyer</h3><p><strong>${esc(o.buyer?.name)}</strong>\n${esc(o.buyer?.email)}\n${esc(o.buyer?.phone)}</p>${o.buyer?.social_username ? `<p>${esc(o.buyer.social_platform?.toLowerCase() === 'na' ? 'Social contact' : label(o.buyer.social_platform))}: ${esc(o.buyer.social_username)}</p>` : ''}</section><section class="detail-section"><h3>${esc(label(o.method))} · ${esc(humanDate(o.fulfillment_date))}</h3>${o.method === 'delivery' ? `<p><strong>${esc(o.recipient?.name)}</strong>\n${esc(o.recipient?.phone)}\n${esc(address)}</p>` : `<p>${esc(o.pickup_address || state.settings.pickup_address || '')}</p>`}${o.method === 'delivery' && o.delivery_zone_description ? `<p class="zone-description">${esc(o.delivery_zone_description)}</p>` : ''}${o.instructions ? `<p>Instructions: ${esc(o.instructions)}</p>` : ''}</section></div>${deliveryTrackingForm(o)}${itemTable(o.items,o.gift)}${totals(o)}${privateOrderLinkField()}${staffHas(state,'payments')&&needsDeliveryReview(o)?`<section class="detail-section"><h3>Delivery receipt awaiting review</h3><button type="button" class="button button-secondary" data-action="pos-delivery-receipt">Review delivery receipt</button></section>`:''}${pickupProofSection(o, PHOTO_ACCEPT)}${o.order_source === 'direct' ? orderPhotosMarkup() : ''}${o.payment_status === 'paid' && !o.gift && !o.refund_label ? '<p class="muted">Any difference after an order edit is settled directly with the customer. The original payment record and current fulfillment progress are retained.</p>' : ''}<section class="detail-section proof-block"><h3>Initial payment</h3>${o.pos_payment?`<p>Recorded via POS · ${esc(o.pos_payment.label)}</p>`:''}${staffHas(state,'pos')&&o.order_source==='direct'?`<p><button type="button" class="button button-secondary" data-action="pos-receipt">Open in POS</button></p>`:''}<p>Reference: ${esc(o.payment_reference || 'Not provided')}</p>${o.proof_path && staffHas(state,'payments') ? '<button class="button button-secondary" data-action="view-proof">View private payment proof ↗</button>' : `<p class="muted">${o.payment_status === 'awaiting_payment' && !CLOSED.has(o.fulfillment_status) ? o.order_source==='direct'?'Payment link stays open until payment or manual cancellation.':`Proof deadline: ${esc(dateTime(o.payment_deadline))}` : 'No payment proof on this order.'}</p>`}<div id="proof-viewer"></div></section>${o.refund_label ? '<p class="notice">Fulfillment is Refunded. Remove the Refund label to restore the previous fulfillment status. Refund transfers are handled manually.</p>' : ''}${o.buyer?.email && (o.order_source!=='direct'||o.pos_email_opt_in) && o.method === 'pickup' && canProgress && o.fulfillment_status === 'ready_for_pickup' ? `<section class="detail-section pickup-reminder"><h3>Pickup reminder</h3><p class="muted">Send a reminder to ${esc(o.buyer?.email)} if this order is still waiting for collection.</p><button type="button" class="button button-secondary" data-action="send-pickup-reminder">Send pickup reminder</button><p class="help-text">${o.pickup_reminder_requested_at ? `Last requested ${esc(dateTime(o.pickup_reminder_requested_at))}. ` : ''}Check Email delivery for sending status. Allow 15 minutes between reminders.</p></section>` : ''}<div class="order-toolbar">${staffHas(state,'payments') && needsPaymentReview(o) ? '<button class="button" data-action="payment-approve">Review payment</button><button class="button button-secondary" data-action="payment-reject">Reject payment</button>' : ''}${canProgress ? `<select id="next-fulfillment" aria-label="Fulfillment status">${options(statuses, o.fulfillment_status, null)}</select><button class="button button-secondary" data-action="fulfill-order">Update progress</button>` : ''}${!CLOSED.has(o.fulfillment_status) ? '<button class="button button-secondary" data-action="edit-order">Edit order</button><button class="button button-quiet" data-action="cancel-order">Cancel order</button>' : '<button class="button button-secondary" data-action="edit-contact">Edit contact details</button>'}<button class="button button-quiet" data-action="refund-label">${o.refund_label ? 'Remove' : 'Apply'} Refund label</button><button class="button button-quiet" data-action="print-order">Print summary</button></div><section class="private-staff"><h3>Private staff notes</h3>${notes.map(note => `<p class="muted">${esc(typeof note === 'string' ? note : note.note || note.text || '')}</p>`).join('')}<form data-form="staff-note">${formError}${textarea('note', 'Add a private note', '', 'Visible only to authorized team members.', 'required maxlength="4000"')}<button type="submit" class="button button-secondary">Save note</button></form></section><section class="subsection history-block"><h3>Order history</h3><ol class="history">${(o.history || []).slice().reverse().map(event => `<li><strong>${esc(label(event.action))}</strong>${event.reason ? ` — ${esc(event.reason)}` : ''}<small>${esc(dateTime(event.at || event.created_at))} · ${esc(typeof event.actor === 'object' ? event.actor.email || event.actor.id || 'Team member' : event.actor || 'System')}</small>${event.before || event.after ? `<details><summary>View recorded changes</summary><div class="change-grid"><div><strong>Before</strong>${historySnapshot(event.before)}</div><div><strong>After</strong>${historySnapshot(event.after)}</div></div></details>` : ''}</li>`).join('') || '<li>Order history is recorded as changes are made.</li>'}</ol></section></div>`);
  if(!staffHas(state,'pos')&&['direct','in_person'].includes(o.order_source)){
    const edit=$('#dialog-body [data-action="edit-order"]');
    if(edit){edit.dataset.action='edit-contact';edit.textContent='Edit contact details';}
  }
  if(!staffHas(state,'orders')){
    $('#dialog-body [data-action="refund-label"]')?.remove();
    $('#dialog-body .private-staff form')?.remove();
  }
  if(needsPaymentReview(o)&&!staffHas(state,'payments'))$('#dialog-body [data-action="cancel-order"]')?.remove();
  bindPrivateOrderLink($('#dialog-body [data-private-order-link]'),o.id,api);
  bindPickupProof($('#dialog-body [data-pickup-proof]'), {
    loadPhoto: () => api('pickup_proof_url', { order_id: o.id }),
    uploadPhoto: file => upload(file, { kind: 'pickup', order_id: o.id }),
    onSaved: async () => { if (activeOrder === o) { toast('Pickup photo saved.'); await openOrder(o.id); } },
  });
  const referencePhotos = $('#dialog-body [data-order-photos]');
  if (referencePhotos) mountOrderPhotos(referencePhotos, o.id, { esc, confirm: (message, options) => confirmDialog(message, { ...options, parentDialog: modal }) });
  if(state.connected && state.role==='owner' && o.method==='delivery'){
    $('#dialog-body .private-staff').insertAdjacentHTML('beforebegin','<details class="delivery-accounting"><summary>Delivery accounting</summary><div class="delivery-accounting-content"></div></details>');
    mountDeliveryAccounting($('.delivery-accounting-content'),o,{api,money,escapeHtml:esc,today:manilaDate()});
  }
}
function historySnapshot(value) {
  if (!value) return '<p>—</p>';
  if (typeof value !== 'object') return `<p>${esc(value)}</p>`;
  return `<dl>${Object.entries(value).filter(([key]) => !/token|proof_path|secret/.test(key)).map(([key, val]) => `<dt>${esc(label(key))}</dt><dd>${key.endsWith('_cents') && typeof val === 'number' ? money(val) : Array.isArray(val) && key === 'items' ? val.map(item => `${item.name || item.product_id} × ${item.quantity} · ${money(item.unit_price_cents)}${selectionText(item) ? ` · ${selectionText(item)}` : ''}`).map(esc).join('<br>') : esc(typeof val === 'object' ? Object.entries(val || {}).map(([k, v]) => `${label(k)}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n') : String(val ?? '—'))}</dd>`).join('')}</dl>`;
}
function showDeliveryReview(o,reject=false){
 const charge=o.delivery_charge;
 const methods=state.review_methods||[];
 const fields=reject?textarea('reason','Reason for the customer','','','required maxlength="500"'):
   select('method','Payment method',option('','Choose a method','')+option('cash','Cash','')+methods.map(name=>option(name,name,'')).join(''),'required')+
   input('reference','Payment reference · optional',charge.proof_reference||'','text','maxlength="160"')+
   check('received','Full delivery payment received by ELIO',false,'required');
 showDialog('Review delivery receipt',`<form data-form="staff-delivery-review" data-decision="${reject?'reject':'accept'}">${formError}<p><strong>${esc(o.reference)}</strong> · Delivery fee ${money(charge.fee_cents)}</p><div id="review-receipt" data-delivery="true" aria-live="polite"></div>${fields}<div class="dialog-actions"><button type="button" class="button button-secondary" data-action="toggle-delivery-review">${reject?'Back':'Request another receipt…'}</button><button class="button" type="submit">${reject?'Request another receipt':'Record delivery payment'}</button></div></form>`);
 void loadReviewReceipt($('#review-receipt'),o);
}
async function loadReviewReceipt(viewer,order){
 if(!viewer)return;
 const userId=staffUserId;
 const current=()=>viewer.isConnected&&modal.open&&activeOrder?.id===order.id&&staffUserId===userId&&state.connected;
 const retry=()=>{if(current())viewer.innerHTML='<p role="status">The receipt could not load. <button type="button" class="button button-secondary" data-action="retry-review-receipt">Retry receipt</button></p>';};
 viewer.textContent='Loading private receipt…';
 try{
  const response=await api(viewer.dataset.delivery?'delivery_receipt_url':'proof_url',{order_id:order.id});
  if(!current())return;
  const url=new URL(typeof response==='string'?response:response.url);if(url.protocol!=='https:')throw Error('Invalid receipt link');
  const img=document.createElement('img');img.className='proof-image';img.alt='Submitted payment proof';img.referrerPolicy='no-referrer';img.onerror=retry;
  img.src=url.href;viewer.replaceChildren(img);
 }catch{retry();}
}
async function openNextPaymentReview(button){
 const userId=staffUserId;
 button.disabled=true;
 try{
  const orders=state.scopedReads?(await api('admin_order_page',{task:'review',page:0,limit:1})).orders:state.orders.filter(o=>needsPaymentReview(o)||(reviewQueueOnly()&&needsDeliveryReview(o))).sort((a,b)=>reviewSince(a)-reviewSince(b));
  if(!button.isConnected||!modal.open||userId!==staffUserId)return;
  if(!orders.length){button.replaceWith(document.createTextNode('Payment reviews are up to date.'));return;}
  if(await openOrder(orders[0].id)&&needsPaymentReview(activeOrder)&&!$('#dialog-body [data-operation="approve_payment"]'))orderActionDialog('approve_payment');
 }finally{if(button.isConnected)button.disabled=false;}
}
function orderActionDialog(action) {
  const o = activeOrder;
  const content = {
    'approve_payment': ['Approve full initial payment', `Confirm that you have received ${money(o.total_cents)} in full for ${o.reference}. Approval marks payment Paid. ${o.refund_label ? 'Fulfillment will still display Refunded while the Refund label is applied.' : 'Fulfillment becomes Confirmed.'}`, false],
    'reject_payment': ['Reject payment & close order', 'The order will become Rejected and Cancelled. Held product quantities and the unused promo reservation are released. This order will not accept another proof upload.', true],
    'cancel_order': ['Cancel this order', 'Record why this order is being cancelled. Any pending payment review will close and its payment status will become Cancelled. An approved payment remains Paid. Cancellation does not indicate that a refund has been made.', true],
    'set_refund_label': [o.refund_label ? 'Remove Refund label' : 'Apply Refund label', o.refund_label ? 'Removing the label restores the previous fulfillment status and returns this order to Analytics sales, product rankings and the pickup/delivery breakdown if it is paid and not cancelled or expired. The money transfer remains manual.' : 'A Refund label means a full refund for Analytics. It removes the entire current paid-order total, including delivery after discounts, from sales and excludes the order from product rankings and the pickup/delivery breakdown. The displayed fulfillment status changes to Refunded. You still send the refund manually. The original payment record, stock and promo usage stay unchanged.', true]
  }[action];
  showDialog(content[0], `<form data-form="order-action" data-operation="${action}">${formError}<p class="muted">${esc(content[1])}</p>${action === 'approve_payment' ? `<section class="payment-review-receipt"><dl><div><dt>Amount due</dt><dd>${money(o.total_cents)}</dd></div><div><dt>Payment reference</dt><dd>${esc(o.payment_reference||'Not provided')}</dd></div></dl><p class="muted">${esc(reviewWait(o))}. Verify the amount in your receiving account.</p>${o.proof_path||o.proof_submitted?'<div id="review-receipt" aria-live="polite"></div>':'<p>No receipt is attached.</p>'}</section>` : ''}${action==='approve_payment'?'<button type="button" class="button button-secondary" data-action="payment-reject">Reject payment…</button>':''}${content[2] ? textarea('reason', 'Reason / staff record', '', '', 'required maxlength="4000"') : ''}${action === 'cancel_order' && o.payment_status === 'paid' ? check('restore_stock', 'Return the committed units to sellable quantity. Select only if these units can be sold again.', false) : ''}${action === 'cancel_order' && o.payment_status === 'paid' ? '<p class="help-text">Leave unchecked for units already produced or otherwise not available to sell. Paid remains Paid, and a redeemed promo use stays counted.</p>' : ''}<div class="dialog-actions"><button type="button" class="button button-secondary" data-action="back-order">Back</button><button type="submit" class="button ${action === 'reject_payment' || action === 'cancel_order' ? 'button-danger' : ''}">${esc(content[0])}</button></div></form>`);
  if(action==='approve_payment')void loadReviewReceipt($('#review-receipt'),o);
}

function contactDialog() {
  const o = activeOrder;
  showDialog(`Contact details · ${o.reference}`, `<form data-form="order-contact">${formError}<p class="notice">${o.order_source==='direct'?'Update the details for this direct order.':'You can correct contact information and add notes to this order.'}</p><h3>Buyer details</h3><div class="field-row three">${input('buyer_name', 'Name', o.buyer.name, 'text', 'required')}${input('buyer_email', 'Email', o.buyer.email, 'email', 'required')}${input('buyer_phone', 'Contact number', o.buyer.phone, 'tel', 'required')}</div>${['direct','in_person'].includes(o.order_source)?input('social_platform','Social platform · optional',o.buyer.social_platform||'')+input('social_username','Username / profile · optional',o.buyer.social_username||''):socialFields(o.buyer)}${o.method === 'delivery' ? `<h3>Recipient details</h3><div class="field-row">${input('recipient_name', 'Recipient name', o.recipient?.name, 'text', 'required')}${input('recipient_phone', 'Recipient contact number', o.recipient?.phone, 'tel', 'required')}</div>` : ''}${o.order_source==='direct'&&o.method==='delivery'?`<h3>Delivery address</h3>${input('line1','Street / building / unit',o.address?.line1||'')}${input('line2','Address line 2',o.address?.line2||'')}${input('locality','Delivery area',o.address?.locality||'')}${input('postal_code','Postal code',o.address?.postal_code||'')}`:''}${textarea('instructions', 'Recorded fulfillment instructions', o.instructions || '')}${textarea('reason', 'Reason for correction · optional', '', 'Leave blank to record N/A.', 'maxlength="4000"')}<div class="dialog-actions"><button type="button" class="button button-secondary" data-action="back-order">Back</button><button class="button" type="submit">Save contact correction</button></div></form>`);
  if(['direct','in_person'].includes(o.order_source))document.querySelectorAll('[data-form=order-contact] [required]').forEach(el=>el.required=false);
  rememberOrderEditor();
}
function configKey(item) {
  const sorted = Object.fromEntries(Object.entries(item.selections || {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, values]) => [key, Object.fromEntries(Object.entries(values).filter(([, n]) => Number(n) > 0).sort(([a], [b]) => a.localeCompare(b)))]));
  return item.product_id + ':' + JSON.stringify(sorted);
}
function newSelections(product) {
  return Object.fromEntries((product.option_groups || []).map(group => { const first = group.choices.find(choice => choice.active !== false); return [group.id, first ? { [first.id]: group.required_count } : {}]; }));
}
function editItemPrice(item) {
  const existing = activeOrder.items.find(original => configKey(original) === configKey(item));
  if (existing) return existing.unit_price_cents;
  const product = state.products.find(p => p.id === item.product_id);
  return (product?.price_cents || 0) + (product?.option_groups || []).reduce((sum, group) => sum + group.choices.reduce((total, choice) => total + choice.surcharge_cents * Number(item.selections?.[group.id]?.[choice.id] || 0), 0), 0);
}
function savedPromoDiscount(subtotal) {
  const snapshot = activeOrder.promo_snapshot;
  if (!snapshot) return 0;
  const p = snapshot.rules || snapshot;
  if (subtotal < Number(p.min_subtotal_cents || 0)) return 0;
  const discount = p.kind === 'fixed' ? Number(p.value || 0) : Math.round(subtotal * Number(p.value || 0) / 100);
  return Math.min(subtotal, Math.max(0, p.kind === 'percent' && p.cap_cents != null ? Math.min(discount, p.cap_cents) : discount));
}
function captureEdit() {
  const form = $('[data-form="order-edit"]');
  if (!form) return;
  editDraft.fulfillment_date = fieldValue(form, 'fulfillment_date'); editDraft.method = fieldValue(form, 'method');
  editDraft.buyer = { name: fieldValue(form, 'buyer_name'), email: fieldValue(form, 'buyer_email'), phone: fieldValue(form, 'buyer_phone'), social_platform: fieldValue(form, 'social_platform'), social_username: fieldValue(form, 'social_username') };
  editDraft.recipient = { name: fieldValue(form, 'recipient_name'), phone: fieldValue(form, 'recipient_phone') };
  editDraft.address = { locality: fieldValue(form, 'locality'), line1: fieldValue(form, 'line1'), line2: fieldValue(form, 'line2'), postal_code: fieldValue(form, 'postal_code') };
  editDraft.instructions = fieldValue(form, 'instructions'); editDraft.delivery_cents = cents(fieldValue(form, 'delivery_fee')); editDraft.reason = fieldValue(form, 'reason');
  editDraft.items.forEach((item, index) => {
    item.quantity = Number(fieldValue(form, `qty_${index}`));
    if (item.preserve_configuration) return;
    const product = state.products.find(p => p.id === item.product_id);
    const selections = {};
    let changed = false;
    for (const [gi, group] of (product?.option_groups || []).entries()) {
      const counts = {};
      if (group.required_count === 1) {
        const choice = fieldValue(form, `selection_${index}_${gi}`);
        if (choice) counts[choice] = 1;
      } else {
        group.choices.forEach((choice, ci) => {
          const count = Number(fieldValue(form, `mix_${index}_${gi}_${ci}`));
          if (count > 0) counts[choice.id] = count;
        });
      }
      selections[group.id] = counts;
      const saved = item.selections[group.id] || {};
      if (group.choices.some(choice => (counts[choice.id] || 0) !== Number(saved[choice.id] || 0))) changed = true;
    }
    // Opening the fields or editing contact details must retain even retired choices.
    if (changed) item.selections = selections;
  });
}
function startEditOrder() {
  editDraft = clone({ fulfillment_date: activeOrder.fulfillment_date, method: activeOrder.method, buyer: activeOrder.buyer || {}, recipient: activeOrder.recipient || {}, address: activeOrder.address || {}, instructions: activeOrder.instructions || '', delivery_cents: activeOrder.delivery_cents || 0, items: activeOrder.items.map((item, originalIndex) => ({ originalIndex, product_id: item.product_id, quantity: item.quantity, selections: item.selections || {}, preserve_configuration: true })), reason: '' });
  renderEditOrder();rememberOrderEditor();
}
function editOptionFields(item, index, groups) {
  const choiceLabel = choice => {
    const price = choice.surcharge_cents > 0 ? ' · +' + money(choice.surcharge_cents) : '';
    return choice.label + price + (choice.active === false ? ' · unavailable' : '');
  };
  return groups.map((group, gi) => {
    const selected = item.selections[group.id] || {};
    if (group.required_count === 1) {
      const current = group.choices.find(choice => Number(selected[choice.id]) > 0);
      const choices = group.choices.map(choice => option(choice.id, choiceLabel(choice), current?.id)).join('');
      const prompt = current ? '' : option('', 'Choose an answer', '');
      return select(`selection_${index}_${gi}`, group.label, prompt + choices, 'data-edit-value');
    }
    const fields = group.choices.map((choice, ci) => input(
      `mix_${index}_${gi}_${ci}`, choiceLabel(choice), selected[choice.id] || 0,
      'number', `required min="0" max="${group.required_count}" step="1" data-edit-value`
    ));
    return `<h3>${esc(group.label)} · Choose ${group.required_count}</h3><div class="mix-fields">${fields.join('')}</div>`;
  }).join('');
}
function editItemMarkup(item, index) {
  const product = state.products.find(p => p.id === item.product_id);
  const original = activeOrder.items[item.originalIndex];
  const groups = product?.option_groups || [];
  const extraPrice = cents => cents > 0 ? ' +' + money(cents) : '';
  const saved = original ? `<div class="edit-saved"><strong>Saved configuration</strong>${orderItemOptions(original, product, false, extraPrice) || '<div>No additional options</div>'}</div>` : '';
  let options = '';
  if (groups.length) {
    options = item.preserve_configuration
      ? `<button type="button" class="button button-quiet" data-action="change-edit-options" data-index="${index}">Choose a different configuration</button>`
      : editOptionFields(item, index, groups);
  }
  return `<div class="edit-item"><div class="edit-item-top">${select(`product_${index}`, 'Product', `${product ? '' : option(item.product_id, original?.name || 'Archived product', item.product_id)}${state.products.filter(p => p.kind !== 'flavor' && (!p.deleted_at || p.id === item.product_id)).map(p => option(p.id, p.name + (p.active ? '' : ' (hidden)'), item.product_id)).join('')}`, `data-edit-product="${index}" required`)}${input(`qty_${index}`, 'Units', item.quantity, 'number', 'required min="1" max="9999" step="1" data-edit-value')}<button type="button" class="icon-button" data-action="remove-edit-item" data-index="${index}" aria-label="Remove item">×</button></div>${saved}<div class="edit-options">${options}</div><p class="line-price" id="edit-price-${index}">${money(editItemPrice(item))} per unit · ${money(editItemPrice(item) * item.quantity)}</p></div>`;
}
function renderEditOrder() {
  const d = editDraft;
  const localityOptions = [...new Set([...state.zones.filter(z => z.active).flatMap(z => z.localities), d.address?.locality].filter(Boolean))];
  showDialog(`Edit ${activeOrder.reference}`, `<form data-form="order-edit">${formError}
    <p class="notice">Admin edits bypass product lead times. Changes to items or the date must still fit the affected daily quantities and fulfillment availability. Saved unit prices stay with unchanged configurations.</p>
    <div class="field-row">${input('fulfillment_date', 'Fulfillment date', d.fulfillment_date, 'date', 'required')}${select('method', 'Method', option('pickup', 'Pickup', d.method) + option('delivery', 'Delivery', d.method), 'id="edit-method"')}</div>
    <h3>Items & configurations</h3>${d.items.map(editItemMarkup).join('')}
    <button type="button" class="button button-secondary" data-action="add-edit-item" ${state.products.length ? '' : 'disabled'}>+ Add ${productNoun()}</button>
    <div class="subsection"><h3>Buyer details</h3><div class="field-row three">${input('buyer_name', 'Name', d.buyer.name, 'text', 'required')}${input('buyer_email', 'Email', d.buyer.email, 'email', 'required')}${input('buyer_phone', 'Contact number', d.buyer.phone, 'tel', 'required')}</div>${socialFields(d.buyer)}</div>
    <div class="subsection" id="edit-delivery" ${d.method === 'pickup' ? 'hidden' : ''}><h3>Delivery recipient & address</h3><div class="field-row">${input('recipient_name', 'Recipient name', d.recipient?.name, 'text', d.method === 'delivery' ? 'required' : '')}${input('recipient_phone', 'Recipient contact number', d.recipient?.phone, 'tel', d.method === 'delivery' ? 'required' : '')}</div>${select('locality', 'Covered city / barangay', option('', 'Select location', d.address?.locality) + localityOptions.map(locality => option(locality, locality, d.address?.locality)).join(''), `id="edit-locality" ${d.method === 'delivery' ? 'required' : ''}`)}${input('line1', 'Street address / building', d.address?.line1, 'text', d.method === 'delivery' ? 'required' : '')}<div class="field-row">${input('line2', 'Unit / floor / additional address', d.address?.line2)}${input('postal_code', 'Postal code', d.address?.postal_code)}</div></div>
    <div class="subsection">${textarea('instructions', 'Fulfillment instructions', d.instructions)}${input('delivery_fee', 'Delivery fee override · PHP', amount(d.method === 'pickup' ? 0 : d.delivery_cents), 'number', 'required min="0" step="0.01" data-edit-value', 'The zone fee is suggested when the location changes. You may adjust it for this order.')}<div id="edit-totals"></div><p class="help-text">The total shown is an estimate. Save changes checks prices and availability automatically. If the total changes, you’ll be asked to confirm the old and new totals. Paid-order differences are settled directly with the customer.</p><div id="edit-save-notice"></div>${textarea('reason', 'Reason for these changes · optional', d.reason, 'Leave blank if no note is needed. N/A will be recorded; the changes, staff member, and time are still kept in history.', 'maxlength="4000"')}</div>
    <div class="dialog-actions"><button type="button" class="button button-secondary" data-action="back-order">Back</button><button type="submit" class="button" id="save-order-edit">Save changes</button></div></form>`);
  updateEditPreview();
}
function editChanges() {
  const draft = clone(editDraft);
  if (draft.method === 'pickup') { draft.recipient = null; draft.address = null; draft.delivery_cents = 0; }
  const changes = {};
  for (const key of ['fulfillment_date', 'method', 'buyer', 'recipient', 'address', 'instructions', 'delivery_cents']) if (stable(draft[key]) !== stable(activeOrder[key])) changes[key] = draft[key];
  const items = draft.items.map(({ product_id, quantity, selections }) => ({ product_id, quantity, selections }));
  const originals = activeOrder.items.map(item => ({ product_id: item.product_id, quantity: item.quantity, selections: item.selections || {} }));
  if (stable(items) !== stable(originals)) changes.items = items;
  return changes;
}
function validateEdit() {
  if (!editDraft.items.length) throw new Error('An order must contain at least one product. Use cancellation to close the order.');
  for (const item of editDraft.items) {
    const original = activeOrder.items[item.originalIndex];
    if (original && configKey(original) === configKey(item)) continue;
    const product = state.products.find(p => p.id === item.product_id);
    for (const group of product?.option_groups || []) {
      if (Object.values(item.selections[group.id] || {}).reduce((sum, count) => sum + Number(count), 0) !== group.required_count) throw new Error(`${product.name}: select exactly ${group.required_count} choices for ${group.label} per unit.`);
    }
  }
  const socialError = socialContactMessage(editDraft.buyer.social_platform, editDraft.buyer.social_username, { required: false });
  if (socialError) throw new Error(socialError);
}
function updateEditPreview() {
  const subtotal = editDraft.items.reduce((sum, item) => sum + editItemPrice(item) * item.quantity, 0);
  const discount = savedPromoDiscount(subtotal);
  const fee = editDraft.method === 'pickup' ? 0 : editDraft.delivery_cents;
  editDraft.items.forEach((item, index) => { const element = $(`#edit-price-${index}`); if (element) element.textContent = `${money(editItemPrice(item))} per unit · ${money(editItemPrice(item) * item.quantity)}`; });
  $('#edit-totals').innerHTML = totals({ ...activeOrder, subtotal_cents: subtotal, discount_cents: discount, delivery_cents: fee, total_cents: subtotal - discount + fee });
}

function orderEditorSnapshot(){
  const form=$('#dialog-body [data-form="order-edit"],#dialog-body [data-form="order-contact"]');
  if(!form||!modal.open||!activeOrder)return null;
  let snapshot;
  if(form.dataset.form==='order-edit'){captureEdit();snapshot=stable({changes:editChanges(),reason:editDraft.reason});}
  else snapshot=stable([...form.elements].filter(el=>el.name&&!['submit','button'].includes(el.type)).map(el=>[el.name,el.type==='checkbox'?el.checked:el.value]));
  return {form,id:activeOrder.id,type:form.dataset.form,snapshot};
}
function rememberOrderEditor(){const current=orderEditorSnapshot();orderEditBaseline=current?{id:current.id,type:current.type,snapshot:current.snapshot}:null;}
async function canLeaveOrderEditor(){
  const current=orderEditorSnapshot();if(!current)return true;
  if(current.form.dataset.busy==='true'){toast('Please wait for the order to finish saving.');return false;}
  if(!orderEditBaseline||current.id!==orderEditBaseline.id||current.type!==orderEditBaseline.type||current.snapshot===orderEditBaseline.snapshot)return true;
  const discard=await confirmDialog('Your changes have not been saved. Discard them?',{title:'Unsaved order changes',confirmLabel:'Discard changes',cancelLabel:'Keep editing',parentDialog:modal});
  return discard&&current.form.isConnected&&activeOrder?.id===current.id;
}
function stable(value) {
  if (Array.isArray(value)) return JSON.stringify(value.map(v => JSON.parse(stable(v))));
  if (value && typeof value === 'object') return JSON.stringify(Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== '').sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => [key, JSON.parse(stable(val))])));
  return JSON.stringify(value ?? null);
}

function validDateList(value, title) {
  const dates = [...new Set(list(value))];
  if (dates.some(date => !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T12:00:00Z`).getTime()) || new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date)) throw new Error(`${title}: a selected date is invalid. Reload shop settings and select the date again.`);
  return dates.sort();
}
function orderMutationPayload(extra = {}) {
  return { order_id: activeOrder.id, revision: activeOrder.revision, idempotency_key: uid(), ...extra };
}
async function updateActive(action, payload) {
  const userId=staffUserId,originForm=$('#dialog-body form'),orderId=payload.order_id;
  const result = await api(action, payload);
  if(userId!==staffUserId)return;
  const index=state.orders.findIndex(order=>order.id===result.id);if(index>=0)state.orders[index]=result;
  const sameOrder=activeOrder?.id===orderId;
  if(sameOrder)activeOrder=result;
  posController?.updateOrder(result);
  if(sameOrder&&modal.open&&(!originForm||originForm.isConnected))renderOrderDialog();
  const savedView=sameOrder?$('#print-order'):null;
  if(savedView&&['approve_payment','reject_payment','pos_record_delivery_payment','pos_reject_delivery_receipt'].includes(action))savedView.insertAdjacentHTML('beforebegin','<div class="notice" role="status">Payment review saved. <button type="button" class="button button-secondary" data-action="next-payment-review">Review next receipt</button></div>');
  const success=action==='send_pickup_reminder'?'Pickup reminder queued. Check Email delivery for its status.':'Order updated.';
  try{await refresh();if(userId===staffUserId)toast(success);}
  catch{if(userId!==staffUserId)return;const message=action==='send_pickup_reminder'?'Pickup reminder queued. The dashboard could not refresh. Refresh orders when your connection returns.':'Order saved. The dashboard could not refresh. Refresh orders when your connection returns.';
    if(savedView?.isConnected&&modal.open)savedView.insertAdjacentHTML('beforebegin',`<p class="notice" role="status">${esc(message)}</p>`);else toast(message);}

}
async function loadTeam() {
  if (!state.connected) return;
  const userId=staffUserId;
  const members=await api('list_staff');
  if(userId!==staffUserId||!state.connected||!owner())return;
  state.staff=members;render();
}
async function onAction(button) {
  if(button.dataset.action==='review-email-alert'){
    const row=state.email_status.find(entry=>entry.id===button.dataset.id);
    if(!row)throw new Error('Refresh the dashboard and try again.');
    await api('review_email_alert',{id:row.id,status:row.status,attempts:row.attempts,last_error:row.last_error});
    await refresh();render();toast('Notification acknowledged and dismissed.');return;
  }
  if (button.disabled) return;
  const action = button.dataset.action;
  const id = button.dataset.id;
  const index = Number(button.dataset.index);
  switch (action) {
    case 'bulk-quantities': {
      if (!state.inventoryDates.length) throw new Error('Select dates before applying a quantity to all flavors.');
      state.inventoryDrafts = bulkQuantityDrafts(stockProducts(), $('[name="bulk_quantity"]').value, state.inventoryDrafts);
      updateInventoryProducts(); break;
    }
    case 'inherit-box-limit': state.inventoryDrafts[boxLimitKey] = inheritBoxLimit; updateInventoryProducts(); $('#daily-box-capacity')?.focus(); break;
    case 'unlimit-quantity': state.inventoryDrafts[id] = ''; updateInventoryProducts(); $(`[data-quantity-id="${CSS.escape(id)}"]`)?.focus(); break;
    case 'reset-quantities': monthDrafts.clear(state.inventoryMonth);state.inventoryDrafts = {}; updateInventoryProducts(); break;
    case 'close-dialog': closeDialog(); break;
    case 'refresh': await Promise.all([refresh(), visitorPoller.refresh()]); toast('Dashboard refreshed.'); break;
    case 'upcoming': state.filters={search:'',payment:'',fulfillment:'',date:'',method:'',refund:'',upcoming:true};state.orderTaskView='all';state.selectedOrderId=null;state.printSelection.clear();state.orderPage=0;state.view='orders';render();break;
    case 'clear-filters': state.orderPage=0;state.filters = { search: '', payment: '', fulfillment: '', date: '', method: '', refund: '', upcoming: false }; state.printSelection.clear(); render(); break;
    case 'clear-print-selection': state.printSelection.clear(); syncOrderPrintSelection(); break;
    case 'print-selected-orders': {
      const selected=new Set(state.printSelection),filters=orderFilters(),scoped=state.scopedReads;
      if(selected.size)await printOrderSlips(async()=>{
        const matches=scoped?(await api('admin_order_ids',filters)).ids:filteredOrders().map(order=>order.id);
        return loadPrintOrders(matches.filter(id=>selected.has(id)));
      }, { products: state.products, settings: state.settings });
      break;
    }
    case 'order-page': state.orderPage=Math.max(0,state.orderPage+Number(button.dataset.direction));await requestOrderPage();break;
    case 'select-matching-orders': {const filters=orderFilters(),key=JSON.stringify(filters),result=await api('admin_order_ids',filters);if(state.view==='orders'&&JSON.stringify(orderFilters())===key){state.printSelection=new Set(result.ids);syncOrderPrintSelection();}break;}
    case 'clear-product-filters':
      state.productFilters = { search: '', status: '', category: '' };
      $$('[data-product-filter]').forEach(control => { control.value = ''; });
      updateProductResults(); $('#product-search').focus(); break;
    case 'inventory-whole-month': {
      state.inventoryDates=calendarMonthDays(state.inventoryMonth).filter(d=>d && d>=manilaDate()); render(); break;
    }
    case 'inventory-range': {
      const from=$('[name="quantity_from"]').value,to=$('[name="quantity_to"]').value;
      if (!from || !to || from>to || from<manilaDate() || !from.startsWith(state.inventoryMonth) || !to.startsWith(state.inventoryMonth)) throw new Error('Choose a valid future date range within the selected month.');
      state.inventoryDates=calendarMonthDays(state.inventoryMonth).filter(d=>d && d>=from && d<=to);render();break;
    }
    case 'edit-flavor-menu': editFlavorMenu(id); break;
    case 'new-product': openProduct(); break;
    case 'edit-product': openProduct(id); break;
    case 'duplicate-product': duplicateProduct(id); break;
    case 'delete-product': {
      if(!owner())return;
      const product=state.products.find(p=>p.id===id);if(!product)return;
      const affected=state.products.filter(p=>!p.deleted_at&&p.kind==='set'&&p.box_flavors?.includes(id));
      const detail=product.kind==='flavor' ? ' Boxes containing this flavor will become unavailable to order.'+(affected.length?' Affected boxes: '+affected.map(p=>p.name).join(', ')+'.':'') : ' This product will no longer be offered for new orders.';
      if(!await confirmDialog('Delete '+product.name+'?'+detail+' Existing orders and saved records will be preserved.',{title:'Delete '+(product.kind==='flavor'?'flavor':'product'),confirmLabel:'Delete',cancelLabel:'Keep item'}))return;
      await api('delete_product',{id});catalogDraft.clear();closeDialog();await refresh();toast('Item deleted. Existing orders and records are preserved.');break;
    }
    case 'categories': categoriesDialog(); break;
    case 'reorder-products': catalogOrderDialog('products'); break;
    case 'new-category': categoryDialog(); break;
    case 'edit-category': categoryDialog(id); break;
    case 'delete-category': showDialog('Remove category', `<form data-form="delete-category" data-id="${esc(id)}">${formError}<p class="muted">Remove this category? Its products keep their other categories and inventory. Those with no categories still appear under All.</p>${actions('Remove category')}</form>`); break;
    case 'add-group': {
      captureProduct();
      const questions = productDraft.box_questions ||= [];
      questions.push({ id: uid(), label: '', required_count: 1, choices: [1,2].map(() => ({ id: uid(), label: '', surcharge_cents: 0, active: true })) });
      refreshBoxQuestions(`[name="group_label_${questions.length-1}"]`); break;
    }
    case 'add-insulated-bag': {
      captureProduct();
      const questions = productDraft.box_questions ||= [];
      if (questions.some(question => question.id === INSULATED_BAG_QUESTION_ID)) break;
      questions.push(insulatedBagQuestion());
      refreshBoxQuestions(`[name="insulated_price_${questions.length - 1}"]`);
      break;
    }
    case 'remove-group':
      captureProduct(); productDraft.box_questions.splice(index, 1); refreshBoxQuestions('[data-action="add-group"]'); break;
    case 'add-choice': {
      captureProduct(); const choices = productDraft.box_questions[index].choices;
      choices.push({ id: uid(), label: '', surcharge_cents: 0, active: true });
      refreshBoxQuestions(`[name="choice_label_${index}_${choices.length-1}"]`); break;
    }
    case 'remove-choice': {
      captureProduct(); const group = Number(button.dataset.group);
      productDraft.box_questions[group].choices.splice(index, 1); refreshBoxQuestions(`[data-action="add-choice"][data-index="${group}"]`); break;
    }
    case 'remove-photo': captureProduct(); productDraft.photos.splice(index, 1); updateProductPhotos(); break;
    case 'new-zone': zoneDialog(); break;
    case 'edit-zone': zoneDialog(id); break;
    case 'new-promo': promoDialog(); break;
    case 'edit-promo': promoDialog(id); break;
    case 'delete-promo': deletePromoDialog(id); break;
    case 'edit-team-access': {
      const form=$('[data-form="staff"]'),person=state.staff.find(member=>member.user_id===id);
      if(form&&person&&owner()){setTeamEditor(form,person);form.elements.role.focus();}
      break;
    }
    case 'load-team': await loadTeam(); break;
    case 'order-view': state.orderPage=0;state.selectedOrderId=null;state.orderTaskView=button.dataset.orderView;state.filters={search:'',payment:'',fulfillment:'',date:'',method:'',refund:'',upcoming:false};state.printSelection.clear();state.view='orders';render();$('[data-order-view="'+state.orderTaskView+'"]')?.focus({preventScroll:true});break;
    case 'select-order': selectQuickOrder(id);break;
    case 'close-quick-order': closeQuickOrder();break;
    case 'quick-order': await quickOrderAction(id,button.dataset.intent);break;
    case 'open-order': await openOrder(id); break;
    case 'back-order': if(reviewQueueOnly()&&$('#dialog-body [data-operation="approve_payment"]')){await closeDialog();break;} if(await canLeaveOrderEditor())renderOrderDialog(); break;
    case 'retry-review-receipt': await loadReviewReceipt(button.closest('#review-receipt,#proof-viewer'),activeOrder);break;
    case 'next-payment-review': await openNextPaymentReview(button);break;
    case 'payment-approve': orderActionDialog('approve_payment'); break;
    case 'payment-reject': orderActionDialog('reject_payment'); break;
    case 'cancel-order': orderActionDialog('cancel_order'); break;
    case 'refund-label': orderActionDialog('set_refund_label'); break;
    case 'send-pickup-reminder': {
      button.dataset.requestKey ||= uid();
      await updateActive('send_pickup_reminder', orderMutationPayload({idempotency_key:button.dataset.requestKey})); break;
    }
    case 'fulfill-order': {
      if (activeOrder.refund_label) { toast('Remove the Refund label before updating fulfillment progress.'); break; }
      const status = $('#next-fulfillment').value;
      if (status === activeOrder.fulfillment_status) { toast('This order already has that fulfillment status.'); break; }
      await updateActive('set_fulfillment', orderMutationPayload({ status })); break;
    }
    case 'view-proof': {
      button.disabled=true;
      try{await loadReviewReceipt($('#proof-viewer'),activeOrder);}finally{if(button.isConnected)button.disabled=false;}
      break;
    }
    case 'retry-pos': $('#pos-manager')?.remove();render();break;
    case 'toggle-delivery-review': showDeliveryReview(activeOrder,button.form.dataset.decision!=='reject');break;
    case 'pos-delivery-receipt': if(staffHas(state,'pos'))await enterPOS(activeOrder.id,'delivery');else showDeliveryReview(activeOrder);break;
    case 'pos-receipt': await enterPOS(activeOrder.id,'receipt');break;
    case 'edit-order': if(['direct','in_person'].includes(activeOrder.order_source)){await enterPOS(activeOrder.id,'edit');}else startEditOrder(); break;
    case 'edit-contact': contactDialog(); break;
    case 'change-edit-options': {
      const item = editDraft.items[index];
      const product = state.products.find(p => p.id === item.product_id);
      const fields = button.closest('.edit-options');
      item.preserve_configuration = false;
      fields.innerHTML = editOptionFields(item, index, product.option_groups);
      fields.tabIndex = -1;
      fields.focus({ preventScroll: true });
      break;
    }
    case 'add-edit-item': captureEdit(); { const product = state.products.find(p => p.active) || state.products[0]; editDraft.items.push({ product_id: product.id, quantity: product.min_quantity || 1, selections: newSelections(product) }); } renderEditOrder(); break;
    case 'remove-edit-item': captureEdit(); editDraft.items.splice(index, 1); renderEditOrder(); break;
    case 'print-order': await printOrderSlips(activeOrder, { products: state.products, settings: state.settings }); break;
    case 'export-orders': await exportOrders(); break;
  }
}
function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
async function exportOrders() {
  const orders=state.scopedReads?(await api('admin_order_export',orderFilters())).orders:filteredOrders();
  if (!orders.length) { toast('There are no matching orders to export.'); return; }
  const rows = [['Order reference', 'Placed at (Asia/Manila)', 'Fulfillment date', 'Method', 'Payment status', 'Fulfillment status', 'Refund label', 'Buyer name', 'Buyer email', 'Buyer phone', 'Recipient name', 'Recipient phone', 'Address', 'Items', 'Subtotal PHP', 'Discount PHP', 'Delivery PHP', 'Current total PHP', 'Originally approved PHP', 'Payment reference', 'Instructions']];
  orders.forEach(o => rows.push([o.reference, dateTime(o.created_at), o.fulfillment_date, label(o.method), label(o.payment_status), label(fulfillmentStatus(o)), o.refund_label ? 'Yes' : 'No', o.buyer?.name, o.buyer?.email, o.buyer?.phone, o.recipient?.name, o.recipient?.phone, [o.address?.line1, o.address?.line2, o.address?.locality, o.address?.postal_code].filter(Boolean).join(', '), o.items.map(item => `${item.name} × ${item.quantity}${selectionText(item) ? ` (${selectionText(item)})` : ''}`).join('; '), amount(o.subtotal_cents), amount(o.discount_cents), amount(o.delivery_cents), amount(o.total_cents), o.paid_amount_cents == null ? '' : amount(o.paid_amount_cents), o.payment_reference, o.instructions]));
  const blob = new Blob(['\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = `elio-orders-${manilaDate()}.csv`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.addEventListener('click', async event => {
  const view = event.target.closest('[data-view]');
  if(view&&!canVisit(state,view.dataset.view)){event.preventDefault();return;}
  if(view&&state.view==='pos'&&view.dataset.view!=='pos'&&posController&&!posController.canLeave())return;
  if(view&&state.view==='settings'&&view.dataset.view!==state.view&&!await settingsDraft.canLeave())return;
  if(view && state.view==='website-photos' && view.dataset.view!==state.view){const manager=$('#website-photos-manager');if(manager?.dataset.busy==='true'){toast('Please wait for the website changes to finish saving.');return;}if(manager?.dataset.dirty==='true'&&!await confirmDialog('Discard your unsaved website changes?',{title:'Unsaved website changes',confirmLabel:'Discard changes',cancelLabel:'Keep editing'}))return;}
  if(view && state.view==='maintenance' && view.dataset.view!==state.view){const manager=$('#maintenance-manager');if(manager?.dataset.busy==='true'){toast('Please wait for maintenance settings to save.');return;}if(manager?.dataset.dirty==='true'&&!await confirmDialog('Discard unsaved maintenance settings?',{title:'Unsaved maintenance settings',confirmLabel:'Discard changes',cancelLabel:'Keep editing'}))return;}
  if(view && state.view==='affiliates' && view.dataset.view!==state.view){
    const manager=$('#affiliates-manager');
    if(manager?.dataset.busy==='true'){toast('Please wait for the affiliate payment or changes to finish saving.','error');return;}
    if(manager?.dataset.dirty==='true' && !await confirmDialog('Leave affiliates and discard these unsaved changes?',{title:'Unsaved affiliate changes',confirmLabel:'Discard changes',cancelLabel:'Keep editing'}))return;
  }
  if(view && state.view==='accounting' && view.dataset.view!==state.view){
    const manager=$('#accounting-manager');
    if(manager?.dataset.busy==='true'){toast('Please wait for accounting to finish saving.','error');return;}
    if(manager?.dataset.dirty==='true' && !await confirmDialog('Leave accounting and discard these unsaved changes?',{title:'Unsaved accounting entry',confirmLabel:'Discard changes',cancelLabel:'Keep editing'}))return;
  }
  if(view?.dataset.newsletterTab)newsletterAdmin.selectTab(view.dataset.newsletterTab);
  if (view) { if(compactNavigation.matches&&dashboardNavigation&&$('#admin-nav').contains(view)){dashboardNavigation.open=false;dashboardNavigation.querySelector('summary')?.focus();} if(view.dataset.view==='pos'||location.hash==='#pos'){const url=new URL(location.href);url.hash=view.dataset.view==='pos'?'pos':'';url.searchParams.delete('order');url.searchParams.delete('section');history.replaceState(null,'',url);} state.view = view.dataset.view; state.productFilters = { search: '', status: '', category: '' }; render(); if (state.view === 'analytics' && state.connected) { try { await refresh(); } catch (error) { toast('Analytics could not refresh. The last loaded figures are shown. ' + error.message, 'error'); } } if (state.view === 'team' && state.connected && state.role === 'owner') { try { await loadTeam(); } catch (error) { toast(error.message, 'error'); } } return; }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  event.preventDefault();
  if (button.dataset.busy === 'true') return;
  button.dataset.busy = 'true';
  try { await onAction(button); } catch (error) { toast(error.message || 'Something went wrong. Please try again.', 'error'); } finally { button.dataset.busy = 'false'; }
});
document.addEventListener('input', event => {
  const target = event.target;
  if(target.id==='promo-search'){state.promoSearch=target.value;syncPromoStatuses();return;}
  if (target.closest('[data-form="flavor-headings"]')) {
    state.headingDraftRevision ??= Number(target.form.dataset.editRevision);
    state.headingDraft = Object.fromEntries(['current','next','collection'].map(key => [key, fieldValue(target.form, key)]));
    $('[data-heading-preview]', target.closest('.field')).textContent = target.value.trim() + (target.dataset.headingMonth ? ` — ${monthLabel(target.dataset.headingMonth)}` : '');
  }
  if (target.hasAttribute('data-quantity-id')) {
    const id = target.dataset.quantityId;
    state.inventoryDrafts[id] = target.value;
    target.placeholder = 'No limit';
    if (id === boxLimitKey) $('#box-limit-status').textContent = boxLimitSelection(state.inventoryDates, state.daily_box_limits, state.inventoryDrafts, monthlyBoxDefault(), state.quantityMode).status;
    else $('[data-quantity-status]', target.closest('[data-quantity-product]')).textContent = quantityStatus(quantitySelection(id, state.inventoryDates, state.inventory, state.inventoryDrafts, state.quantityMode), state.inventoryDates);
    $('#quantity-save-summary').textContent = inventorySaveSummary();
  }
  if (target.closest('[data-form="order-edit"]')) $('#edit-save-notice').innerHTML = '';
  if (target.dataset.productFilter === 'search') {
    state.productFilters.search = target.value;
    updateProductResults();
    return;
  }
  if (target.dataset.filter) {
    state.printSelection.clear();
    state.filters[target.dataset.filter] = target.type === 'checkbox' ? target.checked : target.value;
    if(state.scopedReads){state.orderPage=0;rememberOrderView();clearTimeout(orderSearchTimer);if(target.dataset.filter==='search'){showOrderLoading();orderSearchTimer=setTimeout(()=>void requestOrderPage(),250);}else void requestOrderPage();return;}
    const orders = filteredOrders();
    $('#order-table').innerHTML = orderTable(orders);
    $('#order-count').textContent = `${orders.length} orders`;if(state.selectedOrderId&&!orders.some(o=>o.id===state.selectedOrderId))state.selectedOrderId=null;syncOrderQuickPanel();
    syncOrderPrintSelection();rememberOrderView();
  }
  if (target.hasAttribute('data-edit-value') && editDraft) { captureEdit(); updateEditPreview(); }
});
document.addEventListener('change', async event => {
  const target = event.target;
  try {
    if(target.closest('[data-form="flavor-lineup"]')&&target.type==='checkbox'){
      const form=target.form, draft={flavor_ids:$$('[name=flavor_ids]:checked',form).map(el=>el.value),published:fieldChecked(form,'published'),expected_flavor_ids:JSON.parse(fieldValue(form,'expected_flavor_ids')),expected_published:fieldValue(form,'expected_published')==='true'};
      state.lineupDrafts[form.dataset.month]=draft;
      const dirty=lineupChanged(draft,{flavor_ids:draft.expected_flavor_ids,published:draft.expected_published});
      $('.lineup-status',form).textContent=`${draft.flavor_ids.length} selected${dirty?' · Unsaved changes':''}`;
      $('button[type=submit]',form).disabled=Boolean(ownerLocked())||!dirty;return;
    }
    if (target.id === 'menu-cover-photo') {
      const form=target.form, file=target.files[0]; if (!file) return;
      validatePhoto(file);
      toast('Converting and uploading ' + file.name + '…');
      const controls=[...form.elements], disabled=controls.map(c=>c.disabled); form.dataset.busy='true'; controls.forEach(c=>c.disabled=true);
      try { const result=await upload(file,{kind:'product'}); if (!safeImage(result.url)) throw new Error('The photo upload did not return a valid URL.');
        if(form.isConnected){const photos=JSON.parse(fieldValue(form,'photos')||'[]');form.elements.photos.value=JSON.stringify([result.url,...photos.slice(1)]);$('#menu-photo-preview').innerHTML=`<img src="${esc(result.url)}" alt="New flavor cover" style="width:110px;height:90px;object-fit:cover;border-radius:8px">`;}
      } finally {form.dataset.busy='false';controls.forEach((c,i)=>c.disabled=disabled[i]);} return;
    }
    if (target.id === 'quantity-mode') {
      state.quantityMode=target.value;
      if (state.quantityMode === 'fill_unconfigured' && state.inventoryDrafts[boxLimitKey] === inheritBoxLimit) delete state.inventoryDrafts[boxLimitKey];
      updateInventoryProducts();
      return;
    }
    if (target.id === 'inventory-month') {
      if(state.inventorySaving){target.value=state.inventoryMonth;return;}
      monthDrafts.remember(state.inventoryMonth,{dates:state.inventoryDates,drafts:state.inventoryDrafts,mode:state.quantityMode});
      state.inventoryMonth=target.value;
      const saved=monthDrafts.restore(state.inventoryMonth,{today:manilaDate(),productIds:[boxLimitKey,...stockProducts().filter(p=>!p.deleted_at).map(p=>p.id)],months:menuMonths(state,manilaDate()).map(month=>month.slice(0,7))});
      state.inventoryDates=saved.dates;state.inventoryDrafts=saved.drafts;state.quantityMode=saved.mode;render();
      if(saved.adjusted)toast('Your quantity draft was adjusted for the current dates and monthly lineup. Review it before saving.');return;
    }
    if (target.id === 'select-print-orders') {
      filteredOrders().forEach(order => target.checked ? state.printSelection.add(order.id) : state.printSelection.delete(order.id));
      syncOrderPrintSelection(); return;
    }
    if (target.hasAttribute('data-print-order')) {
      if (target.checked) state.printSelection.add(target.dataset.printOrder);
      else state.printSelection.delete(target.dataset.printOrder);
      syncOrderPrintSelection(); return;
    }
    if (target.id === 'promo-status-filter') {
      state.promoFilter = target.value;
      syncPromoStatuses();
      return;
    }
    if (target.dataset.productFilter && target.tagName === 'SELECT') {
      state.productFilters[target.dataset.productFilter] = target.value;
      updateProductResults();
      return;
    }
    if (target.name === 'social_platform' && target.closest('[data-form="order-edit"], [data-form="order-contact"]')) {
      syncAdminSocial(target.form);
      if (target.closest('[data-form="order-edit"]')) $('#edit-save-notice').innerHTML = '';
    }
    if (target.id === 'analytics-period') {
      const period = target.value;
      const previousRange = state.analyticsFilter.period === 'custom' ? state.analyticsFilter : analyticsDateRange(state.analyticsFilter.period, manilaDate());
      state.analyticsFilter = { period, ...(period === 'custom' ? { start: previousRange.start || manilaDate(), end: previousRange.end || manilaDate() } : analyticsDateRange(period, manilaDate())) };
      render(); $('#analytics-period')?.focus();
      return;
    }
    if (target.name === 'inventory_dates') { state.inventoryDates = calendarDates(target.value); updateInventoryProducts(); }
    if (target.id === 'promo-kind') {
      target.form.elements.namedItem('cap').disabled = target.value !== 'percent';
      const value = $('#promo-value');
      value.previousSibling.textContent = target.value === 'percent' ? 'Discount percentage' : 'Discount · PHP';
      value.value = ''; value.min = target.value === 'percent' ? '1' : '.01'; value.step = target.value === 'percent' ? '1' : '.01';
      if (target.value === 'percent') value.max = '100'; else value.removeAttribute('max');
    }
    if (target.id === 'product-photos') {
      const form = target.closest('form');
      if (form.dataset.busy === 'true' || ownerLocked()) return;
      captureProduct();
      const draft = productDraft, files = [...target.files];
      if (!files.length) return;
      if (files.length + draft.photos.length > 20) throw new Error('Use up to 20 photos per item.');
      files.forEach(validatePhoto);
      form.dataset.busy = 'true';
      const controls = [...form.querySelectorAll('input,select,textarea,button')];
      const disabled = controls.map(control => control.disabled);
      controls.forEach(control => { control.disabled = true; });
      let failure = '';
      try {
        for (const file of files) {
          toast('Converting and uploading ' + file.name + '…');
          const result = await upload(file, { kind: 'product' });
          if (!safeImage(result.url)) throw new Error('The upload service did not return a valid image URL.');
          draft.photos.push(result.url);
        }
      } catch (error) { failure = error.message; }
      finally {
        form.dataset.busy = 'false';
        controls.forEach((control, index) => { control.disabled = disabled[index]; });
        // Closing or switching dialogs during upload must not reopen an old editor.
        if (modal.open && productDraft === draft && form.isConnected) {
          updateProductPhotos();
          target.value = '';
          if (failure) $('.form-error', modal).textContent = failure + ' Successfully uploaded photos remain in this draft.';
          else { $('.form-error', modal).textContent = ''; toast('Photos uploaded. Save the item to keep your changes.'); }
        }
      }
    }
    if (target.hasAttribute('data-edit-product')) {
      captureEdit();
      const index = Number(target.dataset.editProduct);
      const product = state.products.find(p => p.id === target.value);
      editDraft.items[index] = { product_id: product.id, quantity: product.min_quantity || 1, selections: newSelections(product) };
      renderEditOrder();
    }
    if (target.id === 'edit-method') {
      captureEdit();
      editDraft.delivery_cents = editDraft.method === 'pickup' ? 0 : state.zones.find(zone => zone.active && zone.localities.includes(editDraft.address.locality))?.fee_cents || 0;
      renderEditOrder();
    }
    if (target.id === 'edit-locality') {
      captureEdit();
      editDraft.delivery_cents = state.zones.find(zone => zone.active && zone.localities.includes(target.value))?.fee_cents || 0;
      $('[name="delivery_fee"]', target.form).value = amount(editDraft.delivery_cents); updateEditPreview();
    }
  } catch (error) { toast(error.message, 'error'); }
});

document.addEventListener('submit', async event => {
  const analyticsForm = event.target.closest('#analytics-filters');
  if (analyticsForm) {
    event.preventDefault();
    const start = fieldValue(analyticsForm, 'start');
    const end = fieldValue(analyticsForm, 'end');
    if (!analyticsForm.reportValidity()) return;
    if (!start || !end || end > manilaDate() || buildAnalytics([], { start, end, today: manilaDate() }).invalidRange) {
      $('#analytics-filter-error').textContent = 'Choose valid dates, with the end on or after the start and no later than today.';
      return;
    }
    state.analyticsFilter = { period: 'custom', start, end };
    render(); $('#analytics-period')?.focus();
    return;
  }
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  if (form.dataset.busy === 'true') return;
  const errorBox = $('.form-error', form);
  errorBox.textContent = '';
  if (form.dataset.form==='production-range') {
    try {const range={from:fieldValue(form,'from'),to:fieldValue(form,'to')};buildProduction(state.orders,range.from,range.to);state.productionRange=range;state.productionMode=$('[data-production-picker]',form).dataset.mode;render();}catch(error){errorBox.textContent=error.message;}return;
  }
  if (!state.connected) { errorBox.textContent = 'Complete backend setup and sign in as an authorized team member before saving.'; return; }
  if (!form.reportValidity()) return;
  form.dataset.busy = 'true';
  const submit = event.submitter || $('button[type="submit"]', form); const previousText = submit.textContent;
  const productControls = ['product','settings'].includes(form.dataset.form) ? $$('input,select,textarea,button',form).filter(el => !el.disabled) : [];
  productControls.forEach(el => el.disabled = true);
  submit.disabled = true; submit.textContent = 'Saving…';
  try {
    await submitForm(form, event.submitter);
  } catch (error) {
    errorBox.textContent = error.message || 'Your changes could not be saved. Please try again.';
    errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } finally { form.dataset.busy = 'false'; productControls.forEach(el => el.disabled = false); submit.disabled = false; submit.textContent = previousText; }
});
async function submitForm(form, submitter) {
  const type = form.dataset.form;
  switch (type) {
    case 'flavor-headings': {
      const flavor_headings = Object.fromEntries(['current','next','collection'].map(key => [key, fieldValue(form,key)]));
      if (Object.values(flavor_headings).some(value => !value || value.length > 80)) throw new Error('Enter headings of 1–80 characters.');
      await api('save_settings', { settings: { flavor_headings }, ...editorVersion(form) });
      delete state.headingDraft; delete state.headingDraftRevision; await refresh(); toast('Website headings saved.'); break;
    }
    case 'flavor-menu-editor': {
      const payload = { ...Object.fromEntries(['id','name','tagline','description','expected_month'].map(key => [key,fieldValue(form,key)])), ...editorVersion(form) };
      payload.expected_current_month = form.dataset.expectedCurrentMonth === 'true';
      payload.expected_next_month = form.dataset.expectedNextMonth === 'true';
      payload.category_ids=$$('[name=category_ids]:checked',form).map(el=>el.value);
      payload.collection_details=readFlavorDetails(form);
      payload.texture_video_path=fieldValue(form,'texture_video_path')||null;
      payload.current_month = fieldChecked(form,'current_month'); payload.next_month = fieldChecked(form,'next_month'); payload.hidden = fieldChecked(form,'hidden'); payload.photos = JSON.parse(fieldValue(form,'photos') || '[]');
      const controls=$$('input,select,textarea,button',form),disabled=controls.map(el=>el.disabled);controls.forEach(el=>el.disabled=true);
      try {
        if(payload.id){
          const impact=await api('flavor_removal_impact',payload);
          if(!form.isConnected||!modal.open)break;
          if(impact.months.length&&!await confirmFlavorRemoval({heading:payload.name,items:impact.months.map(m=>({...m,label:monthLabel(m.month)})),description:'Removing this flavor stops new orders and clears its unsold stock for the months below.',saveLabel:'Save flavor'}, {parentDialog:modal,returnFocus:$('button[type=submit]',form)}))break;
        }
        if(!form.isConnected||!modal.open)break;
        await api('save_flavor_editor',payload); catalogDraft.clear();closeDialog(); await refresh(); toast('Flavor and menu placements saved.');
      } finally {controls.forEach((el,i)=>el.disabled=disabled[i]);}
      break;
    }
    case 'flavor-lineup': {
      const payload={month:form.dataset.month,expected_month:form.dataset.current,flavor_ids:$$('[name=flavor_ids]:checked',form).map(el=>el.value),published:fieldChecked(form,'published'),expected_flavor_ids:JSON.parse(fieldValue(form,'expected_flavor_ids')),expected_published:fieldValue(form,'expected_published')==='true'};
      const controls=$$('input',form),disabled=controls.map(el=>el.disabled);controls.forEach(el=>el.disabled=true);
      try {
        const impact=await api('preview_flavor_lineup',payload);
        if(!form.isConnected)break;
        if(impact.removed.length&&!await confirmFlavorRemoval({heading:monthLabel(payload.month),items:impact.removed.map(f=>({...f,label:f.name})),description:'Removing these flavors stops new orders and clears their unsold stock for this month.'},{returnFocus:$('button[type=submit]',form)}))break;
        if(!form.isConnected)break;
        await api('save_flavor_lineup',payload);delete state.lineupDrafts[payload.month];await refresh();toast('Monthly lineup saved.');
      } finally {controls.forEach((el,i)=>el.disabled=disabled[i]);}
      break;
    }
    case 'product': {
      captureProduct();
      const publication = form.dataset.productPublication === 'true' && ['draft','publish'].includes(submitter?.value) ? submitter.value : null;
      const savedProduct = { ...productDraft, ...(productCopy ? { id: productCopy.id } : {}) };
      if (publication) {
        savedProduct.active = publication === 'publish';
        if (savedProduct.kind === 'flavor') savedProduct.collection_hidden = publication !== 'publish';
      }
      if (productDraft.kind === 'set' && productDraft.box_flavors.length !== 3) throw new Error('Choose three flavors for this fixed box.');
      if (productDraft.allow_same_day && productDraft.lead_days !== 0) throw new Error('Same-day orders require 0 full production days. Set full production days to 0, or turn off Allow same-day orders.');
      if (productDraft.label.enabled && !productDraft.label.text) throw new Error('Enter text for your product label, or turn the label off.');
      if ((productDraft.box_questions || []).some(question => !question.label || !question.choices.length || question.choices.some(choice => !choice.label))) throw new Error('Give every question a name and at least one named choice.');
      await api('save_product', { product: savedProduct, ...(productDraft.id ? { expected_revision: editRevision(productDraft) } : {}) });
      form.dataset.busy = 'false';
      catalogDraft.clear();closeDialog();
      try { await refresh(); } catch (error) { toast('Product saved. Refresh the dashboard to see it.'); return; }
      toast(publication === 'draft' ? 'Draft saved. This product is hidden.' : publication === 'publish' ? 'Product published.' : 'Product saved.'); break;
    }
    case 'category': await api('save_category', { ...editorVersion(form), category: { ...(form.dataset.id ? { id: form.dataset.id } : {}), name: fieldValue(form, 'name'), scope: catalogScope() } }); closeDialog(); await refresh(); toast('Category saved.'); break;
    case 'delete-category': await api('delete_category', { id: form.dataset.id }); closeDialog(); await refresh(); toast('Category removed. Products are preserved.'); break;
    case 'zone': {
      const localities = [...new Set(list(fieldValue(form, 'localities')))];
      if (!localities.length) throw new Error('Add at least one covered city / barangay location.');
      await api('save_zone', { ...editorVersion(form), zone: { ...(form.dataset.id ? { id: form.dataset.id } : {}), name: fieldValue(form, 'name'), description: fieldValue(form, 'description'), localities, fee_cents: cents(fieldValue(form, 'fee')), active: fieldChecked(form, 'active') } });
      closeDialog(); await refresh(); toast('Delivery zone saved.'); break;
    }
    case 'monthly-box-default': {
      const month = form.dataset.month, value = fieldValue(form, 'monthly_box_default').trim();
      const result = await api('save_monthly_box_default', { month, capacity:value === '' ? null : Number(value), expected:state.box_defaults?.[month] ?? null });
      state.box_defaults = result.box_defaults;
      render(); toast('Daily box default saved for '+monthLabel(month)+'.'); break;
    }
    case 'inventory-default': {
      const result = await api('save_inventory_default', { quantity: Number(fieldValue(form, 'inventory_default')), expected: state.inventory_default });
      Object.assign(state, result); render(); toast('Automatic daily stock saved. Existing daily quantities were kept.'); break;
    }
    case 'inventory': {
      const rows = quantitySaveRows(stockProducts(), state.inventory, state.inventoryDates, state.inventoryDrafts, manilaDate(), state.quantityMode);
      const limits = boxLimitChanges(state.inventoryDates, state.daily_box_limits, state.inventoryDrafts, state.quantityMode);
      const dateCount = state.inventoryDates.length;
      if (!rows.length && !limits.length) { monthDrafts.clear(state.inventoryMonth);state.inventoryDrafts = {}; state.inventoryDates = []; render(); toast('Quantities are already up to date.'); break; }
      const savingMonth=state.inventoryMonth,savingUser=staffUserId;state.inventorySaving=true;
      const controls = [...form.elements, ...$$('[data-view],#inventory-month,[data-action="inventory-whole-month"],[data-action="inventory-range"],[name="quantity_from"],[name="quantity_to"]')].filter(control => !control.disabled);
      controls.forEach(control => { control.disabled = true; });
      try {
        const result = limits.length
          ? await api('save_box_quantities', { rows, box_limits:limits, mode:state.quantityMode })
          : await api('save_inventory', { rows, mode:state.quantityMode });
        if(savingUser!==staffUserId)return;
        state.inventory = limits.length ? result.inventory : result;
        if (limits.length) state.daily_box_limits = result.daily_box_limits;
        monthDrafts.clear(savingMonth);
        state.inventoryDrafts = {};
        state.inventoryDates = [];
        render(); toast(`Quantities saved for ${dateCount} selected date${dateCount === 1 ? '' : 's'}.`);
      } finally { state.inventorySaving=false;controls.forEach(control => { control.disabled = false; }); }
      break;
    }
    case 'settings': {
      const settings = { ...state.settings };
      ['shop_name', 'contact_email', 'contact_phone', 'pickup_address', 'pickup_hours', 'pickup_instructions', 'site_url', 'payment_note', 'delivery_window', 'pause_message', 'reminder_time'].forEach(key => { settings[key] = fieldValue(form, key); });
      settings.payment_options=readPaymentEditor(form);
      if(!fieldChecked(form,'paused')&&!settings.payment_options.length)throw new Error('Add at least one payment option before opening orders.');
      settings.paused = fieldChecked(form, 'paused'); settings.reminders_enabled = fieldChecked(form, 'reminders_enabled'); settings.cutoff_time = fieldValue(form, 'cutoff_time') || null;
      settings.production_weekdays = $$('[name="production_weekdays"]:checked', form).map(field => Number(field.value));
      settings.fulfillment_weekdays = $$('[name="fulfillment_weekdays"]:checked', form).map(field => Number(field.value));
      if (!settings.production_weekdays.length || !settings.fulfillment_weekdays.length) throw new Error('Select at least one production weekday and one fulfillment weekday. Use the pause setting to close new orders temporarily.');
      settings.nonproduction_dates = validDateList(fieldValue(form, 'nonproduction_dates'), 'Non-production dates');
      settings.blocked_dates = validDateList(fieldValue(form, 'blocked_dates'), 'Blocked fulfillment dates');
      settings.delivery_blocked_dates = validDateList(fieldValue(form, 'delivery_blocked_dates'), 'Blocked delivery dates');
      await api('save_settings', { settings, ...editorVersion(form) });settingsDraft.clear();await refresh();toast('Shop settings saved.'); break;
    }
    case 'delete-promo':
      await api('delete_promo', { id: form.dataset.id });
      state.promos = state.promos.filter(promo => promo.id !== form.dataset.id);
      closeDialog(); render(); toast('Promo code deleted. Existing orders are preserved.'); break;
    case 'promo': {
      const kind = fieldValue(form, 'kind');
      const expiry = new Date(fieldValue(form, 'expires_at') + ':00+08:00');
      if (Number.isNaN(expiry.getTime())) throw new Error('Enter a valid promo expiry date and time in Manila time.');
      const promo = { ...(form.dataset.id ? { id: form.dataset.id } : {}), code: fieldValue(form, 'code').toUpperCase(), kind, value: kind === 'percent' ? Number(fieldValue(form, 'value')) : cents(fieldValue(form, 'value')), min_subtotal_cents: cents(fieldValue(form, 'min_subtotal')), cap_cents: kind === 'percent' && fieldValue(form, 'cap') !== '' ? cents(fieldValue(form, 'cap')) : null, per_account_limit: Number(fieldValue(form, 'per_account_limit')), global_limit: Number(fieldValue(form, 'global_limit')), expires_at: expiry.toISOString(), active: fieldChecked(form, 'active') };
      await api('save_promo', { promo, ...editorVersion(form) }); closeDialog(); await refresh(); toast('Promo code saved.'); break;
    }
    case 'staff': await api('save_staff',teamPayload(form,state.staff)); await loadTeam(); toast('Team access updated.'); break;
    case 'staff-note': await updateActive('add_staff_note', orderMutationPayload({ note: fieldValue(form, 'note') })); break;
    case 'delivery-tracking': {
      const tracking_url=fieldValue(form,'tracking_url').trim();
      if(tracking_url&&!deliveryTrackingUrl(tracking_url))throw new Error('Paste a valid http:// or https:// tracking link for this booking, not the courier homepage.');
      await updateActive('save_delivery_tracking',orderMutationPayload({tracking_url}));
      break;
    }
    case 'staff-delivery-review': {
      const reject=form.dataset.decision==='reject';
      if(!reject&&!fieldChecked(form,'received'))throw Error('Confirm the full delivery fee was received.');
      const fields=reject?{reason:fieldValue(form,'reason')}:{method:fieldValue(form,'method'),reference:fieldValue(form,'reference')};
      await updateActive(reject?'pos_reject_delivery_receipt':'pos_record_delivery_payment',orderMutationPayload(fields));break;
    }
    case 'order-action': {
      const operation = form.dataset.operation;
      const payload = orderMutationPayload({ reason: fieldValue(form, 'reason') });
      if (operation === 'cancel_order') payload.restore_stock = activeOrder.payment_status === 'paid' ? fieldChecked(form, 'restore_stock') : true;
      if (operation === 'set_refund_label') payload.enabled = !activeOrder.refund_label;
      await updateActive(operation, payload); break;
    }
    case 'order-contact': {
      const buyer = { ...activeOrder.buyer, name: fieldValue(form, 'buyer_name'), email: fieldValue(form, 'buyer_email'), phone: fieldValue(form, 'buyer_phone'), social_platform: fieldValue(form, 'social_platform'), social_username: fieldValue(form, 'social_username') };
      const socialError = ['direct','in_person'].includes(activeOrder.order_source)?'':socialContactMessage(buyer.social_platform, buyer.social_username, { required: false });
      if (socialError) throw new Error(socialError);
      const changes = { buyer, instructions: fieldValue(form, 'instructions') };
      if (activeOrder.method === 'delivery') changes.recipient = { ...activeOrder.recipient, name: fieldValue(form, 'recipient_name'), phone: fieldValue(form, 'recipient_phone') };
      if (activeOrder.order_source==='direct' && activeOrder.method==='delivery') changes.address=Object.fromEntries(['line1','line2','locality','postal_code'].map(key=>[key,fieldValue(form,key)]));
      await updateActive('edit_order', orderMutationPayload({ changes, reason: normalizeOrderEditReason(fieldValue(form, 'reason')) })); break;
    }
    case 'order-edit': {
      captureEdit(); validateEdit();
      const changes = editChanges();
      if (!Object.keys(changes).length) throw new Error('There are no changes to save.');
      const original = activeOrder;
      const reason = editDraft.reason;
      const submitted = stable({ changes, reason });
      // Hold this form steady during the server check; restore each control afterward.
      const controls = [...form.elements].map(control => [control, control.disabled]);
      controls.forEach(([control]) => { control.disabled = true; });
      try {
        const payload = await prepareOrderSave({
          order: original, changes, reason, idempotencyKey: uid(),
          preview: request => api('preview_edit_order', request),
          isCurrent: () => {
            if (!form.isConnected || !modal.open || activeOrder.id !== original.id || activeOrder.revision !== original.revision) return false;
            captureEdit();
            return stable({ changes: editChanges(), reason: editDraft.reason }) === submitted;
          },
          onPreview: checked => {
            $('#edit-totals').innerHTML = totals({ ...original, ...checked });
            $('#edit-save-notice').innerHTML = `${checked.method === 'delivery' && checked.delivery_zone_description ? `<section class="detail-section"><h3>Delivery notes${checked.delivery_zone_name ? ` · ${esc(checked.delivery_zone_name)}` : ''}</h3><p class="zone-description">${esc(checked.delivery_zone_description)}</p></section>` : ''}`;
          },
          confirmTotalChange: details => confirmOrderTotalChange(details, { money, parentDialog: modal }),
        });
        if (!payload) {
          $('#edit-save-notice').insertAdjacentHTML('beforeend', '<p class="notice">Changes have not been saved. You can keep editing or go back to the order.</p>');
          break;
        }
        await updateActive('edit_order', payload);
      } catch (error) {
        if (error.message?.includes('Prices changed since the amendment preview')) throw new Error('Prices or delivery details changed while saving. Click Save changes again to check the latest total.');
        throw error;
      } finally { controls.forEach(([control, disabled]) => { control.disabled = disabled; }); }
      break;
    }
  }
}

async function init() {
  await ready;
  if (!configured) {
    const content=window.ELIO_CONTENT;
    if (new URL(location.href).searchParams.get('preview') === '1' && content) {
      const base={price_cents:0,price_confirmed:false,active:false,min_quantity:1,lead_days:0,photos:[],option_groups:[],sort_order:0};
      state.products=[...content.flavors.map(f=>({...base,...f,kind:'flavor',in_rotation:true})),...content.boxCollections.map(b=>({...base,...b,description:b.line,kind:b.customizable?'custom_box':'set',photos:[b.image]}))];
      state.settings={shop_name:'Elio Basque Cheesecake',paused:true};
      $('#shop-status').textContent='Read-only preview';
    } else $('#shop-status').textContent = 'Draft · setup pending';
    render(); return;
  }
  try {
    if (!auth) throw new Error('The account service could not be initialized. Check the public backend configuration.');
    const { data, error } = await auth.getSession();
    if (error) throw error;
    if (!data.session) {
      orderView.clear();
      $('#shop-status').textContent = 'Staff sign-in required';
      $('#workspace').innerHTML = heading('Welcome to the kitchen', 'Sign in with your authorized owner or staff account.') + `<section class="panel">${empty('Your dashboard is private', 'Only an owner or authorized staff member can access shop administration.', '<a class="button" href="admin-account.html?next='+(location.hash==='#pos'?'pos.html':'manage.html')+'">Sign in to manage the shop</a>')}</section>`;
      $('#admin-nav').hidden = true;
      return;
    }
    staffUserId=data.session.user.id;
    auth.onAuthStateChange((event,next) => {
      if(event==='SIGNED_OUT'||next?.user?.id&&next.user.id!==staffUserId){adminReads.invalidate();scopedGeneration++;clearTimeout(orderSearchTimer);orderView.clear();monthDrafts.reset();staffUserId=null;bootstrapRequest++;stopChecklist();posController?.destroy();posController=null;state.connected=false;state.orders=[];state.inventoryDrafts={};state.inventoryDates=[];activeOrder=null;editDraft=null;orderEditBaseline=null;visitorPoller.reset();modal.close();$('#workspace').replaceChildren();location.replace('admin-account.html?next=manage.html');}
    });
    await refresh();
    if(!state.connected||!staffUserId)return;
    const params = new URL(location.href).searchParams;
if(state.view==='pos'&&(params.has('edit')||params.has('delivery_receipt'))){
      const delivery=params.get('delivery_receipt');
      const controller=posController||await loadingPOS;
      await controller?.open(delivery||params.get('edit'),delivery?'delivery':'edit');
      const url=new URL(location.href);url.searchParams.delete('edit');url.searchParams.delete('delivery_receipt');history.replaceState(null,'',url);
    }
    if (params.get('order') && await openOrder(params.get('order'))) {
      if (params.get('section') === 'photos') $('#dialog-body [data-order-photos]')?.focus();
      if (params.get('section') === 'client' && activeOrder?.order_source === 'direct') {
        contactDialog();
      }
    }
  } catch (error) {
    if(!staffUserId||!temporaryOrderReadFailure(error))orderView.clear();
    $('#shop-status').textContent = 'Dashboard unavailable';
    $('#admin-nav').hidden = true;
    $('#workspace').innerHTML = heading('Dashboard access', 'Your shop information is protected.') + `<section class="panel"><p class="notice danger">${esc(error.message)}</p><p class="muted">Sign in using an authorized team account.</p><div class="row-actions"><a class="button" href="admin-account.html?next=manage.html">Open account</a></div></section>`;
  }
}
init();

window.addEventListener('beforeunload',event=>{if($('#website-photos-manager')?.dataset.dirty==='true'||$('#website-photos-manager')?.dataset.busy==='true'||$('#accounting-manager')?.dataset.dirty==='true'||$('#affiliates-manager')?.dataset.dirty==='true'||$('#affiliates-manager')?.dataset.busy==='true'){event.preventDefault();event.returnValue='';}});

document.addEventListener('click',event=>{if(event.target.closest('button,a,input,select,label'))return;const row=event.target.closest('#order-table [data-order-row]');if(row)selectQuickOrder(row.dataset.orderRow);});
