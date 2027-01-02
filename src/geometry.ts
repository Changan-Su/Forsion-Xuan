export type PaperId = 'A4' | 'A5' | 'B4' | 'B5'

/** ISO 216 尺寸(mm)。B 系列取 ISO(176×250)而非 JIS(182×257):国标 GB/T 148 等同采用 ISO 216。 */
const PAPER_MM: Record<PaperId, readonly [number, number]> = {
  A4: [210, 297],
  A5: [148, 210],
  B4: [250, 353],
  B5: [176, 250],
}
export const PAPER_IDS = Object.keys(PAPER_MM) as PaperId[]

/** 自定义纸的宽高,场景像素:`820x1140`。笔记本的「跟屏幕」用它;不认识它的版本当无限画布打开。 */
export type CustomPaper = `${number}x${number}`
export type Paper = PaperId | CustomPaper
/** 边长放得下一屏,又不至于大到一页写不完。 */
const CUSTOM_MIN = 200
const CUSTOM_MAX = 4000
const customSize = (paper: string): readonly [number, number] | null => {
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(paper)
  const [w, h] = m ? [Number(m[1]), Number(m[2])] : [0, 0]
  return Math.min(w, h) >= CUSTOM_MIN && Math.max(w, h) <= CUSTOM_MAX ? [w, h] : null
}
export const isPaper = (v: unknown): v is Paper => typeof v === 'string' && (Object.hasOwn(PAPER_MM, v) || !!customSize(v))

/** 纸上印什么。没有 = 按 gridH / gridV 画线(横线、方格、空白)。 */
export type PaperPattern = 'dots' | 'cornell'

/** 多页的排布方向:'v' = 上下(缺省),'h' = 左右。 */
export type PaperFlow = 'v' | 'h'

/** 网格方向:方格(缺省)/ 只画横线 / 只画竖线。 */
export type GridDir = 'both' | 'h' | 'v'

export interface BoardSettings {
  tools?: Record<string, unknown>
  /** 横线间距(场景 px);**0 = 不画横线** —— 开关与间距合一,UI 侧自己记住关掉前的值。 */
  gridH: number
  /** 竖线间距;0 = 不画竖线。 */
  gridV: number
  /** null = 无限画布(既有白板的缺省,不写任何键)。 */
  paper: Paper | null
  /** 'dots' = 横竖线的交点画点;'cornell' = 横线加线索栏和总结栏。同时要有 gridH(点阵还要 gridV),
   *  不认识这个键的版本据此画成方格或横线。 */
  pattern?: PaperPattern | null
  landscape: boolean
  flow: PaperFlow
  /** 网格线不透明度,10–100(百分比)。缺省 100 = 线色本身的浓度。 */
  gridOpacity: number
  /** 引擎网格的方向(无限画布用;纸张覆盖层的方向由 gridH / gridV 谁为 0 表达)。缺省方格,不写键。 */
  gridDir: GridDir
  /** 第 0 页**之前**手动加了几页(≤0,记的是最小页号)。缺省 0 = 前面没有额外的页。 */
  pageFirst: number
  /** 第 0 页**之后**手动加了几页(≥0,记的是最大页号)。 */
  pageLast: number
}

export const DEFAULT_BOARD: BoardSettings = {
  gridH: 0,
  gridV: 0,
  paper: null,
  landscape: false,
  flow: 'v',
  gridOpacity: 100,
  gridDir: 'both',
  pageFirst: 0,
  pageLast: 0,
}
/** 页与页之间的空隙(场景 px)。 */
export const PAGE_GAP = 48
/** 打开网格时的缺省间距(≈5mm,方格纸手感)。 */
export const DEFAULT_STEP = 20
export const MIN_STEP = 4
export const MAX_STEP = 400

/** 纸张的场景像素尺寸(96dpi:mm / 25.4 * 96);无限画布 → null。 */
export function paperSize(s: BoardSettings): { w: number; h: number } | null {
  if (!s.paper) return null
  const mm = Object.hasOwn(PAPER_MM, s.paper) ? PAPER_MM[s.paper as PaperId] : null
  const px = mm ? [Math.round((mm[0] / 25.4) * 96), Math.round((mm[1] / 25.4) * 96)] : customSize(s.paper)
  if (!px) return null
  const [w, h] = px
  return s.landscape ? { w: h, h: w } : { w, h }
}

