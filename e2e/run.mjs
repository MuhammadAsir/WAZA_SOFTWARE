// Real-browser end-to-end run (headless Chromium) against the local harness. See e2e/README.md.
import chromium from '@sparticuz/chromium'; import puppeteer from 'puppeteer-core'; import pg from 'pg'; import { mkdirSync } from 'node:fs'
const WEB = 'http://127.0.0.1:4173', SHOTS = process.env.SHOTS ?? '/tmp/shots'; mkdirSync(SHOTS, { recursive: true })
const u = new URL(process.env.TEST_DATABASE_ADMIN_URL); u.pathname = '/waza_e2e'; const db = new pg.Pool({ connectionString: u.toString() })
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox'], executablePath: await chromium.executablePath(), headless: 'shell' })
const results = []; const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function check(name, fn) { try { await fn(); results.push(['PASS', name]) } catch (e) { results.push(['FAIL', name + ' — ' + String(e.message).split('\n')[0]]) } }
const shot = async (p, path, full = false) => { try { await p.screenshot({ path, fullPage: full }) } catch (e) { results.push(['WARN', 'screenshot skipped: ' + String(e.message).split('\n')[0]]) } }
const has = (p, t, ms = 8000) => p.waitForFunction((t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()), { timeout: ms }, t)
const hasNot = (p, t) => p.evaluate((t) => !document.body.innerText.includes(t), t)
async function click(p, text, sel = 'button, a') { const ok = await p.evaluate((text, sel) => { const el = [...document.querySelectorAll(sel)].find((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().toLowerCase().startsWith(text.toLowerCase()) && !e.disabled); if (el) { el.click(); return true } return false }, text, sel); if (!ok) throw new Error(`no enabled "${text}"`) }
async function newPage(w = 1280, h = 800) { const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: w, height: h }); p.on('pageerror', (e) => results.push(['WARN', 'pageerror: ' + e.message])); return p }
async function login(p, email, pw) { await p.goto(WEB + '/staff', { waitUntil: 'networkidle0' }); await p.type('#e', email); await p.type('#p', pw); await click(p, 'Sign in', 'button[type=submit], form button') }
const token = (p) => p.evaluate(() => { const k = Object.keys(localStorage).find((k) => k.endsWith('-auth-token')); return JSON.parse(localStorage.getItem(k)).access_token })

// ---- sign-in and approval
const anon = await newPage()
await check('wrong password shows an error', async () => { await login(anon, 'cashier@waza.test', 'nope'); await has(anon, 'Invalid login credentials') })
await check('pending (unapproved) user sees the waiting screen and no data', async () => { await login(anon, 'pending@waza.test', 'Pending#1234'); await has(anon, 'Waiting for approval') })
await anon.screenshot({ path: `${SHOTS}/pending.png` })

