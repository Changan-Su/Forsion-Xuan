/** What the engine draws again when the page is scrolled or the eraser moves (hooks: build/engine.cjs, PAINT_PATCHES).
 *
 *  The engine keeps all finished ink on one canvas and draws every visible element again for each frame of a pan and each
 *  move of the eraser. A page of handwriting is a thousand elements, so a tablet drops frames there. Here:
 *  - a frame that only scrolled moves the picture by whole device pixels and draws the uncovered edge;
 *  - a frame in which the eraser marked or released strokes draws the boxes of those strokes;
 *  - an eraser move that marks nothing new draws nothing (`sameErasure`);
 *  - the box of a stroke is measured once per points array, not once per frame (`pointBounds`).
 *  Anything else, and anything that cannot be told apart for certain, is drawn in full. Exports are not touched.
 *
 *  ⚠️ Every frame is drawn at a scroll rounded to whole device pixels, full ones too. Otherwise the edge drawn now would sit
 *     a fraction of a pixel away from the ink that was moved. `snapScroll` is shared with the paper and its lines, so that
 *     ink and lines round the same way and do not shimmer against each other. */
import type { AppState } from '@excalidraw/excalidraw/types'

type Point = readonly [number, number]
type Box = readonly [number, number, number, number]
export interface PaintElement {
  id: string
  type: string
  x: number
  y: number
  angle: number
  width: number
  height: number
  strokeWidth: number
  points?: readonly Point[]
}
type Config = Record<string, unknown> & { isExporting?: boolean; elementsPendingErasure?: ReadonlySet<string>; pendingFlowchartNodes?: unknown }
export interface PaintArgs {
  canvas: HTMLCanvasElement
  scale: number
  elementsMap: ReadonlyMap<string, PaintElement>
  allElementsMap: unknown
  visibleElements: readonly PaintElement[]
  appState: AppState
  renderConfig: Config
  /** Added by the patch: changes whenever the scene, an image or a font does. */
  canvasNonce?: unknown
  /** Added by the patch: the part of the state this canvas depends on, as the engine itself picks it. */
  paintState?: Record<string, unknown>
  /** This call comes from here: draw, do not ask again. */
  forsionPart?: true
}
interface Painted {
  args: PaintArgs
  w: number
  h: number
  /** Scroll in device pixels. */
  x: number
  y: number
  erasing: ReadonlySet<string>
}

const bounds = new WeakMap<readonly Point[], { n: number; box: Box }>()
/** Smallest box around the points. The engine never changes a points array in place; the length is checked all the same. */
export function pointBounds(points: readonly Point[]): Box {
  const known = bounds.get(points)
  if (known?.n === points.length) return known.box
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  const box: Box = [x0, y0, x1, y1]
  bounds.set(points, { n: points.length, box })
  return box
}

export const sameErasure = (now: ReadonlySet<string>, ids: readonly string[]): boolean => now.size === ids.length && ids.every((id) => now.has(id))

/** The scroll whose ink falls on whole device pixels. */
export const snapScroll = (scroll: number, zoom: number, scale: number): number => Math.round(scroll * zoom * scale) / (zoom * scale)

/** Where a stroke can have ink, in scene units. Its picture is padded by 12 stroke widths in the engine. */
function inkBox(e: PaintElement): Box {
  const [x0, y0, x1, y1] = pointBounds(e.points!)
  const pad = e.strokeWidth * 12 + 8
  if (!e.angle) return [e.x + x0 - pad, e.y + y0 - pad, e.x + x1 + pad, e.y + y1 + pad]
  const r = Math.hypot(x1 - x0, y1 - y0) / 2 + pad // turned: the circle around it
  const [cx, cy] = [e.x + (x0 + x1) / 2, e.y + (y0 + y1) / 2]
  return [cx - r, cy - r, cx + r, cy + r]
}

const maps = new WeakMap<object, { key: readonly unknown[]; map: unknown }>()
/** Hook: the map of drawn elements. `key` is everything it is made of; while that stays the same, so does the map, and a
 *  frame that only scrolled can be told from one that changed something. */
export function keepMap<T>(scene: object, key: readonly unknown[], make: () => T): T {
  const known = maps.get(scene)
  if (known && known.key.every((part, i) => Object.is(part, key[i]))) return known.map as T
  const map = make()
  maps.set(scene, { key, map })
  return map
}

const SCROLL = new Set(['scrollX', 'scrollY', 'zoom'])
function sameFields(a: Record<string, unknown>, b: Record<string, unknown>, skip: (key: string) => boolean): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => skip(k) || Object.is(a[k], b[k]))
}
const sameScene = (a: PaintArgs, b: PaintArgs): boolean =>
  a.canvasNonce === b.canvasNonce && a.scale === b.scale && a.elementsMap === b.elementsMap && a.allElementsMap === b.allElementsMap &&
  a.appState.zoom.value === b.appState.zoom.value && !a.renderConfig.pendingFlowchartNodes && !b.renderConfig.pendingFlowchartNodes &&
  sameFields(a.paintState!, b.paintState!, (k) => SCROLL.has(k)) && sameFields(a.renderConfig, b.renderConfig, (k) => k === 'elementsPendingErasure')

