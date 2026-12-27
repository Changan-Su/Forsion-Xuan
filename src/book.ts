/** 笔记本里的一页:画布一次只装一页,左右翻。这里只有算法,不碰引擎和 DOM。 */
import { clampViewport, pageSide, pageZooms, paperSize, PAGE_GAP, type BoardSettings, type Pads } from './geometry'
import type { BookView } from './canvasTypes'

export interface Camera { scrollX: number; scrollY: number; zoom: number }
interface Size { width: number; height: number }

// ── 上下滚动:所有页竖着连成一条 ──
/** 一页在页带里的位置,场景单位。当前页的左上角是原点:它前面那些页的大小晚到或变了,屏幕上的当前页不动。 */
export interface StripPage { index: number; x: number; y: number; w: number; h: number }

/** 各页共用一条竖直的中线。`sizeOf` 答不上来的页(还没读进来)按当前页的大小。 */
export function stripPages(count: number, current: number, own: BoardSettings, settingsOf: (i: number) => BoardSettings | null): StripPage[] {
  const like = paperSize(own)
  if (!like) return []
  const size = (i: number): { w: number; h: number } => (i === current ? like : paperSize(settingsOf(i) ?? own) ?? like)
  const out: StripPage[] = [{ index: current, x: 0, y: 0, ...like }]
  for (let i = current - 1, foot = -PAGE_GAP; i >= 0; i--) {
    const s = size(i)
    out.unshift({ index: i, x: (like.w - s.w) / 2, y: foot - s.h, ...s })
    foot -= s.h + PAGE_GAP
  }
  for (let i = current + 1, top = like.h + PAGE_GAP; i < count; i++) {
    const s = size(i)
    out.push({ index: i, x: (like.w - s.w) / 2, y: top, ...s })
    top += s.h + PAGE_GAP
  }
  return out
}

/** 屏幕上看得见的页,连同露出来多高(CSS px)。被工具条盖住的那几截不算。 */
export function stripShown(pages: readonly StripPage[], view: Size, pads: Pads, c: Camera): { page: StripPage; shown: number }[] {
  const [top, foot] = [pads.top, view.height - pads.bottom]
  return pages
    .map((page) => {
      const y = (page.y + c.scrollY) * c.zoom
      return { page, shown: Math.min(y + page.h * c.zoom, foot) - Math.max(y, top) }
    })
    .filter((p) => p.shown > 0)
}

/** 占屏最多的那一页。一样多时留在当前页,当前页不在里面就取靠上的。 */
export function stripMain(pages: readonly StripPage[], view: Size, pads: Pads, c: Camera, current: number): number {
  let best: { index: number; shown: number } | null = null
  for (const { page, shown } of stripShown(pages, view, pads, c)) {
    if (!best || shown > best.shown + 0.5 || (shown > best.shown - 0.5 && page.index === current)) best = { index: page.index, shown }
  }
  return best?.index ?? current
}

/** 一页停在屏上时的 scrollY:装得下就上下居中,装不下就页头贴着上边。和左右翻时停的地方一样(见 clampViewport)。 */
export function stripHead(page: StripPage, view: Size, pads: Pads, zoom: number): number {
  const room = (view.height - pads.top - pads.bottom) / zoom
  return pads.top / zoom + Math.max(0, room - page.h) / 2 - page.y
}

/** 把画面钳回页带里:往上最多到第一页停着的样子,往下最多到最后一页的页尾(装得下就是它停着的样子)。
 *  左右按 `across` 那一页钳;不给就按看得见的页里最宽的:滚动途中主页换来换去,画面不该跟着左右跳。 */
