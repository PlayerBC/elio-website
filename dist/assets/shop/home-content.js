import { config } from '../admin/config.js';
import { flavorVideoUrl } from '../flavor-video.js';
import { mapPublicFlavors } from './flavor-content.js';

const productImages = config.supabaseUrl + '/storage/v1/object/public/product-images/';
export const photoOf = flavor => flavor.image?.startsWith(productImages) || flavor.image?.startsWith('assets/') ? flavor.image : '';

export function homeMedia(lineup) {
  const media = lineup.filter(f => photoOf(f) || flavorVideoUrl(f.texture_video_path));
  const firstPhoto = media.findIndex(photoOf);
  return firstPhoto > 0 ? [...media.slice(firstPhoto), ...media.slice(0, firstPhoto)] : media;
}

// Keep both reads anonymous. The server determines the current month in Manila.
async function readPublic(action, { fetcher = fetch, timeout = 5000 } = {}) {
  const response = await fetcher(`${config.supabaseUrl}/rest/v1/rpc/shop_api`, {
    method: 'POST', headers: { apikey: config.supabasePublishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_action: action, p_payload: {}, p_token: null }),
    signal: AbortSignal.timeout(timeout), cache: 'no-store', credentials: 'omit',
  });
  if (!response.ok) throw new Error('Homepage collection unavailable');
  return response.json();
}

// The worker and the browser use the same public snapshot, including during month changes.
export async function readHomeCollection(options) {
  const menu = await readPublic('flavor_collection', options);
  if (!Array.isArray(menu?.flavors)) throw new Error('Invalid homepage lineup');
  const current = Array.isArray(menu.menus) && menu.current_month &&
    menu.menus.find(m => m.month === menu.current_month && m.published === true);
  const ids = new Set(Array.isArray(current?.flavor_ids) ? current.flavor_ids : []);
  const visible = menu.flavors.filter(f => f?.id && f.name && !f.collection_hidden);
  for (const f of visible) if (f.active === false || f.in_rotation === false) ids.delete(f.id);
  const flavors = mapPublicFlavors(visible);
  return { flavors, currentIds: flavors.filter(f => ids.has(f.productId)).map(f => f.productId), published: Boolean(current) };
}

export function monthlyFlavors(collection) {
  const ids = new Set(collection?.currentIds);
  return collection?.flavors.filter(f => ids.has(f.productId)) || [];
}

function showFallback() {
  const template = document.querySelector('[data-home-fallback]');
  if (template) template.replaceWith(template.content);
}

async function openingCollection() {
  const embedded = document.getElementById('elio-home-collection');
  if (embedded) {
    try { return JSON.parse(embedded.textContent); } catch { /* Retry the public read below. */ }
  }
  return readHomeCollection();
}

export async function loadHomeContent(content) {
  if (new URLSearchParams(location.search).get('preview') === '1') {
    showFallback();
    content.homeBoxes = content.boxCollections.filter(box => !box.customizable);
    content.homeCustomBox = content.boxCollections.find(box => box.customizable) || null;
    content.customBoxId = content.homeCustomBox?.id || null;
    content.homeLoaded = true;
    return content;
  }
  const catalog = readPublic('home_catalog').catch(() => null);
  const collection = await openingCollection().catch(() => null);
  const lineup = monthlyFlavors(collection);
  const first = homeMedia(lineup)[0];
  // Static previews and requests that missed the edge read should also show
  // the opening photo as soon as the lineup arrives, even if boxes are slow.
  const host = document.querySelector('.home-film');
  if (!first) showFallback();
  else if (host && photoOf(first) && !host.querySelector('[data-home-poster]')) {
    const poster = new Image();
    poster.className = 'hero-image';
    poster.dataset.homePoster = '';
    poster.fetchPriority = 'high';
    poster.alt = first.name;
    poster.src = photoOf(first);
    host.prepend(poster);
  }

  const boxes = await catalog;
  content.homeLoaded = Array.isArray(boxes?.boxes);
  content.homeBoxes = content.homeLoaded ? boxes.boxes : [];
  content.homeCustomBox = boxes?.custom_box || null;
  content.customBoxId = content.homeCustomBox?.id || boxes?.custom_box_id || null;
  // Keep the catalog fallback for deep links, never for an unpublished monthly lineup.
  content.flavors = collection?.flavors ?? mapPublicFlavors((Array.isArray(boxes?.flavors) ? boxes.flavors : [])
    .filter(f => f?.id && f.name && !f.collection_hidden));
  content.featuredOrder = [];
  content.homeLineup = lineup;
  content.monthlyMenu = lineup.map(f => f.id);
  content.currentMenuShown = Boolean(collection?.published);
  content.nextMonthlyMenu = [];
  content.nextMenuShown = false;
  return content;
}
