import { config } from '../admin/config.js';
import { mapPublicFlavors } from './flavor-content.js';

// Keep both reads anonymous. The server determines the current month in Manila.
async function readPublic(action) {
  const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/shop_api`, {
    method: 'POST', headers: { apikey: config.supabasePublishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_action: action, p_payload: {}, p_token: null }),
    signal: AbortSignal.timeout(5000), cache: 'no-store', credentials: 'omit',
  });
  if (!response.ok) throw new Error('Homepage collection unavailable');
  return response.json();
}

export async function loadHomeContent(content) {
  if (new URLSearchParams(location.search).get('preview') === '1') {
    content.homeBoxes = content.boxCollections.filter(box => !box.customizable);
    content.homeCustomBox = content.boxCollections.find(box => box.customizable) || null;
    content.customBoxId = content.homeCustomBox?.id || null;
    content.homeLoaded = true;
    return content;
  }
  const [catalog, collection] = await Promise.allSettled([readPublic('home_catalog'), readPublic('flavor_collection')]);
  const boxes = catalog.value;
  const menu = collection.value;
  content.homeLoaded = Array.isArray(boxes?.boxes);
  content.homeBoxes = content.homeLoaded ? boxes.boxes : [];
  content.homeCustomBox = boxes?.custom_box || null;
  content.customBoxId = content.homeCustomBox?.id || boxes?.custom_box_id || null;

  // Off-menu flavors stay discoverable by their existing deep links. A missing
  // or unpublished lineup must never repopulate the grid with the archive.
  const visible = Array.isArray(menu?.flavors) ? menu.flavors : Array.isArray(boxes?.flavors) ? boxes.flavors : [];
  content.flavors = mapPublicFlavors(visible.filter(f => f?.id && f.name && !f.collection_hidden));
  content.featuredOrder = [];
  const current = Array.isArray(menu?.menus) && menu.current_month &&
    menu.menus.find(m => m.month === menu.current_month && m.published === true);
  const ids = new Set(Array.isArray(current?.flavor_ids) ? current.flavor_ids : []);
  for (const f of visible) if (f && (f.active === false || f.in_rotation === false)) ids.delete(f.id);
  content.homeLineup = content.flavors.filter(f => ids.has(f.productId));
  content.monthlyMenu = content.homeLineup.map(f => f.id);
  content.currentMenuShown = Boolean(current);
  content.nextMonthlyMenu = [];
  content.nextMenuShown = false;
  return content;
}