// ── 多页 ────────────────────────────────────────────────────────────────────
export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** 元素包围盒;没有元素 → null。旋转不计(多算一页无害,少算才有害)。 */
export function elementBounds(els: readonly { x: number; y: number; width?: number; height?: number; isDeleted?: boolean }[]): Bounds | null {
  let b: Bounds | null = null
  for (const e of els) {
    if (e.isDeleted) continue
    const x2 = e.x + (e.width ?? 0)
    const y2 = e.y + (e.height ?? 0)
    if (!b) b = { minX: e.x, minY: e.y, maxX: e.x, maxY: e.y }
    b.minX = Math.min(b.minX, e.x, x2)
    b.minY = Math.min(b.minY, e.y, y2)
    b.maxX = Math.max(b.maxX, e.x, x2)
    b.maxY = Math.max(b.maxY, e.y, y2)
  }
  return b
}

/** 排布轴上的页间距(纸长 + 空隙)。 */
function stride(s: BoardSettings, p: { w: number; h: number }): number {
  return s.flow === 'h' ? p.w + PAGE_GAP : p.h + PAGE_GAP
}

/** 第 index 页的场景矩形。**index 可为负** —— 页往两头长,第 0 页锚在场景原点。 */
export function pageRect(s: BoardSettings, index: number): { x: number; y: number; w: number; h: number } | null {
  const p = paperSize(s)
  if (!p) return null
  const off = index * stride(s, p)
  return s.flow === 'h' ? { x: off, y: 0, w: p.w, h: p.h } : { x: 0, y: off, w: p.w, h: p.h }
}

/** 场景坐标落在第几页(按排布轴取整;缝隙里的点算给前一页)。 */
export function pageIndexAt(s: BoardSettings, x: number, y: number): number {
  const p = paperSize(s)
  if (!p) return 0
  return Math.floor((s.flow === 'h' ? x : y) / stride(s, p))
}

/** 要渲染 / 要纳入边界的页区间:**页数由用户手动加**(面板上的前/后加一页),不自动长。
 *  但**内容永远兜底** —— 已经画在某页上的东西不能因为页数被调小就掉到页外够不着(也就丢不了)。
 *  没有显式页数键的老白板 = 恰好裹住现有内容,一页不多不少。永远含第 0 页(场景原点那张)。 */
export function pageRange(s: BoardSettings, bounds: Bounds | null): { min: number; max: number } {
  if (!paperSize(s)) return { min: 0, max: 0 }
  const a = bounds ? pageIndexAt(s, bounds.minX, bounds.minY) : 0
  const b = bounds ? pageIndexAt(s, bounds.maxX, bounds.maxY) : 0
  return { min: Math.min(s.pageFirst, a, b, 0), max: Math.max(s.pageLast, a, b, 0) }
}

/** 整条页带的外接矩形(含首尾那两张空白页)。 */
export function stripRect(s: BoardSettings, bounds: Bounds | null): { x: number; y: number; w: number; h: number } | null {
  const r = pageRange(s, bounds)
  const first = pageRect(s, r.min)
  const last = pageRect(s, r.max)
  if (!first || !last) return null
  return { x: first.x, y: first.y, w: last.x + last.w - first.x, h: last.y + last.h - first.y }
}

/** 换排布方向时,把一个点跟着它所在的那一页一起搬:**页内偏移不变**,只换页原点。 */
export function reflowPoint(s: BoardSettings, from: PaperFlow, to: PaperFlow, x: number, y: number): { x: number; y: number } {
  if (from === to || !paperSize(s)) return { x, y }
  const src = pageRect({ ...s, flow: from }, pageIndexAt({ ...s, flow: from }, x, y))
  const dst = pageRect({ ...s, flow: to }, pageIndexAt({ ...s, flow: from }, x, y))
  if (!src || !dst) return { x, y }
  return { x: dst.x + (x - src.x), y: dst.y + (y - src.y) }
}

