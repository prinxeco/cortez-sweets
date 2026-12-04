// Cortez Sweets — creates a Square checkout link for a card order.
// The prices HERE are what customers are actually charged.
// If you change a price, change it here AND in index.html (the MENU list near the bottom).
//
// Netlify environment variables (Site configuration > Environment variables):
//   SQUARE_ACCESS_TOKEN  – from your Square Developer app
//   SQUARE_LOCATION_ID   – from your Square Developer app (Locations)
//   SQUARE_ENV           – "sandbox" while testing, "production" when live

const MENU = {
  'cl-ch': { name: 'Cocoa bomb – Classic mix, chocolate shell', cents: 500, bomb: true },
  'cl-wh': { name: 'Cocoa bomb – Classic mix, white chocolate shell', cents: 500, bomb: true },
  'ab-ch': { name: 'Cocoa bomb – Abuelita mix, chocolate shell', cents: 500, bomb: true },
  'ab-wh': { name: 'Cocoa bomb – Abuelita mix, white chocolate shell', cents: 500, bomb: true },
  'tray': { name: 'Churro cheesecake bites – small tray (20)', cents: 1800 },
  'pan': { name: 'Churro cheesecake – big 13x9 pan', cents: 4500 },
};
// Cocoa bomb packs (mix & match): single $5, 3-pack $14, 6-pack $26.
const BOMB_CENTS = 500, THREE_PACK_CENTS = 1400, SIX_PACK_CENTS = 2600;

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });

  const token = process.env.SQUARE_ACCESS_TOKEN;
  const locationId = process.env.SQUARE_LOCATION_ID;
  if (!token || !locationId) {
    return json(500, { error: 'Card payments are not set up yet. Choose cash at pickup or text us.' });
  }
  const base = process.env.SQUARE_ENV === 'production'
    ? 'https://connect.squareup.com'
    : 'https://connect.squareupsandbox.com';

  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Something went wrong. Please try again.' }); }

  // Rebuild the order from our own prices. Never trust prices sent by the browser.
  const lineItems = [];
  let bombs = 0, subtotal = 0;
  for (const [id, raw] of Object.entries(body.items || {})) {
    const item = MENU[id];
    const qty = Math.floor(Number(raw));
    if (!item || !Number.isFinite(qty) || qty <= 0) continue;
    if (qty > 48) return json(400, { error: 'For orders over 48 of one item, please text us.' });
    if (item.bomb) bombs += qty;
    subtotal += qty * item.cents;
    lineItems.push({
      name: item.name,
      quantity: String(qty),
      base_price_money: { amount: item.cents, currency: 'USD' },
    });
  }
  if (!lineItems.length) return json(400, { error: 'Add at least one treat first.' });

  const six = Math.floor(bombs / 6), three = Math.floor((bombs % 6) / 3);
  const discountCents = six * (6 * BOMB_CENTS - SIX_PACK_CENTS) + three * (3 * BOMB_CENTS - THREE_PACK_CENTS);
  const total = subtotal - discountCents;
  if (Number(body.expectedCents) !== total) {
    return json(409, { error: 'Prices were just updated. Refresh the page and try again.' });
  }

  const name = clean(body.name, 80);
  const phone = clean(body.phone, 30);
  const date = clean(body.date, 10);
  const dateLabel = clean(body.dateLabel, 40) || date;
  const notes = clean(body.notes, 200);
  if (!name || phone.replace(/\D/g, '').length < 10 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json(400, { error: 'Please fill in your name, phone number and date.' });
  }

  const summary = `NEEDED BY ${dateLabel} | ${name} | ${phone}` + (notes ? ` | Notes: ${notes}` : '');
  lineItems[0].note = summary.slice(0, 500);

  const order = { location_id: locationId, line_items: lineItems };
  if (discountCents > 0) {
    order.discounts = [{
      name: 'Cocoa bomb pack savings' + (six ? ` (${six} × 6-pack)` : '') + (three ? ` (${three} × 3-pack)` : ''),
      amount_money: { amount: discountCents, currency: 'USD' },
      scope: 'ORDER',
    }];
  }

  const site = process.env.URL || new URL(req.url).origin;
  const res = await fetch(`${base}/v2/online-checkout/payment-links`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Square-Version': '2024-10-17',
    },
    body: JSON.stringify({
      idempotency_key: crypto.randomUUID(),
      order,
      payment_note: summary.slice(0, 500),
      checkout_options: { redirect_url: `${site}/thanks.html`, ask_for_shipping_address: false },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.payment_link?.url) {
    console.error('Square error', res.status, JSON.stringify(data.errors || data));
    return json(502, { error: 'Card checkout isn\'t working right now. Choose cash at pickup or text us.' });
  }
  return json(200, { url: data.payment_link.url });
};