const NONE: ReadonlySet<string> = new Set()
const painted = new WeakMap<HTMLCanvasElement, Painted>()
const watched = new WeakSet<HTMLCanvasElement>()
/** The system may drop a canvas's memory while the app is in the background. It comes back blank. */
function watchLoss(canvas: HTMLCanvasElement): void {
  if (watched.has(canvas)) return
  watched.add(canvas)
  for (const type of ['contextlost', 'contextrestored']) canvas.addEventListener(type, () => painted.delete(canvas))
}

/** Hook: the engine is about to draw all finished ink. True = drawn here. */
export function paintStatic(args: PaintArgs, draw: (args: PaintArgs) => void): boolean {
  const { canvas, scale, appState: st, renderConfig } = args
  if (renderConfig.isExporting || !args.paintState) return false
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  watchLoss(canvas)
  const unit = st.zoom.value * scale
  const [w, h] = [canvas.width, canvas.height]
  const [x, y] = [Math.round(st.scrollX * unit), Math.round(st.scrollY * unit)]
  const appState = { ...st, scrollX: x / unit, scrollY: y / unit } as AppState
  const erasing = new Set(renderConfig.elementsPendingErasure ?? NONE)
  const last = painted.get(canvas)
  // Recorded after drawing: a drawing that throws must not be taken for a finished one.
  painted.delete(canvas)
  const done = (): true => { painted.set(canvas, { args, w, h, x, y, erasing }); return true }
  const full = (): true => { draw({ ...args, appState, forsionPart: true }); return done() }

  if (!last || last.w !== w || last.h !== h || !sameScene(last.args, args)) return full()
  const [dx, dy] = [x - last.x, y - last.y]
  const scrolled = last.args.appState.scrollX !== st.scrollX || last.args.appState.scrollY !== st.scrollY
  const marked: string[] = [...erasing].filter((id) => !last.erasing.has(id)).concat([...last.erasing].filter((id) => !erasing.has(id)))
  if (!scrolled && !marked.length) return full() // asked for a reason not known here
  if (Math.abs(dx) >= w || Math.abs(dy) >= h) return full()

  // Device pixels, whole ones: the clip has hard edges.
  const areas: Box[] = []
  if (dx) areas.push(dx > 0 ? [0, 0, dx, h] : [w + dx, 0, w, h])
  if (dy) areas.push(dy > 0 ? [0, 0, w, dy] : [0, h + dy, w, h])
  // The engine takes an element for visible by its points, without the width of the stroke. Ink that reached over the edge
  // before that is missing from the picture, so an element is drawn whole in the frame it first counts.
  const shown = new Set(scrolled ? last.args.visibleElements : args.visibleElements)
  const entered = args.visibleElements.filter((e) => !shown.has(e))
  for (const e of [...marked.map((id) => args.elementsMap.get(id)), ...entered]) {
    if (!e) continue // marked together with something that is not on this canvas
    if (e.type !== 'freedraw' || !e.points) return full() // a frame fades what is in it, a shape its label
    const b = inkBox(e)
    const area: Box = [
      Math.max(0, Math.floor((b[0] + appState.scrollX) * unit)), Math.max(0, Math.floor((b[1] + appState.scrollY) * unit)),
      Math.min(w, Math.ceil((b[2] + appState.scrollX) * unit)), Math.min(h, Math.ceil((b[3] + appState.scrollY) * unit)),
    ]
    if (area[2] > area[0] && area[3] > area[1]) areas.push(area)
  }
  if (dx || dy) {
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'copy'
    ctx.drawImage(canvas, dx, dy)
    ctx.restore()
  }
  if (!areas.length) return done()
  const near = areas.map((a): Box => [a[0] / unit - appState.scrollX, a[1] / unit - appState.scrollY, a[2] / unit - appState.scrollX, a[3] / unit - appState.scrollY])
  // Only strokes are left out by their box. Shapes, text and frames are few, and have arrowheads, labels and links outside theirs.
  const visibleElements = args.visibleElements.filter((e) => {
    if (e.type !== 'freedraw' || !e.points) return true
    const b = inkBox(e)
    return near.some((a) => b[0] < a[2] && b[2] > a[0] && b[1] < a[3] && b[3] > a[1])
  })
  ctx.save()
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.beginPath()
    for (const a of areas) ctx.rect(a[0], a[1], a[2] - a[0], a[3] - a[1])
    ctx.clip()
    draw({ ...args, appState, visibleElements, forsionPart: true })
  } finally {
    ctx.restore()
  }
  return done()
}

export function installScrollPaint(): void {
  ;(globalThis as Record<string, unknown>).__forsionScrollPaint = { paintStatic, pointBounds, sameErasure, keepMap }
}
