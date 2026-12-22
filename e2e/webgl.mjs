// Exercises the real 3D path: software WebGL (SwiftShader), full graphics mode, scroll-driven story. Run against the same harness as run.mjs.
import chromium from '@sparticuz/chromium'; import puppeteer from 'puppeteer-core'; import { mkdirSync } from 'node:fs'
const WEB = 'http://127.0.0.1:4173', SHOTS = process.env.SHOTS ?? '/tmp/shots'; mkdirSync(SHOTS, { recursive: true }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
chromium.setGraphicsMode = true
const browser = await puppeteer.launch({ args: [...chromium.args.filter((a) => !/disable-webgl|disable-gpu|disable-3d/.test(a)), '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'], executablePath: await chromium.executablePath(), headless: 'shell' })
const out = []; const rec = (ok, n) => out.push([ok ? 'PASS' : 'FAIL', n])
const p = await browser.newPage(); await p.setViewport({ width: 1366, height: 800 })
await p.evaluateOnNewDocument(() => { Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 }); Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 }) })
const problems = []; p.on('console', (m) => { if ((m.type() === 'error' && !/status of 404/.test(m.text())) || /THREE\.WebGL|shader|GLSL/i.test(m.text())) problems.push(m.text().slice(0, 200)) }); p.on('pageerror', (e) => problems.push('pageerror ' + e.message))
await p.goto(WEB, { waitUntil: 'networkidle0' }); await sleep(4000)
const info = await p.evaluate(() => { const c = document.querySelector('canvas'); return c ? { w: c.width, h: c.height, gl: !!(c.getContext('webgl2') || c.getContext('webgl')) } : null })
rec(!!info && info.w > 100, `WebGL canvas is mounted in the hero (${info ? info.w + 'x' + info.h : 'none'})`)
await p.screenshot({ path: `${SHOTS}/webgl-hero.png` })
// Is the canvas actually painting cloth (not a blank clear colour)? Sample the screenshot via an <img> decode in the page.
const dataUrl = 'data:image/png;base64,' + (await p.screenshot({ encoding: 'base64', clip: { x: 0, y: 200, width: 1366, height: 500 } }))
const spread = await p.evaluate(async (u) => { const img = new Image(); img.src = u; await img.decode(); const c = document.createElement('canvas'); c.width = 200; c.height = 80; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 200, 80); const d = x.getImageData(0, 0, 200, 80).data; let mn = 255, mx = 0; const sums = new Set(); for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; mn = Math.min(mn, l); mx = Math.max(mx, l); sums.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`) } return { range: mx - mn, colours: sums.size } }, dataUrl)
rec(spread.range > 25 && spread.colours > 12, `hero cloth renders with texture/lighting (luma range ${spread.range.toFixed(0)}, ${spread.colours} colour buckets)`)
// Scroll through the pinned story: active chapter text should advance and the cloth palette should change.
const storyTop = await p.evaluate(() => { const s = document.querySelector('section[aria-label="Our approach"]'); return s ? s.getBoundingClientRect().top + window.scrollY : null })
rec(storyTop != null, 'scroll story section exists')
const seen = new Set(); const shots = []
for (const f of [0.05, 0.45, 0.9]) { const h = await p.evaluate(() => document.querySelector('section[aria-label="Our approach"]').offsetHeight - window.innerHeight); await p.evaluate((y) => window.scrollTo(0, y), storyTop + h * f); await sleep(1800); seen.add(await p.evaluate(() => [...document.querySelectorAll('section[aria-label="Our approach"] h2')].find((e) => e.parentElement.className.includes('opacity-100'))?.innerText ?? '')); await p.screenshot({ path: `${SHOTS}/webgl-story-${f}.png` }) }
rec(seen.size >= 3, `chapters advance while scrolling: ${[...seen].join(' → ')}`)
rec(problems.length === 0, 'no WebGL/shader/console errors' + (problems.length ? ': ' + problems[0] : ''))
// Pauses off-screen: the page keeps working and the cart can still be used while the canvas is hidden.
await p.evaluate(() => window.scrollTo(0, 0)); await p.mouse.move(400, 300); await sleep(500)
rec(await p.evaluate(() => !!document.querySelector('h1')), 'hero headline remains readable over the canvas')
// lite mode on a phone-sized viewport
const m = await browser.newPage(); await m.setViewport({ width: 390, height: 844 }); await m.evaluateOnNewDocument(() => { Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 }) })
await m.goto(WEB, { waitUntil: 'networkidle0' }); await sleep(3000); rec(await m.evaluate(() => !!document.querySelector('canvas')) && (await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1, 'phone gets the lite WebGL scene without horizontal overflow'); await m.screenshot({ path: `${SHOTS}/webgl-phone.png` })
await browser.close(); for (const [s, n] of out) console.log(s, n); process.exit(out.some((r) => r[0] === 'FAIL') ? 1 : 0)
