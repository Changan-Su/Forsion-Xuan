/**
 * Headless page running the packaged Xuan agent core (assets/renderer.js + the patched engine + offline fonts).
 * Backs `npm run smoke:agent` and the live-model board harness. Keep this API stable.
 *
 *   const { openAgentPage } = require('<Forsion-Xuan checkout>/build/agent-page.cjs')   // by path; not in the npm package
 *   const page = await openAgentPage({ assetsDir, headless = true, phone = false })
 *   await page.edit(scene, req)        → XuanAgentCore.edit result { scene, idMap, changed, issues, errors }
 *   await page.render(scene, opts)     → { dataUrl, width, height } | null   (XuanAgentCore.render)
 *   await page.check(scene, onlyIds)   → BoardLayoutIssue[]                  (XuanAgentCore.check)
 *   await page.fonts()                 → [{ family, status }] of the document's font faces (diagnostics)
 *   await page.close()
 *   page.page                          → the Playwright Page;  page.errors → page errors / console errors seen
 *
 *   Board history probe (mounts the real Canvas):
 *   await page.mountCanvas(scene, opts)→ mounts <Canvas> with a registerApplier hook (replacing the previous one);
 *                                        opts.viewport = initialViewport {x, y, z}; opts.sendToAgent = pass onSendToAgent
 *                                        (refs collected in window.__sentToAgent). opts.paper selects a paper size;
 *                                        opts.settings sets any board setting. Later patches are applied like a host does.
 *   await page.setBoard(patch)         → change settings from outside, the way another device's change arrives
 *   await page.mountBook(pages, opts)  → a notebook: pages = scenes; one canvas per page, handed over the way a host does.
 *                                        window.__book = { pages: [{ scene, settings }], at, layers }.
 *   await page.applyRemote(scene, opts)→ calls the canvas applier (opts = { agentTurn } for agent writes)
 *   await page.canvasScene()           → the canvas's current scene (parsed serializeAsJSON)
 *   await page.canvasCamera(pannedFrom)→ settled { x, y, z } from onViewportChange. Optional previous camera
 *                                        waits for a pan before sampling (mouse.wheel returns before scrolling).
 *   await page.undo()                  → Ctrl/Cmd+Z on the canvas
 *
 * `scene` is a parsed .excalidraw scene ({ elements, appState, files }); everything crosses as JSON.
 * Assets are served from a fake origin through request interception (no port, no file:// font CORS); every other
 * request is aborted, so fonts must come from `assetsDir/fonts` (the esm.sh fallback is never reached).
 * Playwright: `PLAYWRIGHT_PATH` (module dir) → playwright / playwright-core next to Xuan → Genesis desktop's copy.
 * React / ReactDOM come from Xuan's node_modules, bundled on the fly with esbuild.
 */
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const ORIGIN = 'http://xuan-agent.local'
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json', '.html': 'text/html' }

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    'playwright',
    'playwright-core',
    path.resolve(ROOT, '../Forsion-Genesis/desktop/node_modules/playwright-core'),
    path.resolve(ROOT, '../../Forsion-Genesis/desktop/node_modules/playwright-core'),
  ].filter(Boolean)
  for (const c of candidates) {
    try {
      return require(require.resolve(c, { paths: [ROOT] }))
    } catch {}
  }
  throw new Error(`Playwright not found (tried ${candidates.join(', ')}); set PLAYWRIGHT_PATH to a playwright(-core) directory`)
}