/** reflowPages 用到的元素字段。 */
export interface PageElement {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  angle?: number
  isDeleted?: boolean
  groupIds?: readonly string[]
  containerId?: string | null
  frameId?: string | null
  points?: readonly (readonly number[])[]
  strokeWidth?: number
  fontSize?: number
  fixedSegments?: readonly { start: readonly number[]; end: readonly number[] }[] | null
}

/** 一个元素按页搬动后要改的字段。 */
export type PageMove = Partial<Pick<PageElement, 'x' | 'y' | 'width' | 'height' | 'points' | 'strokeWidth' | 'fontSize' | 'fixedSegments'>>

/** 元素真正占的框:线和手写的点可以在 x / y 的左上方;转过的按转完以后的四角算(引擎绕框的中心转)。 */
function inkBox(e: PageElement): Bounds {
  const b = flatBox(e)
  if (!e.angle) return b
  const [cos, sin] = [Math.abs(Math.cos(e.angle)), Math.abs(Math.sin(e.angle))]
  const [w, h] = [b.maxX - b.minX, b.maxY - b.minY]
  const [cx, cy] = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]
  const [hw, hh] = [(w * cos + h * sin) / 2, (w * sin + h * cos) / 2]
  return { minX: cx - hw, minY: cy - hh, maxX: cx + hw, maxY: cy + hh }
}

function flatBox(e: PageElement): Bounds {
  const pts = e.points
  if (!pts?.length) return { minX: e.x, minY: e.y, maxX: e.x + e.width, maxY: e.y + e.height }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [px, py] of pts) {
    if (px < minX) minX = px
    if (py < minY) minY = py
    if (px > maxX) maxX = px
    if (py > maxY) maxY = py
  }
  return { minX: e.x + minX, minY: e.y + minY, maxX: e.x + maxX, maxY: e.y + maxY }
}

const joinBox = (a: Bounds | undefined, b: Bounds): Bounds =>
  a ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : b

/** 换尺寸 / 方向 / 排布时,每页的内容跟着自己那一页走。`moves` = 要改的元素(没变的不在里面)。
 *  - 页内偏移不变;新页放不下的那一页,整页按左上角等比缩到放得下(笔画粗细、字号一起缩),其余页不缩。
 *  - `shrunk` = 每页现在是原来的几分之几(没有 = 没缩过)。换到放得下的纸时按它放大回去,来回试纸不会越缩越小;
 *    返回值里是搬完以后的新值。
 *  - 成组的(含组里套组)、框里的、容器和它的文字算一件,归到这一件左上角所在的那页。
 *  - 越过原来页边的部分不算进缩放:一笔画出了纸外,不该让整页跟着缩小。 */