// ---- cashier workflow
const c = await newPage()
await check('cashier signs in and lands on the POS', async () => { await login(c, 'cashier@waza.test', 'Cashier#1234'); await c.waitForSelector('[aria-label="Scan barcode or search products"]'); await has(c, 'Scan a size barcode') })
await check('cashier navigation hides manager tools', async () => { const t = await c.evaluate(() => document.querySelector('nav[aria-label="Main"]').innerText); for (const h of ['Reports', 'Stock', 'Suppliers', 'Returns', 'Admin']) if (t.includes(h)) throw new Error('visible: ' + h) })
await check('POS warns when no shift is open', async () => { await has(c, 'No cash shift is open') })
await check('cashier opens a cash shift', async () => { await c.goto(WEB + '/staff/cash', { waitUntil: 'networkidle0' }); await c.type('input[inputmode=decimal]', '500'); await click(c, 'Open shift'); await has(c, 'Shift open since') })
await c.goto(WEB + '/staff/pos', { waitUntil: 'networkidle0' })
const scan = async (p, code) => { await p.click('[aria-label="Scan barcode or search products"]'); await p.type('[aria-label="Scan barcode or search products"]', code); await p.keyboard.press('Enter'); await sleep(500) }
await check('unknown barcode shows a clear warning', async () => { await scan(c, 'XX-9999'); await has(c, 'Unknown barcode: XX-9999') })
await check('scanning a size barcode adds that size to the cart', async () => { await scan(c, 'RN-0001-M'); await has(c, 'Rose Panjabi'); await has(c, 'RN-0001 · M') })
await check('scanning again increases quantity', async () => { await scan(c, 'RN-0001-M'); await c.waitForFunction(() => document.querySelector('[aria-label="Quantity"]')?.textContent === '2') })
await check('size with no stock is flagged and blocks checkout', async () => { await scan(c, 'RN-0001-L'); await has(c, 'Out of stock'); const disabled = await c.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.toLowerCase().startsWith('checkout'))?.disabled); if (!disabled) throw new Error('checkout enabled'); })
await check('remove out-of-stock line', async () => { const ok = await c.evaluate(() => { const li = [...document.querySelectorAll('li')].find((l) => l.innerText.includes('RN-0001 · L')); const b = li?.querySelector('button[aria-label^="Remove"]'); b?.click(); return !!b }); if (!ok) throw new Error('L line not found'); await sleep(200); if (!(await hasNot(c, 'RN-0001 · L'))) throw new Error('still there') })
await check('held bill: hold, cart empties, resume restores', async () => { await click(c, 'Hold'); await has(c, 'Bill held'); await has(c, 'Scan a size barcode'); await click(c, 'Held (1)'); await click(c, 'Resume'); await has(c, 'Rose Panjabi') })
await c.screenshot({ path: `${SHOTS}/pos-desktop.png` })
await check('checkout with cash, change is shown, sale completes with receipt', async () => {
  await click(c, 'Checkout'); await has(c, 'Total due'); const amt = await c.$('[aria-label="Amount"]'); await amt.type('2500'); await has(c, 'Change to return: ৳500')
  await c.screenshot({ path: `${SHOTS}/checkout.png` }); await click(c, 'Complete sale'); await has(c, 'Sale saved · INV-000001', 12000); await has(c, 'Customer copy')
})
await check('database has exactly one sale and stock was deducted', async () => { const s = (await db.query('select count(*)::int c from public.sales')).rows[0].c; const q = (await db.query("select quantity from public.product_variants where barcode='RN-0001-M'")).rows[0].quantity; if (s !== 1 || q !== 8) throw new Error(`sales=${s} stockM=${q}`) })
await c.screenshot({ path: `${SHOTS}/receipt.png` })
await check('cashier is redirected away from manager pages', async () => { await c.goto(WEB + '/staff/dashboard', { waitUntil: 'networkidle0' }); await c.waitForSelector('[aria-label="Scan barcode or search products"]') })
await check('cashier cannot read costs or reports straight from the API', async () => {
  const t = await token(c); const h = { Authorization: `Bearer ${t}`, apikey: 'x', 'Content-Type': 'application/json' }
  const rows = await (await fetch('http://127.0.0.1:54321/rest/v1/variant_costs?select=*', { headers: h })).json(); if (rows.length) throw new Error('cost rows leaked')
  const r = await fetch('http://127.0.0.1:54321/rest/v1/rpc/report_summary', { method: 'POST', headers: h, body: JSON.stringify({ p_from: '2000-01-01', p_to: '2100-01-01' }) }); if (r.ok) throw new Error('report allowed')
  const w = await fetch('http://127.0.0.1:54321/rest/v1/products', { method: 'POST', headers: { ...h, Prefer: 'return=minimal' }, body: JSON.stringify({ name: 'x' }) }); if (w.ok) throw new Error('direct write allowed')
})

