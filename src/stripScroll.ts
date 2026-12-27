/** 笔记本的上下滚动:所有页竖着连成一条,当前页是真画布,别的页是整页图。这里管画面怎么动、停下来以后把哪一页换成画布;
 *  页的样子和页码岛在 useStrip。不碰 React:一块画布一个实例,跟着画布挂上和卸掉。
 *
 *  不变量:
 *  1. **读者看见的画面 = 引擎的视口 + `shift`**。滚动途中只有 shift 在变(画布、纸、图片页一起挪的 CSS 位移),引擎的视口不动:
 *     引擎每重画一次要 50 毫秒以上,一笔都不能让它在途中画。
 *  2. shift 只由 `commit` 还给引擎,在同一个任务里做完(flushSync:引擎的画布在那里面就画好了),所以没有哪一帧两边对不上。
 *  3. shift 不为零、或者正在滑,引擎收不到任何按下;要交给它的按下,先 commit。
 *  4. 换画布期间旧画布照常能滚能写。新画布等它停住,取它那一刻的画面接上;谁先谁后只看 `busy`,不靠计时。
 *  5. 笔落在图片页上,由盖在那里的收笔画布接(StripInk);当前页的画布永远收不到别的页的笔。 */
import { flushSync } from 'react-dom'
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { CaptureUpdateAction } from './forkRuntime'
import type { BookView } from './canvasTypes'
import type { StripInkHand } from './StripInk'
import type { PageInk } from './inkStore'
import { clampStrip, stripHead, stripMain, stripShown, stripView, type Camera, type StripPage } from './book'
import { PAGE_GAP, type Pads } from './geometry'
import { fingerPans, forwardTouch } from './penInput'

/** 停住多久才算停稳。 */
const REST_MS = 150
/** 手指挪过这么远才算滚,不到的是点。 */
const SLOP = 4
/** 末页拖过尾巴这么多,松手就加一页;拖过去的部分只跟三成,手上感觉得到在往外拉。 */
const PULL_ADD = 90
const PULL_SHOWN = 0.3
const SLIDE_MS = 220
/** 宿主这么久还没把画布换上来,下次停住时再问一遍。 */
const ASK_AGAIN_MS = 8000
/** 离笔这么久才换画布:连着写字时,两笔之间不换。 */
const PEN_QUIET_MS = 300

/** 旧画布交给新画布的东西,以交给宿主的那个 `view` 对象为键。 */
export interface StripCarry {
  /** 旧画布还在动、还在写。新画布等它停。 */
  busy(): boolean
  /** 旧画布此刻的画面,那一页自己的坐标。 */
  view(): BookView
  /** 已经改去别的页:这块画布不用接手了。 */
  dead: boolean
  /** 旧画布是哪一页。 */
  from: number
  /** 写在图片页上、还没人存的笔,全拿走。从此由新画布负责。 */
  take(): PageInk[]
}
export const stripCarry = new WeakMap<BookView, StripCarry>()

export interface StripPort {
  api: ExcalidrawImperativeAPI
  host: HTMLElement
  /** 页带。`extra` = 末尾多一张还没加上的空页。 */
  pages(extra: boolean): readonly StripPage[]
  current(): number
  count(): number
  pads(): Pads
  minZoom(): number
  /** 放大书写的格子里正写着一笔。 */
  locked(): boolean
  isTyping(el: Element): boolean
  /** 现在的工具落笔会写出笔迹。 */
  writes(): boolean
  /** 收笔画布;还没装好、只读时没有。 */
  ink(): StripInkHand | null
  takeInk(): PageInk[]
  /** 这一页换不上来了:等着它的笔交给宿主存。 */
  onStuck(page: number): void
  /** 引擎自己带动画地挪过去(要改缩放时只能这样)。 */
  glideEngine(to: Camera, done: () => void): void
  reducedMotion(): boolean
  /** 屏上的页和占屏最多的页变了。 */
  onShow(s: { main: number; first: number; last: number; extra: boolean }): void
  onPull(hint: 'pull' | 'release' | null): void
  /** 停在了新的地方。 */
  onRest(c: Camera): void
  /** 现在离开这一页的话要带走什么(放大书写的位置):此刻取,换页时用。 */
  leaving(): (view: BookView) => void
  onGo(page: number, view: BookView): boolean | void | Promise<boolean | void>
  onAdd(view: BookView): boolean | void | Promise<boolean | void>
}