export function reflowPages(
  from: BoardSettings,
  to: BoardSettings,
  els: readonly PageElement[],
  shrunk: ReadonlyMap<number, number> = new Map(),
): { moves: Map<string, PageMove>; shrunk: Map<number, number> } {
  const out = new Map<string, PageMove>()
  const left = new Map<number, number>()
  const src = paperSize(from)
  const dst = paperSize(to)
  if (!src || !dst) return { moves: out, shrunk: left }
  const live = els.filter((e) => !e.isDeleted)
  const byId = new Map(live.map((e) => [e.id, e]))
  // 并查集:同组、同框、容器和文字,牵上一个就是一件
  const parent = new Map<string, string>()
  const root = (k: string): string => {
    let r = k
    for (let up = parent.get(r); up !== undefined && up !== r; up = parent.get(r)) r = up
    parent.set(k, r)
    return r
  }
  for (const e of live) {
    const ties = [...(e.groupIds ?? []).map((g) => `g:${g}`), ...[e.containerId, e.frameId].filter((id) => id && byId.has(id)).map((id) => `e:${id}`)]
    for (const tie of ties) parent.set(root(tie), root(`e:${e.id}`))
  }
  const unitOf = (e: PageElement): string => root(`e:${e.id}`)
  const units = new Map<string, Bounds>()
  for (const e of live) units.set(unitOf(e), joinBox(units.get(unitOf(e)), inkBox(e)))
  const pageOf = new Map<string, number>()
  const used = new Map<number, { w: number; h: number }>()
  for (const [id, b] of units) {
    const page = pageIndexAt(from, b.minX, b.minY)
    const at = pageRect(from, page)!
    const cur = used.get(page) ?? { w: 0, h: 0 }
    pageOf.set(id, page)
    used.set(page, { w: Math.max(cur.w, Math.min(b.maxX - at.x, src.w)), h: Math.max(cur.h, Math.min(b.maxY - at.y, src.h)) })
  }
  const scale = new Map<number, number>()
  for (const [page, { w, h }] of used) {
    const was = shrunk.get(page) ?? 1
    let k = Math.min(1 / was, w > 0 ? dst.w / w : Infinity, h > 0 ? dst.h / h : Infinity)
    if (Math.abs(k - 1) < 1e-9) k = 1
    scale.set(page, k)
    if (was * k < 1 - 1e-9) left.set(page, was * k)
  }
  for (const e of live) {
    const page = pageOf.get(unitOf(e))!
    const a = pageRect(from, page)!
    const b = pageRect(to, page)!
    const k = scale.get(page)!
    const x = b.x + (e.x - a.x) * k
    const y = b.y + (e.y - a.y) * k
    if (k === 1) {
      if (x !== e.x || y !== e.y) out.set(e.id, { x, y })
      continue
    }
    const pt = (p: readonly number[]): number[] => p.map((n) => n * k)
    out.set(e.id, {
      x, y, width: e.width * k, height: e.height * k,
      ...(e.points ? { points: e.points.map(pt) } : {}),
      ...(e.strokeWidth ? { strokeWidth: e.strokeWidth * k } : {}),
      ...(e.fontSize ? { fontSize: e.fontSize * k } : {}),
      ...(e.fixedSegments ? { fixedSegments: e.fixedSegments.map((g) => ({ ...g, start: pt(g.start), end: pt(g.end) })) } : {}),
    })
  }
  return { moves: out, shrunk: left }
}

/** 纸张之外留出的余量(占**单页**边长的比例;整条页带外面留的就是这么一圈)。 */
export const MARGIN = 0.06

export interface Viewport {
  /** excalidraw appState 同名字段:viewportX = (sceneX + scrollX) * zoom。 */
  scrollX: number
  scrollY: number
  zoom: number
  /** 画布的 CSS 像素尺寸。 */
  width: number
  height: number
}

/** 页带四周留的空(画布 CSS px):盖在画布上的工具岛、底栏,加上「新建页面」按钮。 */
export interface Pads {
  top: number
  right: number
  bottom: number
  left: number
}

/** 适应页宽时纸两侧留的空。 */
export const pageSide = (width: number): number => Math.min(24, width * 0.02)

/** 一页刚好看得全的两档缩放,都不超过 100%:`width` = 页宽占满,`page` = 整页都在四周留空以内(缩小的下限)。
 *  无限画布或量不到尺寸 → null。 */
export function pageZooms(s: BoardSettings, view: { width: number; height: number }, pads: Pads): { width: number; page: number } | null {
  const p = paperSize(s)
  const side = pageSide(view.width)
  const w = view.width - 2 * side
  const h = view.height - pads.top - pads.bottom
  if (!p || w <= 0 || h <= 0) return null
  const width = Math.min(1, w / p.w)
  return { width, page: Math.min(width, h / p.h) }
}

/** 纸张硬边界:把视口钳回「整条页带 + 四周留空」之内(0.18.1 没有 scrollConstraints,只能事后纠偏)。
 *  无限画布 / 已在范围内 → null,调用方据此跳过 updateScene,不然就是自激循环。
 *  不给 opts:只钳滚动,留空按 MARGIN。给了 minZoom:比它还小的缩放拉回来,画面中心不动。 */