export function clampStrip(pages: readonly StripPage[], view: Size, pads: Pads, c: Camera, minZoom = 0, across?: number): Camera {
  const [first, last] = [pages[0], pages.at(-1)]
  if (!first || !last || !view.width || !view.height || !(c.zoom > 0)) return c
  const zoom = Math.max(c.zoom, minZoom)
  const [l, r, b] = [pads.left / zoom, pads.right / zoom, pads.bottom / zoom]
  const [sw, sh] = [view.width / zoom, view.height / zoom]
  const y0 = c.scrollY + (sh - view.height / c.zoom) / 2
  const x0 = c.scrollX + (sw - view.width / c.zoom) / 2
  const foot = Math.min(sh - last.y - last.h - b, stripHead(last, view, pads, zoom))
  const scrollY = Math.min(Math.max(y0, foot), stripHead(first, view, pads, zoom))
  const wide = pages.find((p) => p.index === across)
    ?? stripShown(pages, view, pads, { zoom, scrollX: x0, scrollY }).reduce<StripPage | null>((a, { page }) => (a && a.w >= page.w ? a : page), null)
    ?? first
  const scrollX = sw >= wide.w + l + r ? l + (sw - l - r - wide.w) / 2 - wide.x
    : sw >= wide.w ? (sw - wide.w) / 2 - wide.x
      : Math.min(Math.max(x0, sw - wide.x - wide.w - r), l - wide.x)
  return { scrollX, scrollY, zoom }
}

/** 同一个画面,换成那一页自己的坐标。 */
export const stripView = (page: Pick<StripPage, 'x' | 'y'>, c: Camera): BookView => ({ x: c.scrollX + page.x, y: c.scrollY + page.y, z: c.zoom, fit: 1 })

/** 笔记本里一个文件就是一页:文件里存的排布和页数不看(同一个文件当普通白板打开时才有用)。 */
export const bookView = (s: BoardSettings): BoardSettings => ({ ...s, flow: 'v', pageFirst: 0, pageLast: 0 })

/** 翻到一页时停在哪:左右居中(放大到装不下时贴着来的那一边),上下在页头;`tail` = 停在页尾(滚轮往回翻)。 */
export function landing(s: BoardSettings, view: Size, pads: Pads, zoom: number, from: 'left' | 'right' = 'left', tail = false): Camera {
  const p = paperSize(s)
  const z = p ? Math.max(zoom, pageZooms(s, view, pads)?.page ?? 0) : zoom
  const far = 1e7
  const c = clampViewport(s, { ...view, zoom: z, scrollX: from === 'left' ? far : -far, scrollY: tail ? -far : far }, null, { pads })
  return c ?? { scrollX: 0, scrollY: 0, zoom: z }
}

/** 这个缩放下页宽(连两边留白)装得下。装得下才能在页内任何地方横着翻,装不下先横着看。 */
export function fitsWidth(s: BoardSettings, width: number, zoom: number): boolean {
  const p = paperSize(s)
  return !!p && p.w * zoom <= width - 2 * pageSide(width) + 1
}

/** 横划到头还要再推这么多,才开始露出下一页(只在放大了、页宽装不下时)。 */
const SLACK = 46
/** 拖过屏宽的这个比例,松手就翻 / 就加。 */
const FAR = 0.24
/** 甩出去的速度(每毫秒像素),没拖够远也翻。 */
const FLING = 0.45

export interface Swipe {
  /** 按下那一刻(已经在界内)的画面。 */
  base: Camera
  /** 按下时画面停在左边 / 右边的页边:从页内一路划过来的不翻页。 */
  atLeft: boolean
  atRight: boolean
  axis: 'x' | 'y' | 'free' | null
}

export function startSwipe(s: BoardSettings, view: Size, pads: Pads, minZoom: number, at: Camera): Swipe {
  const settle = (c: Camera): Camera => clampViewport(s, { ...view, ...c }, null, { pads, minZoom }) ?? c
  const base = settle(at)
  const near = (c: Camera): boolean => Math.abs(settle(c).scrollX - base.scrollX) * base.zoom < 4
  return { base, atLeft: near({ ...base, scrollX: 1e7 }), atRight: near({ ...base, scrollX: -1e7 }), axis: null }
}

/** 手指离起点 (dx, dy) 时画面该在哪,以及露出邻页多少(px,正 = 露出上一页)。
 *  页宽装得下时锁住一个方向:竖着看不左右晃,横着翻不上下漂。
 *  没有邻页可去的那一侧有阻力;`pullable` = 末页还能往外拉出一张新的,阻力小一点。 */