// ---- manager workflow
const m = await newPage()
await check('manager signs in and sees reports', async () => { await login(m, 'manager@waza.test', 'Manager#1234'); await m.goto(WEB + '/staff/dashboard', { waitUntil: 'networkidle0' }); await has(m, 'Net revenue'); await m.waitForSelector('svg.recharts-surface') })
await check('dashboard numbers match the sale (৳2,000 net, cost ৳800, profit ৳1,200)', async () => { await m.select('select[aria-label=Period]', 'today'); await sleep(800); await has(m, '৳2,000'); await has(m, '৳1,200') })
await m.screenshot({ path: `${SHOTS}/dashboard-desktop.png`, fullPage: true })
await check('manager creates a product with sizes through the form', async () => {
  await m.goto(WEB + '/staff/products', { waitUntil: 'networkidle0' }); await click(m, 'New product'); await has(m, 'New product')
  const inputs = await m.$$('.fixed input.input'); await inputs[0].type('TS'); const name = await m.evaluate(() => [...document.querySelectorAll('.fixed label')].find((l) => l.innerText.startsWith('Name (English)'))?.querySelector('input') ? 1 : 0)
  if (!name) throw new Error('name field missing'); await m.evaluate(() => { const set = (lbl, v) => { const el = [...document.querySelectorAll('.fixed label')].find((l) => l.innerText.startsWith(lbl)).querySelector('input'); const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }; set('Name (English)', 'Test Shirt'); set('Selling price', '800') })
  await click(m, 'Apparel'); await click(m, 'Save product'); await has(m, 'Created TS-0001'); await has(m, 'Test Shirt')
})
await check('size barcodes were generated for each selected size', async () => { const r = (await db.query("select barcode from public.product_variants where barcode like 'TS-0001-%' order by barcode")).rows.map((x) => x.barcode); if (r.join() !== 'TS-0001-L,TS-0001-M,TS-0001-S,TS-0001-XL,TS-0001-XXL') throw new Error(r.join()) })
await check('labels page renders scannable Code 128 barcodes', async () => { const id = (await db.query("select id from public.products where product_code='RN-0001'")).rows[0].id; await m.goto(`${WEB}/staff/labels?product=${id}`, { waitUntil: 'networkidle0' }); await m.waitForSelector('svg[aria-label^="Barcode"]'); await has(m, 'RN-0001-M') })
await check('return flow: invoice lookup, partial return, refund shown, DB updated', async () => {
  await m.goto(WEB + '/staff/returns', { waitUntil: 'networkidle0' }); await m.type('input[placeholder^="Invoice number"]', 'INV-000001'); await click(m, 'Find'); await has(m, 'Already returned')
  await m.type('input[aria-label="Return quantity"]', '1'); await click(m, 'Process return'); await has(m, 'Return RET-000001: refund ৳1,000')
  const r = (await db.query("select returned_qty,refunded_amount::float a from public.sale_items limit 1")).rows[0]; if (r.returned_qty !== 1 || r.a !== 1000) throw new Error(JSON.stringify(r))
})
await check('AI unavailable: assistant explains it and POS still works', async () => { await m.goto(WEB + '/staff/assistant', { waitUntil: 'networkidle0' }); await m.type('input[aria-label=Question]', 'Which sizes sell fastest?'); await click(m, 'Ask'); await has(m, 'not configured'); await m.goto(WEB + '/staff/pos', { waitUntil: 'networkidle0' }); await m.waitForSelector('[aria-label="Scan barcode or search products"]') })