function hostShim() {
  const esbuild = require('esbuild')
  const out = esbuild.buildSync({
    stdin: {
      contents: `import React from 'react'; import * as reactDOM from 'react-dom'; import * as reactClient from 'react-dom/client'; import * as jsx from 'react/jsx-runtime';
        window.__xuanHostShim = { React, reactDOM, reactClient, jsx }`,
      resolveDir: ROOT,
      loader: 'js',
    },
    bundle: true, write: false, format: 'iife', target: 'es2022', minify: true,
    define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
  })
  return out.outputFiles[0].text
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<script>window.EXCALIDRAW_ASSET_PATH = location.origin + '/'; window.EXCALIDRAW_EXPORT_SOURCE = 'Forsion Xuan agent page'</script>
<link rel="stylesheet" href="/excalidraw.css">
<script src="/host-shim.js"></script>
<script src="/renderer.js"></script>
<link rel="stylesheet" href="/renderer.css">
<style>html,body{margin:0}#canvas{width:1200px;height:800px;position:relative}</style>
</head><body><div id="canvas"></div><script>
const load = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('failed to load ' + src)); document.head.appendChild(s) })
const messages = {}
const fill = (t, vars) => Object.entries(vars || {}).reduce((s, [k, v]) => s.split('{' + k + '}').join(String(v)), t)
const translate = (key, vars) => fill(messages[key] ? messages[key].en : key, vars)
const H = window.__xuanHostShim
const host = {
  react: H.React, reactDOM: H.reactDOM, reactClient: H.reactClient, jsx: H.jsx,
  mountHostReact(el, node, onDispose) { const root = H.reactClient.createRoot(el); root.render(node); return { render: n => root.render(n), dispose() { root.unmount(); onDispose && onDispose() } } },
  UI_ZOOM_EVENT: 'forsion:ui-zoom', useNativeChromeExtras() {}, reducedMotion: () => !window.__motion, useEscape() {},
  registerMessages: m => Object.assign(messages, m), translate, translateFor: (l, k) => (messages[k] && messages[k][l]) || k,
  useI18n: () => ({ t: translate }), engineReady: () => load('/excalidraw.js'),
}
window.__xuanReady = ForsionXuanRenderer.open(host).then(r => { window.__xuan = r; return r.agent && r.agent.version })
</script></body></html>`

async function openAgentPage({ assetsDir = process.env.XUAN_ASSETS || path.join(ROOT, 'assets'), headless = true, phone = false, touch, scale = 1 } = {}) {
  for (const f of ['renderer.js', 'renderer.css', 'excalidraw.js', 'excalidraw.css', 'fonts']) {
    if (!fs.existsSync(path.join(assetsDir, f))) throw new Error(`${path.join(assetsDir, f)} missing; run npm run build`)
  }
  const { chromium } = loadPlaywright()
  let browser
  try {
    browser = await chromium.launch({ headless })
  } catch (error) {
    try {
      browser = await chromium.launch({ headless, channel: 'chrome' })
    } catch {
      throw error
    }
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US',
    deviceScaleFactor: scale,
    // A touch tablet: { width, height }
    ...(touch ? { viewport: touch, screen: touch, hasTouch: true, isMobile: true } : {}),
    ...(phone ? {viewport:{width:390,height:844},screen:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/135.0.0.0 Mobile Safari/537.36',hasTouch:true} : {}) })
  const shim = hostShim()
  const errors = []
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== ORIGIN) return route.abort()
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
    if (!rel) return route.fulfill({ body: PAGE, contentType: TYPES['.html'] })
    if (rel === 'host-shim.js') return route.fulfill({ body: shim, contentType: TYPES['.js'] })
    const file = path.resolve(assetsDir, rel)
    if (!file.startsWith(path.resolve(assetsDir) + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: 'not found' })
    return route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] ?? 'application/octet-stream', headers: { 'access-control-allow-origin': '*' } })
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(String(e && e.stack ? e.stack : e)))
  // Recent Chrome refuses the engine's own `unload` listener and says so on every load. Nothing runs there but cleanup.
  page.on('console', (m) => m.type() === 'error' && !/unload is not allowed in this document/.test(m.text()) && errors.push(m.text()))
  await page.goto(ORIGIN + '/')
  const version = await page.evaluate(() => window.__xuanReady)
  if (version !== 1) throw new Error(`renderer has no agent core (agent.version = ${version})`)

  const call = (fn, ...args) => page.evaluate(fn, args)
  return {
    page,
    errors,
    edit: (scene, req) => call(([s, r]) => window.__xuan.agent.edit(s, r), scene, req),
    render: (scene, opts) => call(([s, o]) => window.__xuan.agent.render(s, o), scene, opts ?? {}),
    check: (scene, onlyIds) => call(([s, ids]) => window.__xuan.agent.check(s, ids), scene, onlyIds ?? null),
    fonts: () => page.evaluate(() => [...document.fonts].map((f) => ({ family: f.family, status: f.status }))),
    async mountCanvas(scene, opts = {}) {
      await call(([s, o]) => new Promise((resolve) => {
        const H = window.__xuanHostShim
        const settings = { gridH: 0, gridV: 0, paper: o.paper ?? null, landscape: false, flow: 'v', gridOpacity: 100, gridDir: 'both', pageFirst: 0, pageLast: 0, ...o.settings }
        window.__applier = null
        window.__readScene = null
        window.__sentToAgent = []
        if (window.__canvasRoot) window.__canvasRoot.unmount()
        window.__canvasCamera = null
        window.__tools = {...o.tools}
        const root = window.__canvasRoot = H.reactClient.createRoot(document.getElementById('canvas'))
        window.__settings = settings
        const draw = () => root.render(H.React.createElement(window.__xuan.Canvas, {
          initialData: s, theme: 'light', langCode: 'en', settings: window.__settings, initialTools:o.tools,
          onSettings({ tools, ...patch }) {
            if (tools) Object.assign(window.__tools, tools)
            // A host writes the file first and hands the new settings back later.
            if (Object.keys(patch).length) setTimeout(() => root === window.__canvasRoot && window.__setBoard(patch), 60)
          },
          ...(o.viewport ? { initialViewport: o.viewport } : {}),
          ...(o.sendToAgent ? { onSendToAgent(ref) { window.__sentToAgent.push(ref) } } : {}),
          onViewportChange(view) { window.__canvasCamera = view },
          onSceneChange(read) { window.__readScene = read },
          registerApplier(fn) { window.__applier = fn; resolve(); return () => { window.__applier = null } },
        }))
        window.__setBoard = (patch) => { window.__settings = { ...window.__settings, ...patch }; draw() }
        draw()
      }), scene, opts)
      await page.waitForFunction(() => !!document.querySelector('.excalidraw canvas'))
    },
    async mountBook(scenes, opts = {}) {
      await call(async ([scenes, o]) => {
        const H = window.__xuanHostShim
        const { useState, useRef, createElement: h } = H.React
        if (window.__canvasRoot) window.__canvasRoot.unmount()
        const base = { gridH: 32, gridV: 0, paper: 'A4', landscape: false, flow: 'v', gridOpacity: 100, gridDir: 'both', pageFirst: 0, pageLast: 0, pattern: null, ...o.settings }
        const book = window.__book = { pages: scenes.map((scene, i) => ({ id: 'p' + i, scene, settings: { ...base, ...(o.papers && o.papers[i]) } })), at: o.at ?? 0, layers: [], saves: [], viewports: [], overview: 0, images: {}, ranges: [], goes: [], inks: [], flushes: new Set(), made: scenes.length, options: o }
        const image = async (p) => { const b = await window.__xuan.pages.image(p.scene, p.settings, { width: 794 }); return b && URL.createObjectURL(b) }
        for (const p of book.pages) p.image = await image(p)
        /** The page's picture is behind what is written on it, until it is drawn again. */
        const dirty = (p) => {
          p.stale = true
          clearTimeout(p.redraw)
          p.redraw = setTimeout(async () => { p.image = await image(p); p.stale = false; book.tick() }, o.pictureDelay ?? 120)
        }
        const App = () => {
          const [layers, setLayers] = useState([{ id: book.pages[book.at].id, view: null, ready: true }])
          const [, tick] = useState(0)
          book.layers = layers
          // The keyboard follows the page in charge, as a host does it
          const front = layers.findLast(x => x.ready && !x.asleep)?.id
          H.React.useEffect(() => { if (o.strip) document.querySelector('.layer[data-id=' + front + '] .excalidraw')?.focus({ preventScroll: true }) }, [front])
          book.tick = () => tick(n => n + 1)
          const go = (from, to, view) => {
            book.goes.push({ from, to, view })
            const wanted = book.pages[to]?.id
            if (o.throws) throw new Error('no such page')
            if (o.refuse) return false
            if (o.never) return new Promise(() => {})
            const swap = () => {
              // A later request replaces a page that has not taken over yet
              if (book.turn !== turn || !book.pages.some(p => p.id === wanted)) return
              book.at = book.pages.findIndex(p => p.id === wanted) // pages may have been added or removed meanwhile
              const id = wanted
              // A strip: canvases that were written on sleep on for their undo history. Back to the page still in charge: the one on its way is dropped
              if (o.strip) setLayers(l => {
                const rest = l.filter(x => x.id !== id || x.id === from).flatMap(x => x.ready || x.asleep ? [x] : x.kept ? [{ ...x, asleep: true }] : [])
                if (id === from) return rest
                const slept = l.find(x => x.id === id && (x.asleep || x.kept))
                return [...rest, { id, view, ready: false, kept: !!slept }]
              })
              else setLayers(l => [...l.filter(x => x.id === from), { id, view, ready: false }])
            }
            const turn = book.turn = (book.turn || 0) + 1
            if (!o.delay) return swap()
            return new Promise(resolve => setTimeout(() => { swap(); resolve() }, o.delay))
          }
          const ids = book.pages.map(p => p.id)
          return layers.map((l) => {
            const i = book.pages.findIndex(p => p.id === l.id)
            const p = book.pages[i]
            const face = (q) => q ? { settings: q.settings, image: q.image, stale: !!q.stale } : null
            // Sideways the arriving canvas takes the input at once; in a strip the one in charge keeps it until the other is ready
            const old = o.strip ? l !== layers.findLast(x => x.ready && !x.asleep) : l.id !== book.pages[book.at].id
            return h('div', { key: l.id, className: 'layer', 'data-id': l.id, style: { position: 'absolute', inset: 0, opacity: l.ready && !l.asleep ? 1 : 0, visibility: l.asleep ? 'hidden' : undefined, zIndex: l === layers.at(-1) ? 1 : 0, pointerEvents: old ? 'none' : 'auto' } },
              h(window.__xuan.Canvas, {
                initialData: p.scene, theme: o.theme || 'light', langCode: 'en', settings: p.settings, initialTools: book.tools, initialViewport: l.view,
                onSettings({ tools, ...patch }) { if (tools) book.tools = { ...book.tools, ...tools }; if (Object.keys(patch).length) { p.settings = { ...p.settings, ...patch }; book.tick() } },
                onViewportChange(v) { book.viewports.push([p.id, v]); if (!old) window.__canvasCamera = v },
                onSceneChange(read) { const text = read(); const s = JSON.parse(text); p.scene = s; if ((p.texts ??= []).at(-1) !== text) { if (p.texts.push(text) > 1) dirty(p) } book.saves.push([p.id, s.elements.map(e => e.id)]) },
                registerApplier(fn) { p.apply = fn; return () => { p.apply = null } },
                book: {
                  index: i, count: book.pages.length,
                  ...(o.strip ? {
                    strip: {
                      ids,
                      page: (n) => face(book.pages[n]),
                      onRange: (first, last) => { book.ranges.push([first, last]) },
                      onGo: (to, view) => go(l.id, to, view),
                      registerFlush: (flush) => { book.flushes.add(flush); return () => book.flushes.delete(flush) },
                      onInk: async (n, elements) => {
                        book.inks.push([n, elements.map(e => e.id)])
                        const q = book.pages[n]
                        await new Promise(r => setTimeout(r, 30))
                        if (o.inkFails && o.inkFails-- > 0) return false
                        const have = new Set(q.scene.elements.map(e => e.id))
                        const fresh = elements.filter(e => !have.has(e.id))
                        if (fresh.length) {
                          q.scene = { ...q.scene, elements: [...q.scene.elements, ...fresh] }
                          q.apply?.(q.scene)
                          dirty(q)
                        }
                        return true
                      },
                    },
                    asleep: !!l.asleep, view: l.view,
                  } : {
                    prev: face(book.pages[i - 1]), next: face(book.pages[i + 1]),
                    onTurn: (d, view) => go(l.id, i + d, view),
                  }),
                  onAdd: (view) => { if (o.refuse) return false; book.pages.push({ id: 'p' + book.made++, scene: { type: 'excalidraw', version: 2, elements: [], appState: { viewBackgroundColor: '#ffffff' }, files: {} }, settings: { ...p.settings } }); return go(l.id, book.pages.length - 1, view) },
                  onOverview: () => { book.overview++ },
                  onReady: () => { setLayers(ls => {
                    const top = ls.at(-1)
                    if (top.id !== l.id) return ls
                    const slept = o.strip ? ls.slice(0, -1).filter(x => book.pages.find(p => p.id === x.id).texts?.length > 1).slice(-2).map(x => ({ ...x, ready: true, asleep: true })) : []
                    return [...slept, { ...top, ready: true }]
                  }) },
                },
              }))
          })
        }
        const root = window.__canvasRoot = H.reactClient.createRoot(document.getElementById('canvas'))
        root.render(h(App))
      }, scenes, opts)
      await page.waitForFunction(() => !!document.querySelector('.amx-pagepill'))
    },
    setBoard: (patch) => call(([p]) => window.__setBoard(p), patch),
    applyRemote: (scene, opts) => call(([s, o]) => window.__applier(s, o || undefined), scene, opts ?? null),
    canvasScene: () => page.evaluate(() => (window.__readScene ? JSON.parse(window.__readScene()) : null)),
    canvasCamera: (pannedFrom) => page.evaluate(async (from) => {
      // Never seed this with initialViewport or the requested fit. Sample three consecutive frames after the write.
      let last
      let stable = 0
      for (let frame = 0; frame < 120; frame++) {
        await new Promise(requestAnimationFrame)
        const c = window.__canvasCamera
        if (!c || (from && c.x === from.x && c.y === from.y)) continue
        stable = last && c.x === last.x && c.y === last.y && c.z === last.z ? stable + 1 : 1
        if (stable === 3) return c
        last = c
      }
      throw new Error(from ? 'Canvas did not settle after the wheel pan' : 'No settled canvas camera')
    }, pannedFrom ?? null),
    async undo() {
      await page.locator('.excalidraw canvas').last().click({ position: { x: 1100, y: 700 } })
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
      await page.waitForTimeout(100)
    },
    close: () => browser.close(),
  }
}

module.exports = { openAgentPage, ORIGIN }