export function swipeTo(
  s: BoardSettings, view: Size, pads: Pads, w: Swipe, dx: number, dy: number, has: { prev: boolean; next: boolean; pullable: boolean },
): { swipe: Swipe; camera: Camera; off: number } {
  const { base } = w
  const z = base.zoom
  if (!w.axis) {
    if (Math.hypot(dx, dy) < 7) return { swipe: w, camera: base, off: 0 }
    w = { ...w, axis: !fitsWidth(s, view.width, z) ? 'free' : Math.abs(dx) > Math.abs(dy) ? 'x' : 'y' }
  }
  const want: Camera = { zoom: z, scrollX: base.scrollX + (w.axis === 'y' ? 0 : dx / z), scrollY: base.scrollY + (w.axis === 'x' ? 0 : dy / z) }
  const inside = clampViewport(s, { ...view, ...want }, null, { pads }) ?? want
  const over = (want.scrollX - inside.scrollX) * z
  let off = w.axis !== 'free' ? over : Math.abs(over) > SLACK ? over - Math.sign(over) * SLACK : 0
  if (off > 0) off = w.atLeft ? off * (has.prev ? 1 : 0.3) : 0
  if (off < 0) off = w.atRight ? off * (has.next ? 1 : has.pullable ? 0.75 : 0.3) : 0
  return { swipe: w, off, camera: { zoom: z, scrollX: inside.scrollX + off / z, scrollY: inside.scrollY + ((want.scrollY - inside.scrollY) * 0.35) } }
}

/** 松手去哪:-1 上一页、1 下一页、'add' 加一页、0 弹回。甩一下只翻页,不加页。 */
export function swipeEnd(off: number, vx: number, width: number, has: { prev: boolean; next: boolean; pullable: boolean }): -1 | 0 | 1 | 'add' {
  const far = Math.abs(off) > width * FAR
  if (off > 0 && has.prev && (far || vx > FLING)) return -1
  if (off < 0 && has.next && (far || vx < -FLING)) return 1
  if (off < 0 && !has.next && has.pullable && far) return 'add'
  return 0
}
/** 拉到多远算够(px,按显示出来的位移)。 */
export const pullEnough = (off: number, width: number): boolean => -off > width * FAR

/** 滚轮翻页。先在页内走,到页边停住;再滚一截才翻。
 *  一口气从页内滚到边上的,要多滚 360 px;停过 160 毫秒再滚只要 100 px。这样触控板的惯性一次最多带过一页。
 *  翻过以后,同一口气剩下的惯性不算(最多 900 毫秒)。
 *  返回 null = 交给画布照常滚;0 = 吃掉这一下;±1 = 翻。 */
export function createWheelTurner(): (e: { dx: number; dy: number; now: number; atTop: boolean; atBottom: boolean; fits: boolean }) => null | -1 | 0 | 1 {
  let last = -1e9
  let sum = 0
  let fresh = true
  let hold = 0
  let side = 0
  return ({ dx, dy, now, atTop, atBottom, fits }) => {
    const gap = now - last
    last = now
    if (hold) {
      if (gap < 160 && now - hold < 900) return 0
      hold = 0
      sum = 0
      side = 0
      fresh = true
    }
    // 触控板横划
    if (Math.abs(dx) > Math.abs(dy)) {
      if (!fits) return null
      if (gap >= 160) side = 0
      side += dx
      if (Math.abs(side) < 60) return 0
      hold = now
      return side > 0 ? 1 : -1
    }
    const d = Math.sign(dy)
    if (!d) return null
    if (!(d > 0 ? atBottom : atTop)) {
      sum = 0
      fresh = false
      return null
    }
    if (gap >= 160) {
      fresh = true
      sum = 0
    }
    if (Math.sign(sum) !== d) sum = 0
    sum += dy
    if (Math.abs(sum) < (fresh ? 100 : 360)) return 0
    hold = now
    return d > 0 ? 1 : -1
  }
}