export function clampViewport(
  s: BoardSettings,
  v: Viewport,
  bounds: Bounds | null = null,
  opts: { pads?: Pads; minZoom?: number } = {},
): { scrollX: number; scrollY: number; zoom: number } | null {
  const paper = paperSize(s)
  const strip = stripRect(s, bounds)
  if (!paper || !strip || !v.width || !v.height || !(v.zoom > 0)) return null
  const zoom = Math.max(v.zoom, opts.minZoom ?? 0)
  const { pads } = opts
  const [l, r] = pads ? [pads.left / zoom, pads.right / zoom] : [paper.w * MARGIN, paper.w * MARGIN]
  const [t, b] = pads ? [pads.top / zoom, pads.bottom / zoom] : [paper.h * MARGIN, paper.h * MARGIN]
  const sw = v.width / zoom // 视口在场景坐标下的宽高
  const sh = v.height / zoom
  const x0 = v.scrollX + (sw - v.width / v.zoom) / 2
  const y0 = v.scrollY + (sh - v.height / v.zoom) / 2
  // 放得下页带和留空 → 居中(文档视图的常态);上下排布时页宽放得下就居中,纸不左右晃。否则钳住,可视区不越出边界
  const scrollX = sw >= strip.w + l + r ? l + (sw - l - r - strip.w) / 2 - strip.x
    : pads && s.flow === 'v' && sw >= strip.w ? (sw - strip.w) / 2 - strip.x
      : clampNum(x0, sw - strip.x - strip.w - r, l - strip.x)
  const scrollY = sh >= strip.h + t + b ? t + (sh - t - b - strip.h) / 2 - strip.y : clampNum(y0, sh - strip.y - strip.h - b, t - strip.y)
  const settled = zoom === v.zoom && Math.abs(scrollX - v.scrollX) < 0.5 && Math.abs(scrollY - v.scrollY) < 0.5
  return settled ? null : { scrollX, scrollY, zoom }
}

/** 按下时已越过页尾的距离(CSS px)。距页尾还差 4 px 以上时，这次手势只能滚动。 */
export function pagePullStart(s: BoardSettings, v: Viewport, bounds: Bounds | null, opts: { pads?: Pads; minZoom?: number }): number | null {
  const end = clampViewport(s, { ...v, ...(s.flow === 'h' ? { scrollX: -1e7 } : { scrollY: -1e7 }) }, bounds, opts)
  if (!end || end.zoom !== v.zoom) return null
  const past = (s.flow === 'h' ? end.scrollX - v.scrollX : end.scrollY - v.scrollY) * v.zoom
  return past > -4 ? Math.max(0, past) : null
}

/** 回弹途中可以继续拉。扣掉按下时的越界量，以免轻触就加页。 */
export function pullPastEnd(s: BoardSettings, v: { scrollX: number; scrollY: number; zoom: number }, next: { scrollX: number; scrollY: number; zoom: number } | null, start = 0): number {
  if (!next || next.zoom !== v.zoom) return 0
  return Math.max(0, (s.flow === 'h' ? next.scrollX - v.scrollX : next.scrollY - v.scrollY) * v.zoom - start)
}

const clampNum = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

// ── 网格:两条路 ─────────────────────────────────────────────────────────────
// 无限画布 → **引擎网格**(appState.gridModeEnabled / gridSize / gridStep,写进场景 JSON,Obsidian 那边同样认;
//   有粗线、画的时候吸附)。方向 / 淡浓引擎不落盘 → 存 frontmatter 的 gridDir / gridOpacity,挂载时下发。
// 纸张模式 → **覆盖层**(gridH / gridV,画在每页里、对齐纸边;引擎网格从场景原点铺满全屏,对不齐每页的上边)。
//   纸张模式下引擎网格必须一直是关的 —— 两层同时开就是叠成两层的那个 bug。
// 老白板:无限画布上存着 gridH / gridV 的,在用户第一次碰网格时才转成引擎网格(打开文件时不写盘)。

/** 引擎把 gridSize / gridStep 归一到 1–100;再密就是一片糊(覆盖层同一下限)。 */
export const GRID_MIN = MIN_STEP
export const GRID_MAX = 100
/** 每几格一条粗线(引擎缺省)。 */
export const DEFAULT_MAJOR = 5

