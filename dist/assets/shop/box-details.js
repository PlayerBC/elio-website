import { escapeHtml as esc } from '../admin/client.js';

// A custom label is display text. Keep the owner's spelling for plural labels,
// abbreviations and local terms. Common singular packaging names work as typed.
const pluralUnits = new Map(Object.entries({
  box: 'boxes', piece: 'pieces', pack: 'packs', tray: 'trays', set: 'sets',
  slice: 'slices', loaf: 'loaves', cake: 'cakes', bag: 'bags', bundle: 'bundles',
  jar: 'jars', pouch: 'pouches', bottle: 'bottles', pc: 'pcs',
}));

export function minimumOrderAmount(product) {
  const minimum = Number(product.min_quantity);
  if (!Number.isInteger(minimum) || minimum <= 1) return '';
  const unit = typeof product.minimum_order_unit === 'string' && product.minimum_order_unit.trim() || 'box';
  const plural = unit.replace(/([a-z]+)(?= of |$)/i, word => {
    const form = pluralUnits.get(word.toLowerCase());
    if (!form) return word;
    if (word === word.toUpperCase()) return form.toUpperCase();
    return word[0] === word[0].toUpperCase() ? form[0].toUpperCase() + form.slice(1) : form;
  });
  return minimum + ' ' + plural;
}

export function productDialogHeader(demo) {
  return `<div class="modal-head"><span class="eyebrow">${demo ? 'Sample product' : 'Made just for you'}</span><button type="button" class="close-button" aria-label="Close product">×</button></div>`;
}

export function productPreparation(product, earliest) {
  const minimum = minimumOrderAmount(product);
  return `<div class="help-card"><strong>Freshly made, with a little notice</strong>${esc(product.lead_days)} full production day${product.lead_days === 1 ? '' : 's'} required.<br>Earliest available: ${esc(earliest)}.${minimum ? '<br>Minimum order: ' + esc(minimum) + '.' : ''}</div>`;
}

export function productPurchaseRow(quantity = 1) {
  return `<div class="product-dialog-bottom">
    <div class="field no-margin"><label class="sr-only" for="product-quantity">Quantity</label><input id="product-quantity" type="number" min="1" max="999" step="1" value="${esc(quantity)}"></div>
    <div class="product-confirm"><small id="purchase-hint"></small><button type="button" id="add-to-cart" class="button" aria-describedby="purchase-hint" disabled>Add to basket</button></div>
  </div>`;
}

// Repeat flavors as individual pieces so the card and its popup show the same box.
export function boxPieces(product, flavors = []) {
  if (product.customizable || product.kind === 'custom_box') return [];
  const lookup = ref => flavors.find(f => f.id === ref || f.slug === ref);
  const recipe = product.box_flavors || product.flavors;
  const pieces = recipe?.length ? recipe.map(lookup).filter(Boolean) : [];
  if (pieces.length === recipe?.length && pieces.length) return pieces;
  return (product.flavor_contents || []).flatMap(f =>
    Array.from({ length: Math.min(3, f.quantity) }, () => ({ ...f, ...lookup(f.product_id) }))
  ).filter(f => f.name);
}

export function insideBox(product, flavors = []) {
  const pieces = boxPieces(product, flavors);
  if (!pieces.length) return '';
  const tiles = pieces.map(f => {
    const image = f.photos?.[0] || f.image;
    const safe = typeof image === 'string' && /^(https?:\/\/|assets\/|\/(?!\/))/.test(image);
    const photo = safe ? `<img src="${esc(image)}" alt="">` : `<span class="inside-box-initial">${esc(f.name?.[0] || 'E')}</span>`;
    return `<li><span class="inside-box-photo" aria-hidden="true">${photo}</span><span>${esc(f.name)}</span></li>`;
  }).join('');
  return `<section class="inside-box" aria-label="Inside your box"><p class="inside-box-label">Inside your box</p><ul>${tiles}</ul><p class="inside-box-note">Prefer a different mix? <a href="order.html?product=your-own">Build your own box</a></p></section>`;
}

export function boxInformation(product = {}) {
  return {
    box_details: typeof product.box_details === 'string' ? product.box_details
      : 'Three individual square Basque cheesecakes, presented in a single row inside a brown carton with a cream interior.\n\nEach cheesecake is approximately 6 × 6 × 5 cm.',
    care_instructions: typeof product.care_instructions === 'string' ? product.care_instructions
      : 'Care and serving information is coming soon.',
  };
}

function informationSection(title, text) {
  if (!text.trim()) return '';
  const paragraphs = text.trim().replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)
    .map(paragraph => '<p>' + esc(paragraph).replaceAll('\n', '<br>') + '</p>').join('');
  return '<details><summary>' + esc(title) + '</summary><div>' + paragraphs + '</div></details>';
}

export function boxDetails(product = {}, { gallery = false } = {}) {
  const info = boxInformation(product);
  const sections = informationSection('What’s in the box', info.box_details)
    + informationSection('Care & serving', info.care_instructions)
    + (gallery ? '<details class="ep-details"><summary>Box photos</summary><div data-product-gallery></div></details>' : '');
  return sections ? '<div class="product-accordions">' + sections + '</div>' : '';
}