interface Finger {
  id: number
  down: PointerEvent
  x: number
  y: number
  t: number
  /** px/ms */
  vx: number
  vy: number
  moved: boolean
  /** 不钳制的话画面该在哪。只有末页往外拉时和看见的不一样。 */
  want: Camera
}

const far = (a: Camera, b: Camera): number => Math.max(Math.abs(a.scrollX - b.scrollX), Math.abs(a.scrollY - b.scrollY)) * a.zoom

export class StripScroller {
  private shift = { x: 0, y: 0 }
  /** 页带自己收着的那根手指(或拿着抓手的鼠标、笔)。 */
  private finger: Finger | null = null
  /** 按在别的页或缝里的笔和鼠标:不给任何画布,抬起时没挪动就是「去那一页」。 */
  private outside: { id: number; x: number; y: number; page: number | null; last: PointerEvent } | null = null
  /** 按在屏幕上的所有手指,交给引擎的也算。 */
  private touches = new Set<number>()
  private pens = new Set<number>()
  private frame = 0
  private timer = 0
  private committing = false
  private replaying = false
  /** 上一次决定换不换页以后,读者又挪过画面。没挪过就不重新决定:当前页占屏少也不会自己换走。 */
  private moved = false
  /** 画布自己摆位置(刚挂上、来接手)不算读者挪的。 */
  private placed = false
  private scrolledLast = false
  private pull = 0
  private extra = false
  private space = false
  /** 正带着画面去哪一页(页码岛、按键、写满一页)。 */
  private heading: { page: number; leave: (view: BookView) => void } | null = null
  private asked: { page: number; carry: StripCarry; since: number; turning: boolean } | null = null
  private engineAt: Camera | null = null
  private restedAt: Camera | null = null
  private inkTimer = 0
  /** 刚在哪一页写过,等停笔。 */
  private wroteOn: number | null = null
  private penUpAt = 0
  private shownKey = ''
  private readonly off: (() => void)[] = []

  constructor(private readonly port: StripPort) {
    const on = <E extends Event>(el: EventTarget, type: string, fn: (e: E) => void, opts: AddEventListenerOptions = { capture: true }): void => {
      el.addEventListener(type, fn as EventListener, opts)
      this.off.push(() => el.removeEventListener(type, fn as EventListener, opts))
    }
    on<PointerEvent>(window, 'pointermove', (e) => this.move(e))
    on<PointerEvent>(window, 'pointerup', (e) => this.up(e))
    on<PointerEvent>(window, 'pointercancel', (e) => this.up(e))
    on<WheelEvent>(port.host, 'wheel', (e) => this.wheel(e), { capture: true, passive: false })
    on<TouchEvent>(port.host, 'touchstart', (e) => { if (this.finger && this.scrolledLast) e.stopPropagation() }) // 引擎按 touchstart 认双击,连着划两下会被当成双击而冒出文字框
    on<KeyboardEvent>(window, 'keydown', (e) => this.key(e))
    on<KeyboardEvent>(window, 'keyup', (e) => { if (e.key === ' ') this.space = false })
    const lost = (): void => {
      this.space = false
      this.touches.clear()
      this.pens.clear()
      this.finger = this.outside = null
      this.setPull(0)
      this.arm()
    }
    on(window, 'blur', lost, {})
    on(document, 'visibilitychange', () => { if (document.hidden) lost() }, {})
  }