export const clampGrid = (n: number): number => Math.min(GRID_MAX, Math.max(GRID_MIN, Math.round(n) || DEFAULT_STEP))

/** 网格面板看到的统一模型(两条路都折算成这一份)。 */
export interface GridModel {
  on: boolean
  size: number
  dir: GridDir
}

/** 覆盖层(gridH / gridV)→ 模型。横竖都开但间距不同时,间距取横线的。 */
export function overlayModel(s: Pick<BoardSettings, 'gridH' | 'gridV'>): GridModel {
  const { gridH: h, gridV: v } = s
  if (h <= 0 && v <= 0) return { on: false, size: DEFAULT_STEP, dir: 'both' }
  return { on: true, size: h > 0 ? h : v, dir: h > 0 && v > 0 ? 'both' : h > 0 ? 'h' : 'v' }
}

/** 模型 → 覆盖层的两个键。关 = 两个都写 0(开关与间距合一,见 BoardSettings)。 */
export function overlayFields(m: GridModel): { gridH: number; gridV: number } {
  if (!m.on) return { gridH: 0, gridV: 0 }
  return { gridH: m.dir === 'v' ? 0 : m.size, gridV: m.dir === 'h' ? 0 : m.size }
}

/** 无限画布上的老网格能不能转成引擎网格:没有 → undefined;横竖都开且间距不同 → null(引擎只有正方格,
 *  留在覆盖层,等用户自己改);其余 → 引擎网格的参数。 */
export function legacyToEngine(s: Pick<BoardSettings, 'gridH' | 'gridV'>): { size: number; dir: GridDir } | null | undefined {
  const { gridH: h, gridV: v } = s
  if (h <= 0 && v <= 0) return undefined
  if (h > 0 && v > 0 && h !== v) return null
  const m = overlayModel(s)
  return { size: clampGrid(m.size), dir: m.dir }
}

/** gridDir → 引擎的 gridDirection(horizontal = 画横线)。 */
export const engineDirection = (dir: GridDir): { horizontal: boolean; vertical: boolean } => ({ horizontal: dir !== 'v', vertical: dir !== 'h' })

/** 淡浓 → 引擎的 gridColor。100% = 引擎原样的两档灰;深色下引擎自己会反相,这里只给浅色值。 */
export function engineGridColor(opacity: number): { Bold: string; Regular: string } {
  const a = Math.round(Math.min(100, Math.max(10, opacity))) / 100
  return { Bold: `rgba(204, 204, 204, ${a})`, Regular: `rgba(229, 229, 229, ${a})` }
}

// ── 纸样 ──────────────────────────────────────────────────────────────────
/** 新建和换纸时给的五种。间距是场景像素;换纸只改这几项,不动纸的大小。 */
export const PAPERS = {
  lined: { gridH: 32, gridV: 0, pattern: null },
  grid: { gridH: 20, gridV: 20, pattern: null },
  dots: { gridH: 24, gridV: 24, pattern: 'dots' },
  cornell: { gridH: 32, gridV: 0, pattern: 'cornell' },
  blank: { gridH: 0, gridV: 0, pattern: null },
} as const satisfies Record<string, Pick<BoardSettings, 'gridH' | 'gridV' | 'pattern'>>
export type PaperKind = keyof typeof PAPERS
export const PAPER_KINDS = Object.keys(PAPERS) as PaperKind[]

/** 这页是哪一种。间距改过的仍按线的走向归类。 */
export function paperKind(s: BoardSettings): PaperKind {
  if (s.pattern === 'cornell') return 'cornell'
  if (s.pattern === 'dots' && s.gridH && s.gridV) return 'dots'
  if (!s.gridH && !s.gridV) return 'blank'
  return s.gridH && s.gridV ? 'grid' : 'lined'
}

/** 康奈尔的三条分隔线,占页宽 / 页高的比例:线索栏的右边、标题的下边、总结栏的上边。 */
export const CORNELL = { cue: 0.265, head: 0.093, foot: 0.812 }
