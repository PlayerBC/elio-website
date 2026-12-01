import { calendarDates } from './date-calendar.js';

export const boxLimitKey = 'daily_box_limit';

export const inheritBoxLimit = 'inherit';

export function boxLimitSelection(dates, saved = [], drafts = {}, monthDefault = null, mode = 'replace') {
  const edited = Object.hasOwn(drafts, boxLimitKey);
  const rows = dates.map(date => saved.find(row => row.date === date))
    .filter(row => !edited || mode !== 'fill_unconfigured' || !row?.configured);
  const capacities = rows.map(row => row?.configured ? row.capacity : monthDefault);
  const values = capacities.map(capacity => capacity == null ? '' : String(capacity));
  const mixed = !edited && new Set(values).size > 1;
  const inherit = edited && drafts[boxLimitKey] === inheritBoxLimit;
  const value = inherit ? String(monthDefault ?? '') : edited ? drafts[boxLimitKey] : mixed ? '' : values[0] ?? '';
  const sources = rows.map(row => edited ? (inherit ? 'Monthly default' : 'Date override') : row?.configured ? 'Date override' : 'Monthly default');
  const booked = rows.map(row => Number(row?.reserved || 0));
  const low = Math.min(...booked), high = Math.max(...booked);
  const count = low === high ? String(low) : low + '–' + high;
  let status = dates.length ? 'All selected dates already have a box limit. No dates will change.' : 'Select a date to set its box limit.';
  if (rows.length) {
    const bookedText = count + ' already booked' + (rows.length > 1 ? ' per date' : '');
    const left = booked.map(n => Math.max(0, Number(value) - n));
    const min = Math.min(...left), max = Math.max(...left);
    const source = new Set(sources).size === 1 ? sources[0] + ' · ' : '';
    status = source + (mixed ? 'Different saved limits' : value === '' ? 'No limit' : (min === max ? min : min + '–' + max) + ' left') + ' · ' + bookedText;
  }
  return { value, mixed, status };
}

export function boxLimitChanges(dates, saved = [], drafts = {}, mode = 'replace') {
  if (!Object.hasOwn(drafts, boxLimitKey)) return [];
  const input = String(drafts[boxLimitKey]).trim();
  const inherit = input === inheritBoxLimit;
  if (!inherit && input !== '' && (!/^\d+$/.test(input) || Number(input) > 1000000)) throw new Error('Enter a whole box limit from 0 to 1,000,000, or select No limit.');
  const capacity = inherit || input === '' ? null : Number(input);
  return calendarDates(dates).flatMap(date => {
    const row = saved.find(item => item.date === date);
    if (inherit && !row?.configured) return [];
    if (row?.configured && (mode === 'fill_unconfigured' || (!inherit && row.capacity === capacity))) return [];
    return [{ date, capacity, expected: row?.capacity ?? null, configured: row?.configured === true, ...(inherit ? {inherit:true} : {}) }];
  });
}

// Missing rows mean zero; explicit null capacities mean unlimited. Drafts contain only
// products explicitly edited, so mixed or untouched limits are never replaced.
export function quantitySelection(productId, dates, inventory, drafts = {}, mode = 'replace') {
  const edited = Object.hasOwn(drafts, productId);
  const rows = dates.map(date => inventory.find(row => row.product_id === productId && row.date === date))
    .filter(row => !edited || mode !== 'fill_unconfigured' || !row || row.configured === false);
  const values = rows.map(row => !row ? '0' : row.capacity == null ? '' : String(row.capacity));
  const mixed = !edited && new Set(values).size > 1;
  return {
    edited, mixed, value: edited ? drafts[productId] : mixed ? '' : values[0] ?? '',
    reserved: rows.map(row => Number(row?.reserved || 0)),
    paused: rows.some(row => row?.available === false),
    automatic: !edited && rows.length > 0 && rows.every(row => row && row.configured === false),
  };
}

export function quantitySaveRows(products, inventory, selectedDates, drafts, today, mode = 'replace') {
  const dates = calendarDates(selectedDates);
  if (!dates.length) throw new Error('Select at least one date in the calendar.');
  if (dates.some(date => date < today)) throw new Error('Choose today or a future date.');
  if (dates.length > 180) throw new Error('Select up to 180 dates at a time.');
  const rows = [];
  for (const product of products) {
    if (!Object.hasOwn(drafts, product.id)) continue;
    const value = String(drafts[product.id]).trim();
    if (value !== '' && (!/^\d+$/.test(value) || Number(value) > 1000000)) throw new Error(`${product.name}: enter a whole quantity from 0 to 1,000,000, or leave it blank for no limit.`);
    const capacity = value === '' ? null : Number(value);
    for (const date of dates) {
      const saved = inventory.find(row => row.product_id === product.id && row.date === date);
      if (mode === 'fill_unconfigured' && saved && saved.configured !== false) continue;
      if (capacity !== null && capacity < Number(saved?.reserved || 0)) throw new Error(`${product.name}: ${saved.reserved} already ordered on ${date}. The total cannot be lower than that.`);
      if (!saved || saved.configured === false || saved.capacity !== capacity || saved.available === false) {
        const expected = saved ? { capacity: saved.capacity ?? null, available: saved.available !== false, configured: saved.configured !== false } : null;
        rows.push({ product_id: product.id, date, capacity, available: true, expected });
      }
    }
  }
  return rows;
}

export function quantityStatus(selection, dates) {
  if (!dates.length) return 'Select a date to view quantities';
  if (!selection.reserved.length) return 'All selected dates already have a flavor quantity. No dates will change.';
  if (selection.paused && !selection.edited) return 'Stock not enabled on a selected date. Enter a total to enable it; shop closures still apply.';
  const min = Math.min(...selection.reserved), max = Math.max(...selection.reserved);
  const ordered = min === max ? String(min) : `${min}–${max}`;
  const suffix = `${ordered} already ordered${dates.length > 1 ? ' per date' : ''}`;
  if (selection.mixed) return `Different saved limits · ${suffix}`;
  if (selection.value === '') return `No limit · ${suffix}`;
  const capacity = Number(selection.value);
  if (!Number.isInteger(capacity) || capacity < 0) return 'Enter a whole quantity or leave blank';
  if (capacity < max) return `Below the ${max} already ordered on a selected date`;
  const remaining = min === max ? String(capacity - max) : `${capacity - max}–${capacity - min}`;
  return `${selection.automatic ? 'Automatic · ' : ''}${remaining} left · ${suffix}`;
}

export function bulkQuantityDrafts(products, value, drafts = {}) {
  const quantity = String(value).trim();
  if (!/^\d+$/.test(quantity) || Number(quantity) > 1000000) throw new Error('Enter a whole quantity from 0 to 1,000,000 for all flavors.');
  if (!products.length) throw new Error('Add flavors to this month’s lineup first.');
  return { ...drafts, ...Object.fromEntries(products.map(product => [product.id, quantity])) };
}
