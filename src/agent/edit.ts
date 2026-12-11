/** board_edit: ops / graph / mermaid → a complete new scene. Engine work (element completion, text measuring,
 *  fractional indices) goes through `AgentEngine`; everything else is pure so it runs under `node --test`.
 *
 *  Invariants: the input scene is never mutated (clone-on-write); every touched element ends with version + 1,
 *  a new versionNonce and `updated`; deletes are tombstones; any op error → `errors` and the input scene back. */
import { BOARD_SHAPES } from './types'
import type {
  AgentEditRequest,
  AgentEditResult,
  AgentEngine,
  BoardAt,
  BoardOp,
  BoardStyle,
  El,
  LabelSpec,
  SceneLike,
  ShapeSkeleton,
  TextSpec,
} from './types'
import {
  BOUND_TEXT_PADDING,
  CONTAINERS,
  LINEAR,
  absPoints,
  bbox,
  bindingGap,
  boxContains,
  center,
  insetPolygon,
  labelAnchor,
  outlineExit,
  polygon,
  polylineCrossesPolygon,
  unionBox,
  type Box,
  type Pt,
} from './geom'
import { nudgeFree, placeRelative, placementRefs } from './place'
import { layeredLayout } from './layout'
import { parseMermaid, type ParsedGraph } from './mermaid'
import { checkScene } from './check'

class OpError extends Error {}
const fail = (message: string): never => {
  throw new OpError(message)
}

const FONT_SIZE = 20
const EDGE_FONT_SIZE = 16
const FRAME_PAD = 40
const BLOCK_GAP = 120
const FRAMES = new Set(['frame', 'magicframe'])
const SOLID = new Set(['rectangle', 'ellipse', 'diamond', 'text', 'image', 'embeddable', 'iframe'])
/** Open-color pairs Excalidraw's own palette uses: readable on light and dark themes. */
const NODE_STYLE: Record<string, { strokeColor: string; backgroundColor: string }> = {
  rectangle: { strokeColor: '#1971c2', backgroundColor: '#e7f5ff' },
  ellipse: { strokeColor: '#2f9e44', backgroundColor: '#ebfbee' },
  diamond: { strokeColor: '#f08c00', backgroundColor: '#fff9db' },
}
const STYLE_KEYS = ['strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth', 'strokeStyle', 'roughness', 'opacity'] as const
const ENUMS: Record<string, readonly string[]> = {
  fillStyle: ['solid', 'hachure', 'cross-hatch', 'zigzag'],
  strokeStyle: ['solid', 'dashed', 'dotted'],
  textAlign: ['left', 'center', 'right'],
}
const RANGES: Record<string, [number, number]> = { strokeWidth: [0.5, 32], roughness: [0, 2], opacity: [0, 100], fontSize: [6, 400] }

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const numOrFail = (v: unknown, what: string): number | undefined => {
  if (v === undefined || v === null) return undefined
  if (!isNum(v)) fail(`${what} must be a finite number`)
  return v as number
}

function checkStyle(s: unknown): BoardStyle | undefined {
  if (s === undefined || s === null) return undefined
  if (typeof s !== 'object' || Array.isArray(s)) fail('style must be an object')
  const style = s as Record<string, unknown>
  for (const [k, v] of Object.entries(style)) {
    if (v === undefined) continue
    if (k === 'strokeColor' || k === 'backgroundColor') {
      if (typeof v !== 'string' || !v.trim()) fail(`style.${k} must be a colour string like "#1971c2" or "transparent"`)
    } else if (ENUMS[k]) {
      if (!ENUMS[k].includes(v as string)) fail(`style.${k} must be one of ${ENUMS[k].join(', ')}`)
    } else if (RANGES[k]) {
      const [lo, hi] = RANGES[k]
      if (!isNum(v) || v < lo || v > hi) fail(`style.${k} must be a number from ${lo} to ${hi}`)
    } else fail(`unknown style key "${k}"`)
  }
  return style as BoardStyle
}

const styleProps = (s?: BoardStyle): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const k of STYLE_KEYS) if (s?.[k] !== undefined) out[k] = s[k]
  return out
}