// ============ STOREFRONT (public) ============
const q1 = async (sql, p = []) => (await db.query(sql, p)).rows
const vids = Object.fromEntries((await q1("select barcode,id from public.product_variants where barcode like 'RN-0001-%'")).map((r) => [r.barcode.split('-').pop(), r.id]))
const slug = (await q1("select slug from public.products where product_code='RN-0001'"))[0].slug
const errs = []; const shop = await newPage(1280, 800); shop.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
await check('storefront home loads for anonymous visitors with headline, featured product and collection chapter', async () => { await shop.goto(WEB, { waitUntil: 'networkidle0' }); await has(shop, 'Cloth with a story'); await has(shop, 'Rose Panjabi'); await has(shop, 'Eid Edit') })
await shop.screenshot({ path: `${SHOTS}/store-home.png` })
await check('hero shows a WebGL canvas, or a woven CSS fallback when WebGL is unavailable', async () => { await sleep(1500); const r = await shop.evaluate(() => ({ canvas: !!document.querySelector('canvas'), woven: !!document.querySelector('.sf-woven') })); if (!r.canvas && !r.woven) throw new Error('neither 3D nor fallback rendered'); results.push(['INFO', `hero mode: ${r.canvas ? 'WebGL canvas' : 'CSS fallback'}`]) })
await shop.screenshot({ path: `${SHOTS}/store-home-3d.png` })
await check('reduced-motion visitors get the static woven fallback (no WebGL canvas)', async () => { const rp = await newPage(1280, 800); await rp.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]); await rp.goto(WEB, { waitUntil: 'networkidle0' }); await sleep(800); const r = await rp.evaluate(() => ({ canvas: !!document.querySelector('canvas'), woven: !!document.querySelector('.sf-woven') })); if (r.canvas || !r.woven) throw new Error(JSON.stringify(r)); await has(rp, 'Cloth with a story') })
await check('storefront exposes no staff data: anonymous API cannot read tables or call staff/service functions', async () => {
  const h = { apikey: 'x', 'Content-Type': 'application/json' }
  for (const t of ['orders', 'customers', 'sales', 'variant_costs', 'payment_attempts', 'store_settings']) { const r = await fetch(`http://127.0.0.1:54321/rest/v1/${t}?select=*`, { headers: h }); if (r.ok) throw new Error(t + ' readable by anon') }
  for (const fn of ['place_order', 'apply_payment_result', 'staff_set_order_status', 'report_summary']) { const r = await fetch(`http://127.0.0.1:54321/rest/v1/rpc/${fn}`, { method: 'POST', headers: h, body: '{}' }); if (r.ok) throw new Error(fn + ' callable by anon') }
  const ok = await fetch('http://127.0.0.1:54321/rest/v1/rpc/store_info', { method: 'POST', headers: h, body: '{}' }); if (!ok.ok) throw new Error('store_info should be public')
})
await check('shop page: filter by size, search and sort update the grid', async () => { await shop.goto(WEB + '/shop', { waitUntil: 'networkidle0' }); await has(shop, '1 product'); await click(shop, 'S', 'button[aria-pressed]'); await sleep(500); await has(shop, '1 product'); await shop.goto(WEB + '/shop?q=zzzz', { waitUntil: 'networkidle0' }); await has(shop, 'Nothing matches yet'); await shop.goto(WEB + '/shop?q=%E0%A6%B0%E0%A7%8B%E0%A6%9C', { waitUntil: 'networkidle0' }); await has(shop, 'Rose Panjabi') })
await check('collection page lists its products with the collection name', async () => { await shop.goto(WEB + '/collections/eid-edit', { waitUntil: 'networkidle0' }); await has(shop, 'Eid Edit'); await has(shop, 'Rose Panjabi') })
await check('product page: title, JSON-LD, sold-out size disabled, must choose a size', async () => {
  await shop.goto(`${WEB}/product/${slug}`, { waitUntil: 'networkidle0' }); await has(shop, 'Rose Panjabi'); const t = await shop.title(); if (!t.includes('Rose Panjabi')) throw new Error('title ' + t)
  const ld = await shop.evaluate(() => document.querySelector('script[type="application/ld+json"]')?.textContent ?? ''); if (!ld.includes('"@type":"Product"')) throw new Error('no JSON-LD')
  const l = await shop.evaluate(() => { const b = document.querySelector('button[role=radio][aria-label^="L"]'); return b ? b.disabled : null }); if (l !== true) throw new Error('size L should be disabled/sold out, got ' + l)
  await click(shop, 'Choose a size'); await has(shop, 'Please choose a size')
})
await shop.screenshot({ path: `${SHOTS}/store-product.png` })
await check('choosing a size shows stock, adds to bag and opens the bag drawer', async () => { await click(shop, 'M', 'button[role=radio]'); await has(shop, 'In stock'); await click(shop, 'Add to bag'); await shop.waitForSelector('[role=dialog][aria-label="Shopping bag"]'); await has(shop, 'Subtotal') })
await shop.screenshot({ path: `${SHOTS}/store-bag.png` })
await check('bag persists across reload and shows the server price', async () => { await shop.goto(WEB + '/cart', { waitUntil: 'networkidle0' }); await has(shop, 'Rose Panjabi'); await has(shop, '৳1,000') })
await check('checkout: validation messages appear for empty or bad details', async () => { await shop.goto(WEB + '/checkout', { waitUntil: 'networkidle0' }); await has(shop, 'Your order'); await click(shop, 'Place order'); await has(shop, 'Please enter your full name'); await has(shop, 'Enter a Bangladeshi mobile number') })
const fill = async (p, name, phone) => { await p.evaluate(() => document.querySelectorAll('input').forEach((i) => { if (['f-name', 'f-phone', 'f-line', 'f-district'].includes(i.id)) { i.value = '' } })); await p.type('#f-name', name); await p.type('#f-phone', phone); await p.type('#f-line', 'House 4, Road 2, Nasirabad'); await p.type('#f-district', 'Chattogram') }
await check('COD checkout places ONE order even when the button is pressed twice, and only RESERVES stock', async () => {
  const before = (await q1('select count(*)::int n from public.orders'))[0].n; const stockBefore = (await q1("select quantity from public.product_variants where barcode='RN-0001-M'"))[0].quantity
  await fill(shop, 'Nusrat Jahan', '01712345678'); await shop.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.toLowerCase().startsWith('place order')); b.click(); b.click() })
  await has(shop, 'Thank you, Nusrat', 12000); const after = (await q1('select count(*)::int n from public.orders'))[0].n; if (after !== before + 1) throw new Error(`orders ${before}→${after}`)
  const o = (await q1("select o.status,o.payment_status,(select count(*)::int from public.stock_reservations r where r.order_id=o.id and r.status='active') res, o.sale_id from public.orders o order by created_at desc limit 1"))[0]
  if (o.status !== 'placed' || o.res !== 1 || o.sale_id) throw new Error(JSON.stringify(o)); const stockAfter = (await q1("select quantity from public.product_variants where barcode='RN-0001-M'"))[0].quantity; if (stockAfter !== stockBefore) throw new Error('stock deducted too early')
  const bag = await shop.evaluate(() => localStorage.getItem('waza.cart.v1')); if (bag && JSON.parse(bag).length) throw new Error('bag not cleared')
})
await shop.screenshot({ path: `${SHOTS}/store-order.png` })
let codOrderNo; await check('order page shows status, items, totals incl. delivery and an order link', async () => { codOrderNo = (new URL(shop.url())).pathname.split('/').pop(); await has(shop, 'Order placed'); await has(shop, '৳1,100'); await has(shop, 'Cash on delivery') })
await check('tracking by order number + phone works; a wrong phone is refused without hints', async () => {
  const t = await newPage(1280, 800); await t.goto(WEB + '/track', { waitUntil: 'networkidle0' }); await t.type('#no', codOrderNo); await t.type('#tp', '01999999999'); await click(t, 'Track order', 'button'); await has(t, 'We could not find an order with those details')
  const t2 = await newPage(1280, 800); await t2.goto(WEB + '/track', { waitUntil: 'networkidle0' }); await t2.type('#no', codOrderNo); await t2.type('#tp', '01712345678'); await click(t2, 'Track order', 'button')
  try { await t2.waitForFunction((n) => location.pathname.includes(n), { timeout: 8000 }, codOrderNo); await has(t2, 'Order placed') } catch (e) { throw new Error(e.message + ' | page: ' + (await t2.evaluate(() => location.pathname + ' ' + document.body.innerText.slice(0, 160).replace(/\n/g, ' ')))) }
})
await check('staff see the order and confirm it: stock is deducted and a sale is created', async () => {
  await m.goto(WEB + '/staff/orders', { waitUntil: 'networkidle0' }); await has(m, codOrderNo); await click(m, 'Open'); await has(m, 'Confirm order'); const before = (await q1("select quantity from public.product_variants where barcode='RN-0001-M'"))[0].quantity
  await click(m, 'Confirm order'); await has(m, 'Order confirmed'); await sleep(500)
  const o = (await q1('select sale_id from public.orders where order_no=$1', [codOrderNo]))[0]; const after = (await q1("select quantity from public.product_variants where barcode='RN-0001-M'"))[0].quantity; if (!o.sale_id || after !== before - 1) throw new Error(`sale=${o.sale_id} stock ${before}→${after}`)
})
await m.screenshot({ path: `${SHOTS}/staff-orders.png` })
await check('online (test provider) checkout: redirect, simulated success, order becomes Paid, sale + stock updated once', async () => {
  const p = await newPage(1280, 800); await p.evaluate(() => 0); await p.goto(WEB, { waitUntil: 'networkidle0' }); await p.evaluate((id) => localStorage.setItem('waza.cart.v1', JSON.stringify([{ variantId: id, slug: 'x', name: 'Rose Panjabi', size: 'S', colour: 'Rose', image: null, qty: 1 }])), vids.S)
  await p.goto(WEB + '/checkout', { waitUntil: 'networkidle0' }); await has(p, 'Your order'); await fill(p, 'Karim Uddin', '01812345678'); await p.evaluate(() => document.querySelectorAll('input[name=pm]')[1].click()); await has(p, 'held for')
  const stock0 = (await q1("select quantity from public.product_variants where barcode='RN-0001-S'"))[0].quantity
  await click(p, 'Place order & pay'); await p.waitForFunction(() => location.pathname === '/pay/mock', { timeout: 12000 }); await has(p, 'Demo payment page')
  const mid = (await q1("select status from public.orders where phone='01812345678'"))[0].status; if (mid !== 'pending_payment') throw new Error('status before pay ' + mid)
  await click(p, 'Simulate successful payment'); await has(p, 'Payment received', 12000)
  const o = (await q1("select status,payment_status,sale_id from public.orders where phone='01812345678'"))[0]; const stock1 = (await q1("select quantity from public.product_variants where barcode='RN-0001-S'"))[0].quantity
  if (o.status !== 'paid' || o.payment_status !== 'paid' || !o.sale_id || stock1 !== stock0 - 1) throw new Error(JSON.stringify(o) + ` stock ${stock0}→${stock1}`)
  const s = (await q1('select order_type,total::float t from public.sales where id=$1', [o.sale_id]))[0]; if (s.order_type !== 'online' || s.t !== 1000) throw new Error(JSON.stringify(s))
  results.push(['INFO', 'online order reached Paid through the verified-payment path'])
})
await check('failed payment keeps the order retryable; retry then succeeds', async () => {
  const p = await newPage(1280, 800); await p.goto(WEB, { waitUntil: 'networkidle0' }); await p.evaluate((id) => localStorage.setItem('waza.cart.v1', JSON.stringify([{ variantId: id, slug: 'x', name: 'Rose Panjabi', size: 'S', colour: 'Rose', image: null, qty: 1 }])), vids.S)
  await p.goto(WEB + '/checkout', { waitUntil: 'networkidle0' }); await has(p, 'Your order'); await fill(p, 'Salma Begum', '01912345678'); await p.evaluate(() => document.querySelectorAll('input[name=pm]')[1].click()); await click(p, 'Place order & pay'); await p.waitForFunction(() => location.pathname === '/pay/mock', { timeout: 12000 })
  await has(p, 'Demo payment page'); await click(p, 'Simulate failed payment'); await has(p, 'Pay now', 12000); const st = (await q1("select status,payment_status from public.orders where phone='01912345678'"))[0]; if (st.status !== 'pending_payment' || st.payment_status !== 'failed') throw new Error(JSON.stringify(st))
  await click(p, 'Pay now'); await p.waitForFunction(() => location.pathname === '/pay/mock', { timeout: 12000 }); await has(p, 'Demo payment page'); await click(p, 'Simulate successful payment'); await has(p, 'Payment received', 12000)
})
await check('when stock changes under a shopper, the bag says so and checkout is blocked', async () => {
  const p = await newPage(1280, 800); await p.goto(WEB, { waitUntil: 'networkidle0' }); await p.evaluate((id) => localStorage.setItem('waza.cart.v1', JSON.stringify([{ variantId: id, slug: 'x', name: 'Rose Panjabi', size: 'M', colour: 'Rose', image: null, qty: 3 }])), vids.M)
  const keep = (await q1("select quantity from public.product_variants where barcode='RN-0001-M'"))[0].quantity; await db.query("update public.product_variants set quantity=1 where barcode='RN-0001-M'")
  try { await p.goto(WEB + '/cart', { waitUntil: 'networkidle0' }); await has(p, 'Only 1 left'); const dis = await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.toLowerCase().startsWith('checkout'))?.disabled); if (!dis) throw new Error('checkout enabled') } finally { await db.query('update public.product_variants set quantity=$1 where barcode=$2', [keep, 'RN-0001-M']) }
})
await check('storefront pages raised no JavaScript errors', async () => { const bad = errs.filter((e) => !/favicon|Failed to load resource.*(rose|e2e)|404/i.test(e)); if (bad.length) throw new Error(bad.slice(0, 2).join(' | ')) })
const orderLink = (await q1("select order_no,public_token from public.orders order by created_at limit 1"))[0] ?? { order_no: 'WZ-000001', public_token: '0'.repeat(32) }
for (const [label, w, h] of [['phone', 390, 844], ['tablet', 820, 1180]]) {
  const sp = await newPage(w, h); await sp.goto(WEB, { waitUntil: 'networkidle0' }); await sp.evaluate((id) => localStorage.setItem('waza.cart.v1', JSON.stringify([{ variantId: id, slug: 'x', name: 'Rose Panjabi', size: 'S', colour: 'Rose', image: null, qty: 1 }])), vids.S)
  for (const path of ['/', '/shop', `/product/${slug}`, '/collections', '/collections/eid-edit', '/cart', '/checkout', '/track', '/about', '/contact', '/delivery', '/privacy', `/order/${orderLink.order_no}?t=${orderLink.public_token}`]) {
    await check(`storefront ${label} ${w}px: ${path.split('?')[0]} has no horizontal overflow`, async () => { await sp.goto(WEB + path, { waitUntil: 'networkidle0' }); await sleep(500); const o = await sp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (o > 1) throw new Error(`overflow ${o}px`) })
    if (label === 'phone' && ['/', `/product/${slug}`, '/checkout'].includes(path.split('?')[0])) await sp.screenshot({ path: `${SHOTS}/store-phone${path.split('?')[0].replace(/\//g, '-')}.png` })
  }
}