  /** `keep` = 画布还留着,只是不再上下滚了。 */
  dispose(keep: boolean): void {
    this.stop()
    clearTimeout(this.inkTimer)
    for (const f of this.off) f()
    if (this.asked) this.asked.carry.dead = true
    if (!keep) return
    const to = this.live()
    if (this.shift.x || this.shift.y) this.port.api.updateScene({ appState: { scrollX: to.scrollX, scrollY: to.scrollY }, captureUpdate: CaptureUpdateAction.NEVER })
    this.shift = { x: 0, y: 0 }
    this.paint()
  }

  // ── 画面 ──
  private engine(): Camera {
    const st = this.port.api.getAppState()
    return { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
  }
  private size(): { width: number; height: number } {
    const { width, height } = this.port.api.getAppState()
    return { width, height }
  }
  /** 读者此刻看见的画面。 */
  live(): Camera {
    const c = this.engine()
    return { scrollX: c.scrollX + this.shift.x / c.zoom, scrollY: c.scrollY + this.shift.y / c.zoom, zoom: c.zoom }
  }
  private pages(): readonly StripPage[] { return this.port.pages(this.extra) }
  clamp(c: Camera, across?: number): Camera { return clampStrip(this.pages(), this.size(), this.port.pads(), c, this.port.minZoom(), across) }
  /** 当前页平时停着的样子:刚打开时摆在这里。 */
  home(zoom: number): Camera {
    const page = this.pages().find((p) => p.index === this.port.current())
    return this.clamp({ zoom, scrollX: 0, scrollY: page ? stripHead(page, this.size(), this.port.pads(), zoom) : 0 }, page?.index)
  }
  private main(c = this.live()): number { return stripMain(this.pages(), this.size(), this.port.pads(), c, this.port.current()) }

  private show(c: Camera): void {
    const from = this.engine()
    // 落在整的设备像素上:途中的字和线不发虚,还给引擎时也不会差半个像素
    const k = window.devicePixelRatio || 1
    this.shift = { x: Math.round((c.scrollX - from.scrollX) * from.zoom * k) / k, y: Math.round((c.scrollY - from.scrollY) * from.zoom * k) / k }
    this.paint()
    this.announce()
  }
  /** 把位移写到跟着页走的每一层上。图片页新画出来以后也要来一次。 */
  paint(): void {
    const { x, y } = this.shift
    const away = !!(x || y)
    const value = away ? `${x}px ${y}px` : ''
    for (const el of this.port.host.querySelectorAll<HTMLElement>('[data-strip-move], canvas.excalidraw__canvas, .excalidraw__embeddable-container')) {
      if (el.parentElement?.closest('.amx-strip-ink')) continue // 收笔画布整块一起挪
      if (el.style.translate !== value) el.style.translate = value
    }
    this.port.host.toggleAttribute('data-strip-scrolling', away)
  }
  /** 位移还给引擎。 */
  private commit(): void {
    if (!this.shift.x && !this.shift.y) return
    const to = this.live()
    this.shift = { x: 0, y: 0 }
    this.committing = true
    try {
      flushSync(() => this.port.api.updateScene({ appState: { scrollX: to.scrollX, scrollY: to.scrollY }, captureUpdate: CaptureUpdateAction.NEVER }))
    } finally { this.committing = false }
    this.engineAt = this.engine()
    this.port.ink()?.place(this.engineAt, true)
    this.paint()
  }
  announce(): void {
    const c = this.live()
    const shown = stripShown(this.pages(), this.size(), this.port.pads(), c)
    const main = this.heading?.page ?? this.main(c)
    const first = Math.max(0, (shown[0]?.page.index ?? main) - 1)
    const last = Math.min(this.port.count() - 1, (shown.at(-1)?.page.index ?? main) + 1)
    const key = `${main} ${first} ${last} ${this.extra}`
    if (key === this.shownKey) return
    this.shownKey = key
    this.port.onShow({ main, first, last, extra: this.extra })
  }

  // ── 引擎自己动了视口(捏合、缩放、中键拖、外面滚过来的)──
  /** 引擎报来的画面;返回该停在哪。 */
  hold(view: Camera): Camera {
    if (this.committing) return view
    const known = this.engineAt
    this.engineAt = view
    // 还没换上来:摆在哪由来接手的那一步定
    if (!this.placed) return view
    const same = known && known.zoom === view.zoom && far(known, view) < 0.01
    if (this.shift.x || this.shift.y || this.finger || this.frame) return view
    if (!same) {
      this.moved = true
      this.arm()
    }
    if (this.touches.size || this.pressed()) return view
    const at = this.clamp(view)
    if (at.zoom !== view.zoom) return view // 缩得太小:停稳时带着动画回去
    this.engineAt = at
    return far(at, view) < 0.5 ? view : at
  }

  // ── 停 ──
  private pressed(): boolean { return this.port.api.getAppState().cursorButton === 'down' }
  /** 正写着、正拖着元素。 */
  private working(): boolean {
    const st = this.port.api.getAppState()
    return !!st.newElement || !!st.selectionElement || !!st.selectedElementsAreBeingDragged || !!st.resizingElement || !!st.isRotating || this.port.locked() || !!this.port.ink()?.writing()
  }
  private typing(): HTMLElement | null {
    const el = document.activeElement
    return el instanceof HTMLElement && this.port.host.contains(el) && this.port.isTyping(el) ? el : null
  }
  private stop(): void {
    cancelAnimationFrame(this.frame)
    clearTimeout(this.timer)
    this.frame = this.timer = 0
  }
  private arm(): void {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      this.timer = 0
      this.rest()
    }, REST_MS)
  }
  private rest(): void {
    if (this.finger || this.touches.size || this.frame) return // 抬起时会再来
    if (this.pressed() || this.working()) return this.arm()
    const c = this.live()
    const main = this.heading?.page ?? this.main(c)
    const to = this.clamp(c, main)
    if (to.zoom !== c.zoom) {
      this.commit()
      return this.port.glideEngine(to, () => this.arm())
    }
    if (far(to, c) > 1) return this.slideTo(to, () => this.rest())
    this.commit()
    const at = this.engine()
    if (!this.restedAt || at.zoom !== this.restedAt.zoom || far(at, this.restedAt) > 0.01) {
      this.restedAt = at
      this.port.onRest(at)
    }
    const heading = this.heading
    this.heading = null
    if (heading) {
      if (heading.page === this.port.current()) this.stay()
      else this.ask(heading.page, heading.leave, true)
    } else if (this.moved) {
      if (main === this.port.current()) this.stay()
      else this.ask(main, this.port.leaving(), false)
    }
    this.moved = false
  }

  // ── 换画布 ──
  /** 新画布什么时候可以接手(见 StripCarry)。 */
  private busy(): boolean {
    return !!this.finger || !!this.outside || this.touches.size > 0 || !!this.frame || !!this.timer || !!this.heading || this.pressed() || this.working() || !!this.typing() || performance.now() - this.penUpAt < PEN_QUIET_MS
  }
  /** 正按读者的吩咐去另一页。这一页的放大书写先不收字。 */
  get turning(): boolean { return !!this.heading || !!this.asked?.turning }
  get moving(): boolean { return !!this.finger || !!this.frame || !!this.timer || !!this.shift.x || !!this.shift.y }

  private ask(page: number, leave: (view: BookView) => void, turning: boolean): void {
    if (this.asked?.page === page && performance.now() - this.asked.since < ASK_AGAIN_MS) return
    const at = this.pages().find((p) => p.index === page)
    if (!at) return
    const view = stripView(at, this.live())
    const carry: StripCarry = {
      dead: false,
      from: this.port.current(),
      take: () => this.port.takeInk(),
      busy: () => this.busy(),
      view: () => stripView(this.pages().find((p) => p.index === asked.page) ?? at, this.live()),
    }
    stripCarry.set(view, carry)
    if (this.asked && this.asked.page !== page) this.asked.carry.dead = true
    const asked: NonNullable<StripScroller['asked']> = this.asked = { page, carry, since: performance.now(), turning }
    window.setTimeout(() => { if (this.asked === asked) this.port.onStuck(asked.page) }, ASK_AGAIN_MS)
    leave(view)
    const no = (): void => {
      if (this.asked !== asked) return
      carry.dead = true
      this.asked = null
      this.port.onStuck(asked.page)
      if (this.extra) {
        this.extra = false
        this.moved = false
        this.announce()
        this.arm()
      }
    }
    void new Promise<boolean | void>((answer) => answer(this.extra ? this.port.onAdd(view) : this.port.onGo(page, view))).then((ok) => { if (ok === false) no() }, no)
  }
  /** 在图片页上写完了一笔。停笔一会儿就把那一页换成画布,哪怕它占屏不多:接下来多半还写在那里。 */
  wrote(page: number): void {
    clearTimeout(this.inkTimer)
    this.wroteOn = page
    this.inkTimer = window.setTimeout(() => {
      const to = this.wroteOn
      if (to === null) return
      if (this.finger || this.touches.size || this.frame || this.timer || this.working()) return this.wrote(to)
      this.wroteOn = null
      this.moved = false
      if (to !== this.port.current()) this.ask(to, this.port.leaving(), false)
    }, PEN_QUIET_MS)
  }
  /** 插页、删页、换顺序以后,记着的页码换成新的。`to` 返回 -1 = 那一页没了。 */
  renumber(to: (page: number) => number): void {
    if (this.asked) {
      this.asked.page = to(this.asked.page)
      if (this.asked.page < 0) {
        this.asked.carry.dead = true
        this.asked = null
      } else this.asked.carry.from = to(this.asked.carry.from)
    }
    if (this.heading) {
      this.heading.page = to(this.heading.page)
      if (this.heading.page < 0) this.heading = null
    }
    if (this.wroteOn !== null) this.wroteOn = to(this.wroteOn)
    if (this.wroteOn === -1) this.wroteOn = null
    this.outside = null
    this.shownKey = ''
    this.announce()
  }
  /** 又回到自己这一页:在路上的那块不要了。 */
  private stay(): void {
    if (!this.asked) return
    this.asked.carry.dead = true
    this.asked = null
    const page = this.port.current()
    const at = this.pages().find((p) => p.index === page)
    if (at) void new Promise((answer) => answer(this.port.onGo(page, stripView(at, this.live())))).catch(() => {})
  }
  /** 画布摆好了,从现在起是读者的。 */
  start(): void {
    this.placed = true
    this.asked = null
    this.moved = false
    this.engineAt = this.restedAt = this.engine()
    this.announce()
  }
  /** 换了别的页来写,这块画布留着只为撤销。 */
  sleep(): void {
    this.stop()
    clearTimeout(this.inkTimer)
    this.wroteOn = null
    this.touches.clear()
    this.pens.clear()
    this.finger = this.outside = this.heading = this.asked = null
    this.placed = this.moved = this.extra = false
    this.shift = { x: 0, y: 0 }
    this.paint()
  }
  /** 宿主加好了那一页:它已经是页带里真的一页。 */
  grown(): void {
    if (!this.extra) return
    this.extra = false
    this.announce()
  }

  // ── 带着画面走 ──
  private slideTo(to: Camera, done: () => void, ms = SLIDE_MS): void {
    this.stop()
    const from = this.live()
    if (this.port.reducedMotion() || far(from, to) < 1) {
      this.show(to)
      return done()
    }
    const began = performance.now()
    const step = (now: number): void => {
      const p = Math.min(1, Math.max(0, (now - began) / ms))
      const k = 1 - (1 - p) ** 3
      this.show({ zoom: from.zoom, scrollX: from.scrollX + (to.scrollX - from.scrollX) * k, scrollY: from.scrollY + (to.scrollY - from.scrollY) * k })
      if (p < 1) { this.frame = requestAnimationFrame(step); return }
      this.frame = 0
      done()
    }
    this.frame = requestAnimationFrame(step)
  }
  /** 松手以后接着滑,越来越慢,碰到边停。 */
  private fling(vx: number, vy: number): void {
    this.stop()
    if (this.port.reducedMotion() || Math.hypot(vx, vy) < 0.05) return this.arm()
    let last = performance.now()
    const step = (now: number): void => {
      const dt = Math.min(40, Math.max(0, now - last))
      last = now
      const c = this.live()
      const next = { ...c, scrollX: c.scrollX + (vx * dt) / c.zoom, scrollY: c.scrollY + (vy * dt) / c.zoom }
      const at = this.clamp(next)
      this.show({ ...at, zoom: c.zoom })
      if (Math.abs(at.scrollX - next.scrollX) * c.zoom > 0.5) vx = 0
      if (Math.abs(at.scrollY - next.scrollY) * c.zoom > 0.5) vy = 0
      const slow = Math.exp(-dt / 325)
      vx *= slow
      vy *= slow
      if (Math.hypot(vx, vy) > 0.03) { this.frame = requestAnimationFrame(step); return }
      this.frame = 0
      this.arm()
    }
    this.frame = requestAnimationFrame(step)
  }
  /** 去前一页、后一页,或加一页。停在那一页平时停的地方。 */
  turn(to: -1 | 1 | 'add'): void {
    if (this.finger || this.touches.size || this.working()) return
    const from = this.heading?.page ?? (this.moving ? this.main() : this.asked?.page ?? this.main())
    const page = to === 'add' ? this.port.count() : from + to
    if (page < 0 || (to !== 'add' && page >= this.port.count())) return
    this.typing()?.blur()
    if (to === 'add') {
      if (this.extra) return
      this.extra = true
    }
    const at = this.pages().find((p) => p.index === page)
    if (!at) return
    this.heading = { page, leave: this.port.leaving() }
    const c = this.live()
    const head = this.clamp({ ...c, scrollY: stripHead(at, this.size(), this.port.pads(), c.zoom) }, page)
    this.announce()
    const go = { ...head, zoom: c.zoom }
    if (far(c, go) > 3 * (at.h + PAGE_GAP) * c.zoom) {
      this.stop()
      this.show(go)
      return this.rest()
    }
    this.slideTo(go, () => this.rest())
  }

  // ── 手指、笔、鼠标 ──
  private pageAt(x: number, y: number): number | null {
    const st = this.port.api.getAppState()
    const c = this.live()
    const [px, py] = [(x - st.offsetLeft) / c.zoom - c.scrollX, (y - st.offsetTop) / c.zoom - c.scrollY]
    return this.port.pages(false).find((p) => px >= p.x && px <= p.x + p.w && py >= p.y && py <= p.y + p.h)?.index ?? null
  }
  private canvas(): Element | null {
    return [...this.port.host.querySelectorAll('canvas.excalidraw__canvas.interactive')].find((el) => !el.closest('.amx-strip-ink, .amx-zw')) ?? null
  }
  /** 画布、遮罩,或者画布挪开以后露出来的底。工具条和各种浮层不算。 */
  private onBoard(el: Element): boolean {
    return el === this.port.host || el instanceof HTMLCanvasElement || el.classList.contains('amx-matte') || el.classList.contains('excalidraw') || el.classList.contains('excalidraw-container')
  }
  private give(type: 'pointerdown' | 'pointerup', e: PointerEvent, to = this.canvas()): void {
    const { pointerId, pointerType, isPrimary, pressure, button, buttons, width, height } = e
    const init = { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary, pressure, button, buttons, width, height, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY }
    this.replaying = true
    try { to?.dispatchEvent(new PointerEvent(type, init)) } finally { this.replaying = false }
  }
  /** 引擎看见之前的按下。true = 页带收了,谁也不许再给。 */
  press(e: PointerEvent): boolean {
    if (this.replaying || !this.onBoard(e.target as Element)) return false
    const touch = e.pointerType === 'touch'
    if (e.isPrimary) this.outside = null // 上一次的抬起没传到
    if (touch) {
      if (e.isPrimary) this.touches.clear() // 主触点按下 = 屏幕上没有别的手指
      this.touches.add(e.pointerId)
    }
    const main = this.canvas()
    if (touch && !e.isPrimary && this.pens.size === 0) return this.pinch(e, main)
    if (this.working()) return false // 笔还没抬:手掌怎么办由引擎的补丁管
    if (e.pointerType === 'pen') this.pens = new Set([e.pointerId]) // 只有一支笔;上一次的抬起可能没到
    this.stop()
    this.heading = null
    const st = this.port.api.getAppState()
    this.typing()?.blur()
    const grabs = touch ? fingerPans(st) : e.button === 0 && (st.activeTool.type === 'hand' || !!st.viewModeEnabled || this.space)
    if (grabs) {
      this.finger = { id: e.pointerId, down: e, x: e.clientX, y: e.clientY, t: performance.now(), vx: 0, vy: 0, moved: false, want: this.live() }
      return true
    }
    this.commit()
    if (e.button !== 0) return false // 中键、右键:引擎和 rightPan 自己挪视口,挪完由 hold 接着管
    const page = this.pageAt(e.clientX, e.clientY)
    const ink = page !== null && page !== this.port.current() && this.port.writes() ? this.port.ink()?.canvas() : null
    if (ink) {
      if (e.target === ink) return false
      this.give('pointerdown', e, ink) // 收笔画布刚才挪开着
      return true
    }
    if (page !== this.port.current()) {
      this.outside = { id: e.pointerId, x: e.clientX, y: e.clientY, page, last: e }
      return true
    }
    if (e.target === main) return false
    this.give('pointerdown', e) // 画布刚才挪开着,笔按在它露出来的底上
    return true
  }
  /** 第二根手指:捏合归引擎。先前那根它可能没见过(页带收着、按在别的页上,或者写在图片页上),从现在的位置补给它;两根都给主画布。 */
  private pinch(e: PointerEvent, main: Element | null): boolean {
    this.stop()
    const outside = this.outside?.last.pointerType === 'touch' ? this.outside.last : null
    this.heading = this.outside = null
    this.setPull(0)
    this.replaying = true
    try {
      const wrote = this.port.ink()?.giveUp() ?? outside
      const first = this.finger ? { ...pick(this.finger.down), clientX: this.finger.x, clientY: this.finger.y } : wrote && { ...pick(wrote), clientX: wrote.clientX, clientY: wrote.clientY }
      this.finger = null
      this.commit()
      if (first) forwardTouch(first as PointerEvent, main)
      if (e.target === main) return false
      forwardTouch(e, main)
      return true
    } finally { this.replaying = false }
  }
  private move(e: PointerEvent): void {
    if (this.replaying) return
    if (e.pointerType === 'pen' && !e.buttons) this.pens.delete(e.pointerId) // 悬着 = 早抬起来了,那一下没收到
    if (this.outside?.id === e.pointerId) {
      this.outside.last = e
      if (Math.hypot(e.clientX - this.outside.x, e.clientY - this.outside.y) > SLOP * 2) this.outside.page = null
      return
    }
    const f = this.finger
    if (!f || f.id !== e.pointerId) return
    e.stopPropagation()
    if (!f.moved) {
      if (Math.hypot(e.clientX - f.x, e.clientY - f.y) < SLOP) return
      f.moved = this.moved = true
      f.want = this.live()
      const st = this.port.api.getAppState()
      if (st.showHyperlinkPopup || st.contextMenu) this.port.api.updateScene({ appState: { showHyperlinkPopup: false, contextMenu: null } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER })
    }
    const now = performance.now()
    const [dx, dy, dt] = [e.clientX - f.x, e.clientY - f.y, Math.max(1, now - f.t)]
    Object.assign(f, { x: e.clientX, y: e.clientY, t: now, vx: 0.7 * f.vx + (0.3 * dx) / dt, vy: 0.7 * f.vy + (0.3 * dy) / dt })
    f.want = { ...f.want, scrollX: f.want.scrollX + dx / f.want.zoom, scrollY: f.want.scrollY + dy / f.want.zoom }
    const at = { ...this.clamp(f.want), zoom: f.want.zoom }
    const past = this.canPull() ? Math.max(0, (at.scrollY - f.want.scrollY) * at.zoom) : 0
    // 顶住了就从顶住的地方算起,往回一拖马上跟手;只有末页的尾巴拉得出去
    f.want = { ...f.want, scrollX: at.scrollX, scrollY: past ? f.want.scrollY : at.scrollY }
    this.setPull(past)
    this.show({ ...at, scrollY: at.scrollY - (past * PULL_SHOWN) / at.zoom })
  }
  private up(e: PointerEvent): void {
    if (this.replaying) return
    const cancelled = e.type === 'pointercancel'
    this.touches.delete(e.pointerId)
    this.pens.delete(e.pointerId)
    if (this.port.writes() && !this.finger) this.penUpAt = performance.now()
    const out = this.outside
    if (out?.id === e.pointerId) {
      this.outside = null
      e.stopPropagation()
      if (!cancelled && out.page !== null) this.ask(out.page, this.port.leaving(), true)
      return
    }
    const f = this.finger
    if (!f || f.id !== e.pointerId) {
      if (!this.touches.size) this.arm()
      return
    }
    e.stopPropagation()
    this.finger = null
    this.scrolledLast = f.moved
    const add = !cancelled && this.pull >= PULL_ADD
    this.setPull(0)
    if (!f.moved) {
      this.arm()
      if (!cancelled) this.tap(f, e)
    } else if (add) this.turn('add')
    else if (cancelled || performance.now() - f.t > 60) this.arm()
    else this.fling(f.vx, f.vy)
  }
  private tap(f: Finger, e: PointerEvent): void {
    const page = this.pageAt(f.x, f.y)
    if (page === null) return
    if (page !== this.port.current()) return this.ask(page, this.port.leaving(), true)
    this.commit()
    this.give('pointerdown', f.down)
    this.give('pointerup', e)
  }
  /** 末页还空着就拉不出新的:连着划到底时,每划一下都会多出一张空白页。 */
  private canPull(): boolean { return !this.extra && this.port.current() === this.port.count() - 1 && this.port.api.getSceneElements().length > 0 }
  private setPull(px: number): void {
    const hint = (n: number): 'pull' | 'release' | null => (n >= PULL_ADD ? 'release' : n > 8 ? 'pull' : null)
    const was = hint(this.pull)
    this.pull = px
    if (hint(px) !== was) this.port.onPull(hint(px))
  }
  /** 只认 Page Up / Page Down;左右方向键在这里不翻页。 */
  private key(e: KeyboardEvent): void {
    if (e.key === ' ' && !this.port.isTyping(e.target as Element)) this.space = true
    const to = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0
    const board = this.port.host.querySelector('.excalidraw')
    if (!to || !board?.contains(e.target as Node) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || this.port.isTyping(e.target as Element)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    this.turn(to)
  }
  private wheel(e: WheelEvent): void {
    // 带 ctrl / ⌘ 的是缩放,归引擎
    if (e.ctrlKey || e.metaKey || !this.onBoard(e.target as Element)) return
    e.preventDefault()
    e.stopPropagation()
    if (this.finger || this.touches.size || this.pressed() || this.working()) return
    this.typing()?.blur()
    this.stop()
    this.heading = null
    const k = e.deltaMode === 1 ? 32 : 1
    const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY * k, 0] : [e.deltaX * k, e.deltaY * k]
    const c = this.live()
    this.moved = true
    this.show({ ...this.clamp({ ...c, scrollX: c.scrollX - dx / c.zoom, scrollY: c.scrollY - dy / c.zoom }), zoom: c.zoom })
    this.arm()
  }
}

const pick = ({ pointerId, pointerType, isPrimary, screenX, screenY, width, height, pressure, button, buttons }: PointerEvent): Partial<PointerEvent> =>
  ({ pointerId, pointerType, isPrimary, screenX, screenY, width, height, pressure, button, buttons })