const pointsSize = (pts: ReadonlyArray<readonly [number, number]>) => {
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

type Linear = { from: string; to: string; label?: string; kind: 'arrow' | 'line'; style?: BoardStyle; both?: boolean; id?: unknown }

const rejected = (scene: SceneLike, errors: string[]): AgentEditResult => ({ scene, idMap: {}, changed: { added: [], updated: [], deleted: [] }, issues: [], errors })

export async function editScene(engine: AgentEngine, scene: SceneLike, req: AgentEditRequest): Promise<AgentEditResult> {
  try {
    return await editUnsafe(engine, scene, req)
  } catch (e) {
    // A bug or malformed scene must still answer "invalid, nothing written", never half a scene.
    return rejected(scene, [`internal error: ${e instanceof Error ? e.message : String(e)}`])
  }
}

async function editUnsafe(engine: AgentEngine, scene: SceneLike, req: AgentEditRequest): Promise<AgentEditResult> {
  const reject = (errors: string[]) => rejected(scene, errors)
  if (!req || typeof req !== 'object') return reject(['request must be an object'])
  const ops = req.ops ?? []
  if (!Array.isArray(ops)) return reject(['ops must be an array'])
  if (!ops.length && !req.graph && !req.mermaid) return reject(['nothing to do: give ops, graph or mermaid'])
  if (req.graph && req.mermaid) return reject(['give either graph or mermaid, not both'])

  let mermaid: ParsedGraph | undefined
  if (req.mermaid !== undefined) {
    if (typeof req.mermaid !== 'string' || !req.mermaid.trim()) return reject(['mermaid must be a non-empty string'])
    const parsed = parseMermaid(req.mermaid)
    if (parsed.error) return reject([`mermaid: ${parsed.error}`])
    if (!parsed.graph?.nodes.length) return reject(['mermaid: no nodes found'])
    mermaid = parsed.graph
  }

  const appFont = scene.appState?.currentItemFontFamily
  const ed = new Editor(engine, scene.elements ?? [], isNum(appFont) ? appFont : undefined)
  // Fonts first: every measurement below must see the real glyphs (Chinese labels fall back to Xiaolai).
  await engine.ensureFonts(ed.textsToLoad(ops, req.graph, mermaid))

  const errors: string[] = []
  const run = (where: string, fn: () => void) => {
    try {
      fn()
    } catch (e) {
      if (!(e instanceof OpError)) throw e
      errors.push(`${where}: ${e.message}`)
    }
  }
  if (mermaid) run('mermaid', () => ed.graph(mermaid!, req.at))
  else if (req.graph) run('graph', () => ed.graph(ed.checkGraph(req.graph), req.at))
  ops.forEach((op, i) => {
    if (errors.length >= 20) return
    const name = op && typeof op === 'object' && typeof op.op === 'string' ? op.op : '?'
    run(`op ${i + 1} (${name})`, () => ed.apply(op))
  })
  if (errors.length) return reject(errors)
  return ed.finish(scene)
}

class Editor {
  readonly input = new Map<string, El>()
  readonly els = new Map<string, El>()
  readonly order: string[] = []
  /** Ids whose object in `els` is ours (clone or new) and may be written. */
  readonly own = new Set<string>()
  readonly touched = new Set<string>()
  readonly added = new Set<string>()
  readonly temp = new Map<string, string>()
  readonly idMap: Record<string, string> = {}
  readonly frameGrow = new Set<string>()
  /** Ids handed out but not inserted yet (graph nodes are created before they are placed). */
  readonly reserved = new Set<string>()
  private autoNext: { x: number; y: number } | null = null

  constructor(
    readonly engine: AgentEngine,
    elements: readonly El[],
    readonly fontFamily: number | undefined,
  ) {
    for (const el of elements) {
      if (!el || typeof el.id !== 'string' || this.els.has(el.id)) continue
      this.input.set(el.id, el)
      this.els.set(el.id, el)
      this.order.push(el.id)
    }
  }

  // ── element access ────────────────────────────────────────────────────────
  get(id: string): El | undefined {
    return this.els.get(id)
  }
  live(id: string | null | undefined): El | undefined {
    const e = id ? this.els.get(id) : undefined
    return e && !e.isDeleted ? e : undefined
  }
  liveAll(): El[] {
    return this.order.map((id) => this.els.get(id)!).filter((e) => !e.isDeleted)
  }
  /** Writable copy (clone-on-write); marks existing elements as touched. */
  mut(id: string): El {
    if (!this.own.has(id)) {
      this.els.set(id, { ...this.els.get(id)! })
      this.own.add(id)
    }
    if (!this.added.has(id)) this.touched.add(id)
    return this.els.get(id)!
  }
  insert(created: El[], frameId: string | null): void {
    for (const el of created) {
      if (frameId) el.frameId = frameId
      this.els.set(el.id, el)
      this.own.add(el.id)
      this.added.add(el.id)
      this.order.push(el.id)
    }
    if (frameId) this.frameGrow.add(frameId)
  }
  /** Element by real id or batch tempId; must be live. */
  ref(raw: unknown, what = 'element'): string {
    if (typeof raw !== 'string' || !raw) return fail(`${what} id is missing`)
    const id = this.temp.get(raw) ?? raw
    if (!this.live(id)) fail(`no ${what} "${raw}" on the board${this.temp.has(raw) ? ' (deleted in this batch)' : ''}`)
    return id
  }
  /** Like ref(), but a bound label stands for its container. */
  shapeRef(raw: unknown, what = 'element'): string {
    const id = this.ref(raw, what)
    const c = this.get(id)!.containerId
    return c && this.live(c) ? c : id
  }
  frameRef(raw: unknown): string {
    const id = this.ref(raw, 'frame')
    if (!FRAMES.has(this.get(id)!.type)) fail(`"${raw}" is a ${this.get(id)!.type}, not a frame`)
    return id
  }
  /** Preferred id kept unless taken (tombstones count); otherwise a fresh id, reported in idMap. */
  newId(preferred?: unknown): string {
    if (preferred !== undefined && (typeof preferred !== 'string' || !/^[\w-]{1,64}$/.test(preferred))) fail('id must be 1-64 letters, digits, "_" or "-"')
    const taken = (id: string) => this.els.has(id) || this.reserved.has(id)
    let id: string
    if (typeof preferred === 'string' && !taken(preferred)) id = preferred
    else {
      do id = this.engine.randomId()
      while (taken(id))
      if (typeof preferred === 'string') this.idMap[preferred] = id
    }
    this.reserved.add(id)
    return id
  }
  remember(tempId: unknown, id: string): void {
    if (tempId === undefined) return
    if (typeof tempId !== 'string' || !tempId) fail('tempId must be a non-empty string')
    if (this.temp.has(tempId as string)) fail(`tempId "${tempId}" is used twice in this batch`)
    this.temp.set(tempId as string, id)
    this.idMap[tempId as string] = id
  }
  boundTextOf(container: El): El | undefined {
    for (const b of container.boundElements ?? []) {
      if (b?.type !== 'text') continue
      const t = this.live(b.id)
      if (t) return t
    }
    return undefined
  }
  addBound(targetId: string, ref: { id: string; type: string }): void {
    const t = this.get(targetId)!
    if ((t.boundElements ?? []).some((b) => b.id === ref.id)) return
    this.mut(targetId).boundElements = [...(t.boundElements ?? []), ref]
  }
  removeBound(targetId: string, id: string): void {
    const t = this.get(targetId)!
    if (!(t.boundElements ?? []).some((b) => b.id === id)) return
    this.mut(targetId).boundElements = (t.boundElements ?? []).filter((b) => b.id !== id)
  }
  translate(id: string, dx: number, dy: number): void {
    if (!dx && !dy) return
    const m = this.mut(id)
    m.x += dx
    m.y += dy
  }

  // ── fonts ─────────────────────────────────────────────────────────────────
  textsToLoad(ops: readonly BoardOp[], graph: AgentEditRequest['graph'], mermaid: ParsedGraph | undefined): TextSpec[] {
    const out: TextSpec[] = []
    const push = (text: unknown, fontSize = FONT_SIZE, fontFamily = this.fontFamily) => {
      if (typeof text === 'string' && text.trim()) out.push({ text, fontSize, fontFamily })
    }
    for (const op of Array.isArray(ops) ? ops : []) {
      if (!op || typeof op !== 'object') continue
      const o = op as Record<string, unknown>
      push(o.label, isNum((o.style as BoardStyle)?.fontSize) ? (o.style as BoardStyle).fontSize : FONT_SIZE)
      push(o.text)
      if (o.op === 'update' && typeof o.id === 'string') {
        // A resize / restyle re-wraps the existing label in its own font.
        const el = this.live(o.id)
        const t = el && (el.type === 'text' ? el : this.boundTextOf(el))
        if (t) push(t.originalText ?? t.text, t.fontSize, t.fontFamily)
      }
    }
    const list = (v: unknown): Array<{ label?: unknown } | null> => (Array.isArray(v) ? v : [])
    for (const n of list(graph ? graph.nodes : mermaid?.nodes)) push(n?.label)
    for (const e of list(graph ? graph.edges : mermaid?.edges)) push(e?.label, EDGE_FONT_SIZE)
    return out
  }

  // ── geometry helpers ──────────────────────────────────────────────────────
  contentBox(): Box | null {
    return unionBox(this.liveAll().filter((e) => !e.containerId).map(bbox))
  }
  obstacles(frameId: string | null, skip: ReadonlySet<string>): Box[] {
    return this.liveAll()
      .filter((e) => !e.containerId && !skip.has(e.id) && (frameId ? e.frameId === frameId : true) && e.id !== frameId)
      .map(bbox)
  }
  /** Default slot: a column to the right of the existing content. */
  autoSlot(w: number, h: number, skip: ReadonlySet<string>): { x: number; y: number } {
    if (!this.autoNext) {
      const box = this.contentBox()
      this.autoNext = box ? { x: Math.round(box.maxX + BLOCK_GAP), y: Math.round(box.minY) } : { x: 0, y: 0 }
    }
    const p = nudgeFree(this.autoNext.x, this.autoNext.y, w, h, 'down', this.obstacles(null, skip))
    this.autoNext = { x: this.autoNext.x, y: p.y + h + 40 }
    return p
  }
  /** Next free slot inside a frame, filling rows left to right. */
  frameSlot(frameId: string, w: number, h: number, skip: ReadonlySet<string>): { x: number; y: number } {
    const f = this.get(frameId)!
    const kids = this.liveAll().filter((e) => e.frameId === frameId && !e.containerId && !LINEAR.has(e.type) && !skip.has(e.id))
    if (!kids.length) return { x: f.x + FRAME_PAD, y: f.y + FRAME_PAD }
    const box = unionBox(kids.map(bbox))!
    const lastRowTop = Math.max(...kids.map((k) => bbox(k).minY))
    const row = kids.filter((k) => bbox(k).minY >= lastRowTop - 10)
    const rowRight = Math.max(...row.map((k) => bbox(k).maxX))
    if (rowRight + 60 + w <= f.x + Math.max(f.width, 600) - FRAME_PAD) return nudgeFree(rowRight + 60, lastRowTop, w, h, 'right', kids.map(bbox))
    return { x: f.x + FRAME_PAD, y: box.maxY + 60 }
  }
  /** Top-left for a w×h box from x / y / at / frame, else the default slot. */
  position(o: { x?: unknown; y?: unknown; at?: BoardAt }, w: number, h: number, frameId: string | null, skip: ReadonlySet<string>): { x: number; y: number } {
    const x = numOrFail(o.x, 'x')
    const y = numOrFail(o.y, 'y')
    if (x !== undefined && y !== undefined) return { x, y }
    if (o.at !== undefined && (typeof o.at !== 'object' || o.at === null)) fail('at must be an object')
    const refs = placementRefs(o.at)
    let p: { x: number; y: number }
    if (refs.length) {
      const at = o.at!
      if (at.gap !== undefined && !isNum(at.gap)) fail('at.gap must be a number')
      for (const r of refs) if (skip.has(this.temp.get(r.ref) ?? r.ref)) fail(`cannot place relative to "${r.ref}", it is being placed itself`)
      const rel = placeRelative(at, w, h, (ref) => bbox(this.get(this.shapeRef(ref, 'placement reference'))!))!
      p = nudgeFree(rel.x, rel.y, w, h, rel.dir, this.obstacles(frameId, skip))
    } else p = frameId ? this.frameSlot(frameId, w, h, skip) : this.autoSlot(w, h, skip)
    return { x: x ?? p.x, y: y ?? p.y }
  }
  /** Box size that fits a label in a shape (the engine wraps longer labels and grows the height itself). */
  sizeFor(type: string, label: string | undefined, fontSize: number): { w: number; h: number } {
    if (!label) return type === 'ellipse' ? { w: 120, h: 80 } : type === 'diamond' ? { w: 140, h: 100 } : { w: 160, h: 80 }
    const m = this.engine.measure({ text: label, fontSize, fontFamily: this.fontFamily })
    const pad = BOUND_TEXT_PADDING * 2
    const clamp = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)))
    if (type === 'ellipse') return { w: clamp((m.width + pad) * Math.SQRT2 + 16, 120, 400), h: Math.round(Math.max(64, (m.height + pad) * Math.SQRT2 + 16)) }
    if (type === 'diamond') return { w: clamp((m.width + pad) * 2 + 24, 140, 440), h: Math.round(Math.max(80, (m.height + pad) * 2 + 16)) }
    return { w: clamp(m.width + 48, 120, 320), h: Math.round(Math.max(56, m.height + 32)) }
  }

  // ── connectors ────────────────────────────────────────────────────────────
  /** Polygons a new connector between a and b should not cross. */
  routeObstacles(a: El, b: El): Pt[][] {
    const ab = [bbox(a), bbox(b)]
    return this.liveAll()
      .filter((e) => SOLID.has(e.type) && !e.containerId && e.id !== a.id && e.id !== b.id)
      .filter((e) => !ab.some((x) => boxContains(bbox(e), x)))
      .map((e) => insetPolygon(polygon(e), 3))
  }
  /** Outline-to-outline path between two shapes, aimed at their centres. Bends once (a curved arrow) around shapes
   *  in the way, and when the pair is already connected, so a second / return connector does not sit on the first. */
  route(a: El, b: El): Pt[] {
    const fa = center(a)
    const fb = center(b)
    const ends = (mid?: Pt): Pt[] => {
      const pa = outlineExit(a, fa, mid ?? fb, bindingGap(a))
      const pb = outlineExit(b, fb, mid ?? fa, bindingGap(b))
      return mid ? [pa, mid, pb] : [pa, pb]
    }
    const straight = ends()
    const obstacles = this.routeObstacles(a, b)
    const clear = (path: Pt[]) => !obstacles.some((poly) => polylineCrossesPolygon(path, poly))
    const pair = new Set([a.id, b.id])
    const parallel = this.liveAll().filter(
      (e) => LINEAR.has(e.type) && e.startBinding && e.endBinding && e.startBinding.elementId !== e.endBinding.elementId && pair.has(e.startBinding.elementId) && pair.has(e.endBinding.elementId),
    ).length
    if (!parallel && clear(straight)) return straight
    const [p, q] = straight
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
    const n: Pt = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len]
    const m: Pt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
    const bend = (k: number) => ends([Math.round(m[0] + n[0] * k), Math.round(m[1] + n[1] * k)])
    const steps = parallel ? [1, 2, 3, 4].flatMap((i) => [i * 40 * (parallel % 2 ? 1 : -1) * Math.ceil(parallel / 2), -i * 40 * Math.ceil(parallel / 2)]) : [1, -1, 2, -2, 3, -3, 4, -4, 6, -6].map((k) => k * 50)
    for (const k of steps) {
      const path = bend(k)
      if (clear(path)) return path
    }
    return parallel ? bend(steps[0]) : straight
  }
  setPoints(id: string, abs: Pt[]): void {
    const m = this.mut(id)
    const [x0, y0] = abs[0]
    const pts = abs.map(([x, y]) => [x - x0, y - y0] as [number, number])
    Object.assign(m, { x: x0, y: y0, angle: 0, points: pts, ...pointsSize(pts) })
    this.placeArrowLabel(id)
  }
  placeArrowLabel(id: string): void {
    const el = this.get(id)!
    const t = this.boundTextOf(el)
    if (!t) return
    const [cx, cy] = labelAnchor(absPoints(el))
    const m = this.mut(t.id)
    m.x = cx - t.width / 2
    m.y = cy - t.height / 2
  }
  /** Re-aim the bound ends of an existing connector after its shapes moved (Excalidraw's orbit rule:
   *  from the binding's focus point towards the other end, stopped `gap` outside the outline). */
  reroute(arrowId: string): void {
    const a = this.live(arrowId)
    if (!a) return
    const sb = a.startBinding
    const eb = a.endBinding
    const s = sb ? this.live(sb.elementId) : undefined
    const e = eb ? this.live(eb.elementId) : undefined
    if (!s && !e) return
    const pts = absPoints(a)
    const n = pts.length
    const focus = (el: El, fp: [number, number] | null | undefined): Pt =>
      Array.isArray(fp) && isNum(fp[0]) && isNum(fp[1]) ? [el.x + el.width * fp[0], el.y + el.height * fp[1]] : center(el)
    const fs = s ? focus(s, sb!.fixedPoint) : undefined
    const fe = e ? focus(e, eb!.fixedPoint) : undefined
    let p0 = pts[0]
    let pn = pts[n - 1]
    if (s) p0 = sb!.mode === 'inside' ? fs! : outlineExit(s, fs!, n === 2 ? (fe ?? pn) : pts[1], bindingGap(s))
    if (e) pn = eb!.mode === 'inside' ? fe! : outlineExit(e, fe!, n === 2 ? (fs ?? p0) : pts[n - 2], bindingGap(e))
    this.setPoints(arrowId, [p0, ...pts.slice(1, -1), pn])
  }
  connectorsOf(ids: ReadonlySet<string>): El[] {
    return this.liveAll().filter((a) => LINEAR.has(a.type) && ((a.startBinding && ids.has(a.startBinding.elementId)) || (a.endBinding && ids.has(a.endBinding.elementId))))
  }
  /** A bound connector (arrow element; `line` = no arrowheads, still bound so it follows the shapes). */
  connector(o: Linear, frameHint: string | null = null): string {
    const from = this.shapeRef(o.from, 'from element')
    const to = this.shapeRef(o.to, 'to element')
    if (from === to) fail('cannot connect an element to itself')
    for (const id of [from, to]) if (LINEAR.has(this.get(id)!.type)) fail(`"${id}" is a ${this.get(id)!.type}; connect shapes, not connectors`)
    if (o.label !== undefined && typeof o.label !== 'string') fail('label must be a string')
    const style = checkStyle(o.style)
    const a = this.get(from)!
    const b = this.get(to)!
    const abs = this.route(a, b)
    const id = this.newId(o.id)
    const label = o.label?.trim() ? o.label : undefined
    const fontSize = style?.fontSize ?? EDGE_FONT_SIZE
    const skel: ShapeSkeleton = {
      id,
      type: 'arrow',
      x: abs[0][0],
      y: abs[0][1],
      points: abs.map(([x, y]) => [x - abs[0][0], y - abs[0][1]]),
      label: label ? { id: this.newId(), text: label, fontSize, fontFamily: this.fontFamily, strokeColor: style?.strokeColor } : undefined,
      props: {
        strokeColor: '#1e1e1e',
        strokeWidth: 2,
        roughness: 1,
        roundness: { type: 2 },
        startArrowhead: o.kind === 'arrow' && o.both ? 'arrow' : null,
        endArrowhead: o.kind === 'arrow' ? 'arrow' : null,
        ...styleProps(style),
      },
    }
    const created = this.engine.create(skel)
    const arrow = created[0]
    arrow.startBinding = { elementId: from, fixedPoint: [0.5001, 0.5001], mode: 'orbit' }
    arrow.endBinding = { elementId: to, fixedPoint: [0.5001, 0.5001], mode: 'orbit' }
    // The engine nudges ends by half a pixel; keep our outline points exactly.
    Object.assign(arrow, { x: skel.x, y: skel.y, points: skel.points, ...pointsSize(skel.points!) })
    const frame = frameHint ?? (a.frameId && a.frameId === b.frameId ? a.frameId : null)
    this.insert(created, frame)
    this.placeArrowLabel(id)
    this.addBound(from, { id, type: 'arrow' })
    this.addBound(to, { id, type: 'arrow' })
    return id
  }

  // ── labels ────────────────────────────────────────────────────────────────
  /** Set / replace / remove the bound label of a container or arrow; re-measured and centred by the engine. */
  setLabel(containerId: string, content: string, over: { fontSize?: number; textAlign?: string; strokeColor?: string; opacity?: number } = {}): void {
    const c = this.get(containerId)!
    const old = this.boundTextOf(c)
    if (!content.trim()) {
      if (old) {
        this.mut(old.id).isDeleted = true
        this.removeBound(containerId, old.id)
      }
      return
    }
    const spec: LabelSpec = {
      id: old?.id ?? this.newId(),
      text: content,
      fontSize: over.fontSize ?? old?.fontSize ?? (LINEAR.has(c.type) ? EDGE_FONT_SIZE : FONT_SIZE),
      fontFamily: old?.fontFamily ?? this.fontFamily,
      textAlign: over.textAlign ?? old?.textAlign ?? 'center',
      strokeColor: over.strokeColor ?? old?.strokeColor ?? c.strokeColor,
      opacity: over.opacity ?? (old?.opacity as number | undefined),
    }
    const { container: c2, text: t2 } = this.engine.layoutLabel(c, spec)
    if (!LINEAR.has(c.type) && (c2.width !== c.width || c2.height !== c.height || c2.x !== c.x || c2.y !== c.y)) {
      Object.assign(this.mut(containerId), { x: c2.x, y: c2.y, width: c2.width, height: c2.height })
      this.geometryChanged(new Set([containerId]))
    }
    if (old) {
      const m = this.mut(old.id)
      for (const k of ['x', 'y', 'width', 'height', 'text', 'originalText', 'rawText', 'fontSize', 'fontFamily', 'lineHeight', 'textAlign', 'verticalAlign', 'strokeColor', 'opacity', 'autoResize'])
        if (t2[k] !== undefined) m[k] = t2[k]
    } else {
      t2.groupIds = [...(c.groupIds ?? [])]
      this.insert([t2], c.frameId ?? null)
      this.addBound(containerId, { id: t2.id, type: 'text' })
    }
    if (LINEAR.has(c.type)) this.placeArrowLabel(containerId)
  }
  /** Re-measure a free text element after its content / font size changed (top-left stays). Text the user gave a fixed
   *  width (autoResize false) keeps it and wraps inside it, as in the editor; an engine that cannot wrap falls back to
   *  the unwrapped size. */
  remeasureText(id: string): void {
    const t = this.get(id)!
    const spec = { text: t.originalText ?? t.text ?? '', fontSize: t.fontSize ?? FONT_SIZE, fontFamily: t.fontFamily }
    const fixed = t.autoResize === false && typeof t.width === 'number' && t.width > 0 ? this.engine.wrap?.(spec, t.width) : null
    if (fixed) {
      Object.assign(this.mut(id), { text: fixed.text, height: fixed.height })
      return
    }
    const m = this.engine.measure(spec)
    Object.assign(this.mut(id), { width: m.width, height: m.height, autoResize: true })
  }
  /** Shapes moved / resized: their connectors follow. */
  geometryChanged(ids: ReadonlySet<string>, skipConnectors: ReadonlySet<string> = new Set()): void {
    for (const a of this.connectorsOf(ids)) if (!skipConnectors.has(a.id)) this.reroute(a.id)
  }

  // ── ops ───────────────────────────────────────────────────────────────────
  apply(op: BoardOp): void {
    if (!op || typeof op !== 'object') fail('op must be an object')
    switch (op.op) {
      case 'add':
        return this.add(op)
      case 'update':
        return this.update(op)
      case 'delete':
        return this.del(op.ids)
      case 'connect':
        if (op.kind !== undefined && op.kind !== 'arrow' && op.kind !== 'line') fail('kind must be "arrow" or "line"')
        if (op.tempId !== undefined && this.temp.has(op.tempId)) fail(`tempId "${op.tempId}" is used twice in this batch`)
        this.remember(op.tempId, this.connector({ from: op.from, to: op.to, label: op.label, kind: op.kind === 'line' ? 'line' : 'arrow', style: op.style }))
        return
      case 'group':
        return this.group(op.ids)
      case 'move':
        return this.move(op)
      default:
        fail(`unknown op "${(op as { op?: unknown }).op}" (use add, update, delete, connect, group or move)`)
    }
  }

  add(op: Extract<BoardOp, { op: 'add' }>): void {
    if (!(BOARD_SHAPES as readonly string[]).includes(op.type)) fail(`unknown type "${op.type}" (use ${BOARD_SHAPES.join(', ')})`)
    if (op.tempId !== undefined && this.temp.has(op.tempId)) fail(`tempId "${op.tempId}" is used twice in this batch`)
    for (const k of ['label', 'text'] as const) if (op[k] !== undefined && typeof op[k] !== 'string') fail(`${k} must be a string`)
    const style = checkStyle(op.style)
    const frameId = op.frame !== undefined ? this.frameRef(op.frame) : null
    if (op.type === 'arrow' || op.type === 'line') return this.addLinear(op, style, frameId)
    if (op.from !== undefined || op.to !== undefined) fail('from / to only apply to arrow and line')
    const w0 = numOrFail(op.width, 'width')
    const h0 = numOrFail(op.height, 'height')
    if ((w0 !== undefined && w0 <= 0) || (h0 !== undefined && h0 <= 0)) fail('width and height must be positive')
    const id = this.newId(op.id)
    const fontSize = style?.fontSize ?? FONT_SIZE
    let skel: ShapeSkeleton
    if (op.type === 'text') {
      const content = op.text ?? op.label
      if (!content?.trim()) fail('text needs "text"')
      if (w0 !== undefined || h0 !== undefined) fail('text sizes itself; set style.fontSize instead of width / height')
      skel = { id, type: 'text', x: 0, y: 0, text: content, fontSize, fontFamily: this.fontFamily, textAlign: style?.textAlign ?? 'left', props: { strokeColor: '#1e1e1e', ...styleProps(style) } }
    } else if (op.type === 'frame') {
      skel = { id, type: 'frame', x: 0, y: 0, width: w0 ?? 480, height: h0 ?? 320, name: (op.label ?? op.text)?.trim() || null, props: styleProps(style) }
    } else {
      const label = (op.label ?? op.text)?.trim() ? (op.label ?? op.text) : undefined
      const size = this.sizeFor(op.type, label, fontSize)
      skel = {
        id,
        type: op.type,
        x: 0,
        y: 0,
        width: w0 ?? size.w,
        height: h0 ?? size.h,
        label: label ? { id: this.newId(), text: label, fontSize, fontFamily: this.fontFamily, textAlign: style?.textAlign ?? 'center', strokeColor: style?.strokeColor } : undefined,
        props: {
          strokeColor: '#1e1e1e',
          backgroundColor: 'transparent',
          fillStyle: 'solid',
          strokeWidth: 2,
          roughness: 1,
          roundness: op.type === 'rectangle' ? { type: 3 } : op.type === 'diamond' ? { type: 2 } : null,
          ...styleProps(style),
        },
      }
    }
    const created = this.engine.create(skel)
    const main = created[0]
    const skip = new Set(created.map((e) => e.id))
    const p = this.position(op, main.width, main.height, frameId, skip)
    const dx = p.x - main.x
    const dy = p.y - main.y
    for (const el of created) {
      el.x += dx
      el.y += dy
    }
    this.insert(created, frameId)
    this.remember(op.tempId, id)
  }

  addLinear(op: Extract<BoardOp, { op: 'add' }>, style: BoardStyle | undefined, frameId: string | null): void {
    if (op.from !== undefined || op.to !== undefined) {
      if (op.from === undefined || op.to === undefined) fail('give both from and to (or x, y, width, height for a free line)')
      const id = this.connector({ from: op.from!, to: op.to!, label: op.label ?? op.text, kind: op.type === 'line' ? 'line' : 'arrow', style, id: op.id }, frameId)
      this.remember(op.tempId, id)
      return
    }
    const x = numOrFail(op.x, 'x')
    const y = numOrFail(op.y, 'y')
    const w = numOrFail(op.width, 'width') ?? 0
    const h = numOrFail(op.height, 'height') ?? 0
    if (x === undefined || y === undefined || (!w && !h)) fail(`a free ${op.type} needs x, y and width / height (or from and to)`)
    const id = this.newId(op.id)
    const label = (op.label ?? op.text)?.trim() ? (op.label ?? op.text) : undefined
    if (label && op.type === 'line') fail('a free line cannot carry a label; use an arrow or a text element')
    const created = this.engine.create({
      id,
      type: op.type,
      x: x!,
      y: y!,
      points: [[0, 0], [w, h]],
      label: label ? { id: this.newId(), text: label, fontSize: style?.fontSize ?? EDGE_FONT_SIZE, fontFamily: this.fontFamily } : undefined,
      props: { strokeColor: '#1e1e1e', strokeWidth: 2, roughness: 1, roundness: { type: 2 }, ...(op.type === 'arrow' ? { endArrowhead: 'arrow', startArrowhead: null } : {}), ...styleProps(style) },
    })
    Object.assign(created[0], { x, y, points: [[0, 0], [w, h]], ...pointsSize([[0, 0], [w, h]]) })
    this.insert(created, frameId)
    if (label) this.placeArrowLabel(id)
    this.remember(op.tempId, id)
  }

  update(op: Extract<BoardOp, { op: 'update' }>): void {
    let id = this.ref(op.id)
    let el = this.get(id)!
    // Editing a bound label = editing its container's label.
    if (el.type === 'text' && el.containerId && this.live(el.containerId)) {
      if ([op.x, op.y, op.width, op.height].some((v) => v !== undefined)) fail(`"${op.id}" is the label of ${el.containerId}; move or resize ${el.containerId} instead`)
      id = el.containerId
      el = this.get(id)!
    }
    for (const k of ['label', 'text'] as const) if (op[k] !== undefined && typeof op[k] !== 'string') fail(`${k} must be a string`)
    const style = checkStyle(op.style)
    const x = numOrFail(op.x, 'x')
    const y = numOrFail(op.y, 'y')
    const w = numOrFail(op.width, 'width')
    const h = numOrFail(op.height, 'height')
    if ((w !== undefined && w <= 0) || (h !== undefined && h <= 0)) fail('width and height must be positive')
    const geom = x !== undefined || y !== undefined || w !== undefined || h !== undefined
    const content = el.type === 'text' ? (op.text ?? op.label) : (op.label ?? op.text)
    let relabel = false

    if (LINEAR.has(el.type)) {
      if (geom && (el.startBinding || el.endBinding)) fail(`${id} is connected; move the shapes it connects, or delete it and connect again`)
      if (geom) {
        const pts = absPoints(el)
        const box = bbox(el)
        const sx = w !== undefined && box.maxX > box.minX ? w / (box.maxX - box.minX) : 1
        const sy = h !== undefined && box.maxY > box.minY ? h / (box.maxY - box.minY) : 1
        const ox = x ?? pts[0][0]
        const oy = y ?? pts[0][1]
        this.setPoints(id, pts.map(([px, py]) => [ox + (px - pts[0][0]) * sx, oy + (py - pts[0][1]) * sy]))
      }
    } else if (geom) {
      if (el.type === 'text' && (w !== undefined || h !== undefined)) fail('text sizes itself; set style.fontSize instead of width / height')
      const dx = (x ?? el.x) - el.x
      const dy = (y ?? el.y) - el.y
      const resized = (w !== undefined && w !== el.width) || (h !== undefined && h !== el.height)
      Object.assign(this.mut(id), { x: x ?? el.x, y: y ?? el.y, width: w ?? el.width, height: h ?? el.height })
      const moved = new Set([id])
      if (FRAMES.has(el.type) && (dx || dy)) {
        for (const k of this.liveAll()) if (k.frameId === id) {
          this.translate(k.id, dx, dy)
          moved.add(k.id)
        }
      }
      const t = CONTAINERS.has(el.type) ? this.boundTextOf(el) : undefined
      if (t && !moved.has(t.id)) {
        if (resized) relabel = true
        else this.translate(t.id, dx, dy)
      }
      this.geometryChanged(moved, new Set([...moved].filter((m) => LINEAR.has(this.get(m)!.type))))
      for (const m of moved) if (LINEAR.has(this.get(m)!.type)) this.reroute(m)
    }

    if (style) {
      const props = styleProps(style)
      Object.assign(this.mut(id), props)
      el = this.get(id)!
      if (el.type === 'text') {
        if (style.fontSize !== undefined || style.textAlign !== undefined) {
          Object.assign(this.mut(id), { fontSize: style.fontSize ?? el.fontSize, textAlign: style.textAlign ?? el.textAlign })
          // Alignment alone changes neither the glyphs nor the size: re-measuring would drop a width the user set.
          if (style.fontSize !== undefined) this.remeasureText(id)
        }
      } else {
        const t = this.boundTextOf(el)
        if (t) {
          // Like the editor: a container's stroke colour / opacity carry over to its label.
          const carry: Record<string, unknown> = {}
          if (style.strokeColor !== undefined) carry.strokeColor = style.strokeColor
          if (style.opacity !== undefined) carry.opacity = style.opacity
          if (Object.keys(carry).length) Object.assign(this.mut(t.id), carry)
          if (style.fontSize !== undefined || style.textAlign !== undefined) relabel = true
        } else if (style.fontSize !== undefined && content === undefined && !FRAMES.has(el.type)) fail(`${id} has no label; fontSize needs a label`)
      }
    }

    el = this.get(id)!
    if (content !== undefined) {
      if (FRAMES.has(el.type)) this.mut(id).name = content.trim() || null
      else if (el.type === 'text') {
        if (!content.trim()) fail('text cannot be empty; delete the element instead')
        Object.assign(this.mut(id), { text: content, originalText: content, rawText: content })
        this.remeasureText(id)
      } else if (CONTAINERS.has(el.type) || el.type === 'arrow') {
        this.setLabel(id, content, { fontSize: style?.fontSize, textAlign: style?.textAlign })
        relabel = false
      } else fail(`a ${el.type} cannot carry a label`)
    }
    if (relabel) {
      const t = this.boundTextOf(this.get(id)!)
      if (t) this.setLabel(id, t.originalText ?? t.text ?? '', { fontSize: style?.fontSize, textAlign: style?.textAlign })
    }
  }

  del(ids: unknown): void {
    if (!Array.isArray(ids) || !ids.length) fail('ids must be a non-empty array')
    const targets = new Set<string>()
    for (const raw of ids as unknown[]) {
      const id = this.ref(raw)
      if (targets.has(id)) fail(`"${raw}" is listed twice`)
      targets.add(id)
    }
    // A container / connector takes its label along. A deleted frame releases its contents (as in the editor:
    // children stay on the board with frameId null) unless they are listed too.
    for (const id of [...targets]) {
      const t = this.boundTextOf(this.get(id)!)
      if (t) targets.add(t.id)
    }
    for (const id of targets) this.mut(id).isDeleted = true
    for (const k of this.liveAll()) if (k.frameId && targets.has(k.frameId)) this.mut(k.id).frameId = null
    for (const id of targets) {
      const el = this.get(id)!
      if (LINEAR.has(el.type)) {
        for (const b of [el.startBinding, el.endBinding]) if (b && this.live(b.elementId)) this.removeBound(b.elementId, id)
      }
      if (el.type === 'text' && el.containerId && this.live(el.containerId)) this.removeBound(el.containerId, id)
    }
    // Connectors that stay lose their binding to what was deleted (they keep their geometry).
    for (const a of this.liveAll()) {
      if (!LINEAR.has(a.type)) continue
      if (a.startBinding && targets.has(a.startBinding.elementId)) this.mut(a.id).startBinding = null
      if (a.endBinding && targets.has(a.endBinding.elementId)) this.mut(a.id).endBinding = null
    }
  }

  group(ids: unknown): void {
    if (!Array.isArray(ids) || ids.length < 2) fail('group needs at least two ids')
    const set = new Set((ids as unknown[]).map((raw) => this.shapeRef(raw)))
    if (set.size < 2) fail('group needs at least two different elements')
    const gid = this.engine.randomId()
    for (const id of [...set]) {
      const t = this.boundTextOf(this.get(id)!)
      if (t) set.add(t.id)
    }
    for (const id of set) {
      const el = this.get(id)!
      this.mut(id).groupIds = [...(el.groupIds ?? []), gid]
    }
  }

  move(op: Extract<BoardOp, { op: 'move' }>): void {
    if (!Array.isArray(op.ids) || !op.ids.length) fail('ids must be a non-empty array')
    const main = new Set(op.ids.map((raw) => this.shapeRef(raw)))
    const set = new Set(main)
    for (const id of main) if (FRAMES.has(this.get(id)!.type)) for (const k of this.liveAll()) if (k.frameId === id) set.add(k.id)
    for (const id of [...set]) {
      const t = this.boundTextOf(this.get(id)!)
      if (t) set.add(t.id)
    }
    let dx: number
    let dy: number
    if (op.at !== undefined) {
      if (op.dx !== undefined || op.dy !== undefined) fail('give either dx / dy or at, not both')
      const box = unionBox([...main].map((id) => bbox(this.get(id)!)))!
      const w = box.maxX - box.minX
      const h = box.maxY - box.minY
      if (!placementRefs(op.at).length) fail('at needs right_of, left_of, below or above')
      for (const r of placementRefs(op.at)) if (set.has(this.temp.get(r.ref) ?? r.ref)) fail(`cannot place relative to "${r.ref}", it is being moved`)
      const rel = placeRelative(op.at, w, h, (ref) => bbox(this.get(this.shapeRef(ref, 'placement reference'))!))!
      const p = nudgeFree(rel.x, rel.y, w, h, rel.dir, this.obstacles(null, set))
      dx = p.x - box.minX
      dy = p.y - box.minY
    } else {
      dx = numOrFail(op.dx, 'dx') ?? 0
      dy = numOrFail(op.dy, 'dy') ?? 0
      if (op.dx === undefined && op.dy === undefined) fail('move needs dx / dy or at')
    }
    if (!dx && !dy) return
    for (const id of set) this.translate(id, dx, dy)
    // Connectors: carried along when both bound ends move with them, otherwise their bound ends re-aim.
    for (const a of this.connectorsOf(set)) {
      if (set.has(a.id)) continue
      const s = a.startBinding?.elementId
      const e = a.endBinding?.elementId
      if ((!s || set.has(s)) && (!e || set.has(e))) {
        this.translate(a.id, dx, dy)
        const t = this.boundTextOf(a)
        if (t) this.translate(t.id, dx, dy)
      } else this.reroute(a.id)
    }
    for (const id of set) if (LINEAR.has(this.get(id)!.type)) this.reroute(id)
  }

  // ── graph / mermaid ───────────────────────────────────────────────────────
  checkGraph(g: unknown): ParsedGraph {
    if (!g || typeof g !== 'object') fail('graph must be an object with nodes and edges')
    const graph = g as { direction?: unknown; nodes?: unknown; edges?: unknown }
    if (!Array.isArray(graph.nodes) || !graph.nodes.length) fail('graph.nodes must be a non-empty array')
    if (graph.direction !== undefined && graph.direction !== 'LR' && graph.direction !== 'TB') fail('graph.direction must be "LR" or "TB"')
    const seen = new Set<string>()
    const nodes = (graph.nodes as unknown[]).map((n, i) => {
      const node = n as { id?: unknown; label?: unknown; shape?: unknown; style?: unknown }
      if (!node || typeof node.id !== 'string' || !node.id) fail(`node ${i + 1}: id must be a non-empty string`)
      if (seen.has(node.id as string)) fail(`node id "${node.id}" is used twice`)
      seen.add(node.id as string)
      if (typeof node.label !== 'string') fail(`node "${node.id}": label must be a string`)
      if (node.shape !== undefined && !['rectangle', 'ellipse', 'diamond'].includes(node.shape as string)) fail(`node "${node.id}": shape must be rectangle, ellipse or diamond`)
      return { id: node.id as string, label: node.label as string, shape: (node.shape as 'rectangle') ?? 'rectangle', style: checkStyle(node.style) }
    })
    if (graph.edges !== undefined && !Array.isArray(graph.edges)) fail('graph.edges must be an array')
    const edges = ((graph.edges as unknown[]) ?? []).map((e, i) => {
      const edge = e as { from?: unknown; to?: unknown; label?: unknown }
      if (!edge || !seen.has(edge.from as string) || !seen.has(edge.to as string)) fail(`edge ${i + 1}: from / to must be node ids of this graph`)
      if (edge.from === edge.to) fail(`edge ${i + 1}: a node cannot connect to itself`)
      if (edge.label !== undefined && typeof edge.label !== 'string') fail(`edge ${i + 1}: label must be a string`)
      return { from: edge.from as string, to: edge.to as string, label: edge.label as string | undefined, kind: 'arrow' as const }
    })
    return { direction: graph.direction === 'TB' ? 'TB' : 'LR', nodes, edges }
  }

  graph(g: ParsedGraph, at: BoardAt | undefined): void {
    if (at !== undefined && (typeof at !== 'object' || at === null)) fail('at must be an object')
    const frameId = at?.frame !== undefined ? this.frameRef(at.frame) : null
    const made = new Map<string, El[]>()
    for (const n of g.nodes) {
      if (this.temp.has(n.id)) fail(`node id "${n.id}" is used twice`)
      const id = this.newId()
      let skel: ShapeSkeleton
      if (n.terminal) {
        const size = n.terminal === 'start' ? 28 : 32
        skel = {
          id, type: 'ellipse', x: 0, y: 0, width: size, height: size,
          props: { strokeColor: '#1e1e1e', backgroundColor: n.terminal === 'start' ? '#1e1e1e' : '#868e96', fillStyle: 'solid', strokeWidth: n.terminal === 'start' ? 2 : 4, roughness: 1 },
        }
      } else {
        const size = this.sizeFor(n.shape, n.label.trim() ? n.label : undefined, n.style?.fontSize ?? FONT_SIZE)
        skel = {
          id, type: n.shape, x: 0, y: 0, width: size.w, height: size.h,
          label: n.label.trim() ? { id: this.newId(), text: n.label, fontSize: n.style?.fontSize ?? FONT_SIZE, fontFamily: this.fontFamily, textAlign: 'center', strokeColor: n.style?.strokeColor ?? '#1e1e1e' } : undefined,
          props: { ...NODE_STYLE[n.shape], fillStyle: 'solid', strokeWidth: 2, roughness: 1, roundness: n.shape === 'rectangle' ? { type: 3 } : n.shape === 'diamond' ? { type: 2 } : null, ...styleProps(n.style) },
        }
      }
      const created = this.engine.create(skel)
      made.set(n.id, created)
      this.temp.set(n.id, id)
      this.idMap[n.id] = id
    }
    const labelSize = (l?: string) => (l?.trim() ? this.engine.measure({ text: l, fontSize: EDGE_FONT_SIZE, fontFamily: this.fontFamily }) : { width: 0, height: 0 })
    const widest = Math.max(0, ...g.edges.map((e) => labelSize(e.label).width))
    const tallest = Math.max(0, ...g.edges.map((e) => labelSize(e.label).height))
    const res = layeredLayout(
      g.nodes.map((n) => ({ key: n.id, w: made.get(n.id)![0].width, h: made.get(n.id)![0].height })),
      g.edges,
      g.direction === 'TB' ? { direction: 'TB', rankGap: Math.max(90, tallest + 70) } : { direction: 'LR', rankGap: Math.min(320, Math.max(110, widest + 70)) },
    )
    const origin = this.blockOrigin(res.width, res.height, at, frameId)
    for (const n of g.nodes) {
      const created = made.get(n.id)!
      const p = res.pos.get(n.id)!
      const main = created[0]
      const dx = origin.x + p.x - main.x
      const dy = origin.y + p.y - main.y
      for (const el of created) {
        el.x += dx
        el.y += dy
      }
      this.insert(created, frameId)
    }
    for (const e of g.edges) this.connector({ from: e.from, to: e.to, label: e.label, kind: e.kind, both: e.both, style: e.style }, frameId)
  }

  /** Top-left for a laid-out block: at.x / at.y, relative to an element, inside a frame, or right of the content. */
  blockOrigin(w: number, h: number, at: BoardAt | undefined, frameId: string | null): { x: number; y: number } {
    const x = numOrFail(at?.x, 'at.x')
    const y = numOrFail(at?.y, 'at.y')
    if (x !== undefined && y !== undefined) return { x, y }
    let p: { x: number; y: number }
    const refs = placementRefs(at)
    if (refs.length) {
      if (at!.gap !== undefined && !isNum(at!.gap)) fail('at.gap must be a number')
      const rel = placeRelative(at!, w, h, (ref) => bbox(this.get(this.shapeRef(ref, 'placement reference'))!))!
      p = nudgeFree(rel.x, rel.y, w, h, rel.dir, this.obstacles(frameId, new Set()))
    } else if (frameId) {
      const f = this.get(frameId)!
      const kids = unionBox(this.liveAll().filter((e) => e.frameId === frameId && !e.containerId).map(bbox))
      p = kids ? { x: f.x + FRAME_PAD, y: kids.maxY + 60 } : { x: f.x + FRAME_PAD, y: f.y + FRAME_PAD }
    } else {
      const box = this.contentBox()
      p = box ? { x: Math.round(box.maxX + BLOCK_GAP), y: Math.round(box.minY) } : { x: 0, y: 0 }
    }
    return { x: x ?? p.x, y: y ?? p.y }
  }

  // ── finish ────────────────────────────────────────────────────────────────
  growFrames(): void {
    for (const fid of this.frameGrow) {
      const f = this.live(fid)
      if (!f) continue
      const kids = unionBox(this.liveAll().filter((e) => e.frameId === fid && !e.containerId).map(bbox))
      if (!kids) continue
      const cur = bbox(f)
      if (boxContains(cur, { minX: kids.minX - 10, minY: kids.minY - 10, maxX: kids.maxX + 10, maxY: kids.maxY + 10 })) continue
      const nb = unionBox([cur, { minX: kids.minX - FRAME_PAD, minY: kids.minY - FRAME_PAD, maxX: kids.maxX + FRAME_PAD, maxY: kids.maxY + FRAME_PAD }])!
      Object.assign(this.mut(fid), { x: nb.minX, y: nb.minY, width: nb.maxX - nb.minX, height: nb.maxY - nb.minY })
    }
  }

  finish(scene: SceneLike): AgentEditResult {
    this.growFrames()
    // Added and deleted in the same batch: it never existed.
    for (const id of [...this.added]) {
      if (!this.els.get(id)!.isDeleted) continue
      this.added.delete(id)
      this.els.delete(id)
      this.order.splice(this.order.indexOf(id), 1)
      for (const [k, v] of Object.entries(this.idMap)) if (v === id) delete this.idMap[k]
    }
    const indices = this.engine.syncIndices(this.order.map((id) => this.els.get(id)!))
    for (const [id, index] of indices) this.mut(id).index = index
    const now = this.engine.now()
    for (const id of this.touched) {
      const el = this.els.get(id)!
      el.version = (Number(this.input.get(id)!.version) || 0) + 1
      el.versionNonce = this.engine.randomNonce()
      el.updated = now
    }
    for (const id of this.added) {
      const el = this.els.get(id)!
      el.version = Math.max(1, Number(el.version) || 1)
      el.versionNonce = this.engine.randomNonce()
      el.updated = now
    }
    const elements = this.order.map((id) => this.els.get(id)!)
    const next: SceneLike = { ...scene, elements }

    const isLabel = (el: El) => el.type === 'text' && !!el.containerId
    const added = [...this.added].filter((id) => !isLabel(this.els.get(id)!))
    const deleted: string[] = []
    const updated = new Set<string>()
    for (const id of this.touched) {
      const el = this.els.get(id)!
      if (el.isDeleted && !this.input.get(id)!.isDeleted) {
        if (!isLabel(el) || !this.els.get(el.containerId!)?.isDeleted) {
          if (isLabel(el)) updated.add(el.containerId!)
          else deleted.push(id)
        }
      } else updated.add(isLabel(el) && this.live(el.containerId) ? el.containerId! : id)
    }
    for (const id of this.added) {
      // A new label on an existing container counts as an update of that container.
      const el = this.els.get(id)!
      if (isLabel(el) && !this.added.has(el.containerId!)) updated.add(el.containerId!)
    }
    for (const id of [...updated]) if (this.added.has(id) || deleted.includes(id)) updated.delete(id)
    const changedIds = [...this.added, ...this.touched].filter((id) => !this.els.get(id)!.isDeleted)
    return {
      scene: next,
      idMap: this.idMap,
      changed: { added, updated: [...updated], deleted },
      issues: checkScene(next, changedIds),
      errors: [],
    }
  }
}