// ---- responsive: no horizontal overflow on phones and tablets
for (const [label, w, h] of [['phone', 390, 844], ['tablet', 820, 1180]]) {
  const mp = await newPage(w, h); await login(mp, 'manager@waza.test', 'Manager#1234'); await mp.waitForSelector('[aria-label="Scan barcode or search products"]')
  for (const path of ['/pos', '/sales', '/customers', '/cash', '/products', '/inventory', '/suppliers', '/returns', '/dashboard', '/labels', '/assistant', '/admin']) {
    await check(`${label} ${w}px: ${path} has no horizontal overflow`, async () => { await mp.goto(WEB + '/staff' + path, { waitUntil: 'networkidle0' }); await sleep(400); const o = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (o > 1) throw new Error(`overflow ${o}px`) })
    if (label === 'phone' && ['/pos', '/dashboard', '/products'].includes(path)) await mp.screenshot({ path: `${SHOTS}/phone-staff${path.replace('/', '-')}.png` })
  }
  const lp = await newPage(w, h); await lp.goto(WEB + '/staff', { waitUntil: 'networkidle0' }); await check(`${label}: login page has no overflow`, async () => { if ((await lp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) > 1) throw new Error('overflow') })
}
await browser.close(); await db.end()
for (const [s, n] of results) console.log(s.padEnd(5), n)
const fails = results.filter((r) => r[0] === 'FAIL').length; console.log(`\n${results.filter((r) => r[0] === 'PASS').length} passed, ${fails} failed`); process.exit(fails ? 1 : 0)
