import { randomUUID } from 'node:crypto';
import { currentEditPayload } from './catalog-edit-fixtures.mjs';

export async function makeHarness(db) {
  const ids = { owner: randomUUID(), staff: randomUUID(), customer: randomUUID(), stranger: randomUUID(), unverified: randomUUID() };
  for (const [name, id] of Object.entries(ids)) {
    await db.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, $3)', [
      id, `${name}@example.test`, name === 'unverified' ? null : new Date().toISOString(),
    ]);
  }
  await db.query("insert into elio.staff (user_id, role) values ($1, 'owner'), ($2, 'staff')", [ids.owner, ids.staff]);
  const ownerFactor=randomUUID(),ownerSession=randomUUID();
  await db.query("insert into auth.mfa_factors(id,user_id,status) values($1,$2,'verified')",[ownerFactor,ids.owner]);
  await db.query("insert into auth.sessions(id,user_id,factor_id,aal) values($1,$2,$3,'aal2')",[ownerSession,ids.owner,ownerFactor]);

  async function as(user, callback, role = user ? 'authenticated' : 'anon', claims = {}) {
    await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', $2, false), set_config('request.jwt.claims', $3, false)", [
      user || '', role, JSON.stringify({ sub: user, role, ...(user===ids.owner?{aal:'aal2',session_id:ownerSession}:{}), ...claims }),
    ]);
    await db.exec(`set role ${role}`);
    try { return await callback(); }
    finally {
      await db.exec('reset role');
      await db.exec("select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false), set_config('request.jwt.claims', '{}', false)");
    }
  }
  const rawApi = (action, payload = {}, user = null, token = null) => as(user, async () => (
    await db.query('select public.shop_api($1, $2::jsonb, $3) as result', [action, JSON.stringify(payload), token])
  ).rows[0].result);
  const api = async (action, payload = {}, user = null, token = null) => rawApi(action, await currentEditPayload(db, action, payload), user, token);
  const service = (action, payload = {}) => as(null, async () => (
    await db.query('select public.shop_service($1, $2::jsonb) as result', [action, JSON.stringify(payload)])
  ).rows[0].result, 'service_role');
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const day = async (offset = 30) => scalar("select ((clock_timestamp() at time zone 'Asia/Manila')::date + $1::int)::text", [offset]);
  const item = (product, quantity = 1, selections = {}) => ({ product_id: product.id, quantity, selections });
  let buyerSequence = 0;
  const checkout = (product, date, changes = {}) => {
    // Independent checkouts model different shoppers. Retry tests reuse the same payload.
    buyerSequence += 1;
    const buyer = {
      name: 'QA Customer', email: `buyer-${buyerSequence}@example.test`,
      phone: '09' + String(buyerSequence).padStart(9, '0'),
      social_platform: 'instagram', social_username: 'qa_customer',
    };
    return {
      items: [item(product)], fulfillment_date: date, method: 'pickup', buyer,
      recipient: { name: 'QA Recipient', phone: '09177654321' },
      instructions: 'Test fixture only', idempotency_key: randomUUID(), ...changes,
    };
  };
  // Existing checkout contracts explicitly prepare a published, unlimited fixture
  // for both bookable months. Menu tests create drafts through the raw API instead.
  const plan = async (p, months) => {
    for (const month of months) {
      await db.query(`insert into elio.flavor_menus(month,flavor_ids,published) values($1,array[$2::uuid],true)
        on conflict(month) do update set flavor_ids=array_append(array_remove(elio.flavor_menus.flavor_ids,$2::uuid),$2::uuid),published=true`,[month,p.id]);
      await db.query(`insert into elio.inventory(product_id,date,capacity,available)
        select $1::uuid,d::date,null,true from generate_series($2::date::timestamp,($2::date+interval '1 month - 1 day')::timestamp,interval '1 day') d
        on conflict(product_id,date) do update set capacity=null,available=true,configured=true`,[p.id,month]);
    }
  };
  const product = async (overrides = {}) => {
    const p = await api('save_product', { product: {
    name: `QA ${randomUUID().slice(0, 8)}`, description: 'Local test fixture only', category_id: null,
    kind: 'set', price_confirmed: true, price_cents: 10000, min_quantity: 1, lead_days: 1, active: true,
    photos: [], option_groups: [], sort_order: 0, ...overrides,
    } }, ids.owner);
    if (p.kind === 'flavor') {
      const months=await scalar("select jsonb_build_array(date_trunc('month',now() at time zone 'Asia/Manila')::date,(date_trunc('month',now() at time zone 'Asia/Manila')+interval '1 month')::date)");
      await plan(p,months);
    }
    return p;
  };
  const inventory = async (product, date, capacity, available = true) => api('save_inventory', {
    rows: [{ product_id: product.id, date, capacity, available }],
  }, ids.owner);
  const fixture = async (capacity = 10, overrides = {}) => {
    const p = await product(overrides);
    const date = await day();
    await inventory(p, date, capacity);
    return { product: p, date };
  };
  const order = (id) => api('get_order', { order_id: id }, ids.owner);
  const action = (name, o, extras = {}) => api(name, {
    order_id: o.id, revision: o.revision, idempotency_key: randomUUID(), ...extras,
  }, ids.owner);
  const proof = (o, extras = {}) => service('commit_proof', {
    order_id: o.id, token: o.access_token, user_id: null,
    path: `${o.id}/${randomUUID()}.png`, payment_reference: 'QA-PAYMENT-123', ...extras,
  });
  const remaining = (product, date) => scalar('select elio.capacity_remaining($1::uuid, $2::date)', [product.id, date]);
  const allocations = (id) => db.query('select product_id::text, date::text, quantity, state from elio.allocations where order_id=$1 order by product_id,date', [id]).then(r => r.rows);

  return { ids, ownerFactor, ownerSession, as, api, rawApi, service, scalar, day, item, checkout, product, plan, inventory, fixture, order, action, proof, remaining, allocations };
}
