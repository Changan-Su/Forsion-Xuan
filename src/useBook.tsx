/** 笔记本的一页(CanvasProps.book):拖、滚轮、按键、页码岛翻页,以及滑进来的邻页。
 *
 *  不变量:
 *  - 画布只装自己这一页,从不换场景。翻页 = 把邻页的样子滑到位,再请宿主挂那一页的画布盖上来。
 *  - 邻页由宿主给图,摆在它翻过去以后真正会在的位置上;新画布挂上来时画面不跳。
 *  - 到位之前不通知宿主;开始翻以后这块画布不再收输入(data-turning)。宿主说打不开、或迟迟没盖上来,就滑回去,回到原位才重新收。
 *  - 正写着一笔、正拖着元素时翻不动:换了画布,这一笔就没了。 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useI18n } from '@xuan/host'
import { clampViewport, paperSize, type BoardSettings, type Pads } from './geometry'
import { bookView, createWheelTurner, fitsWidth, landing, pullEnough, startSwipe, swipeEnd, swipeTo, type Camera, type Swipe } from './book'
import type { BookProps, BookView } from './canvasTypes'
import { PagePill } from './PagePill'
import { paperInk, type PaperInk } from './paperInk'

const TURN_MS = 260
/** 宿主这么久还没把新画布盖上来,就当没翻成。 */
const GIVE_UP_MS = 8000

interface View { scrollX: number; scrollY: number; zoom: { value: number } }
const cameraOf = (v: View): Camera => ({ scrollX: v.scrollX, scrollY: v.scrollY, zoom: v.zoom.value })
const near = (a: Camera, b: Camera): boolean => a.zoom === b.zoom && Math.abs(a.scrollX - b.scrollX) * a.zoom < 0.05 && Math.abs(a.scrollY - b.scrollY) * a.zoom < 0.05

interface Press {
  id: number
  from: { x: number; y: number }
  at: { x: number; y: number; t: number }
  v: number
  start: Camera
  swipe: Swipe
  panned: boolean
  off: number
}

export interface BookHandle {
  /** clampView 先问这里。返回要显示的画面;null = 照平常的边界规则走。 */
  hold(view: View): Camera | null
  /** 画面动了:把邻页摆到位。 */
  place(st: View): void
  /** 按下的手指 / 鼠标。`more` = 屏幕上已经有别的手指。 */
  press(e: { pointerId: number; pointerType: string; clientX: number; clientY: number }, more: boolean): void
  /** 正在翻:输入一律不收。 */
  busy(): boolean
  /** 在翻,或者拖页松手后还没停住。 */
  moving(): boolean
  /** 去邻页,或在末页后面加一页。已经在翻、翻不了、或 `locked` = 什么都不做。 */
  turn(to: -1 | 1 | 'add'): void
}

export function useBook({ api, hostRef, root, settings, book, pads, minZoom, glideTo, putInk, selectionFree, isTyping, locked, onLeave }: {
  api: ExcalidrawImperativeAPI | null
  hostRef: RefObject<HTMLDivElement | null>
  root: Element | null
  settings: BoardSettings
  book: BookProps | undefined
  pads: RefObject<Pads>
  minZoom: RefObject<number>
  glideTo: (to: Camera, opts?: { ms?: number; done?: () => void }) => void
  putInk: (el: HTMLElement, ink: PaperInk, s: BoardSettings) => void
  /** 没选中东西、没在编辑:左右键归翻页。 */
  selectionFree: () => boolean
  isTyping: (t: EventTarget | null) => boolean
  /** 别处(放大书写的格子)正写着一笔:翻不动。 */
  locked: () => boolean
  /** 开始翻了,画面还没滑。`view` 就是滑完以后交给宿主的那个对象;宿主那时仍可能说打不开。 */
  onLeave: (view: BookView) => void
}): {
  handle: BookHandle
  /** 邻页。画在遮罩之后才看得见,所以由画布放进它那一层里。 */
  faces: React.ReactNode
  pill: React.ReactNode
} {
  const { t } = useI18n()
  const live = useRef({ book, settings })
  live.current = { book, settings }
  const press = useRef<Press | null>(null)
  const turning = useRef(false)
  /** 刚松手、还没定去哪:画面先停在原处。 */
  const deciding = useRef(false)
  /** 此刻画面离「停稳」的位置多远、往哪个方向:邻页据此摆。 */
  const slide = useRef<{ axis: 'x' | 'y'; rest: Camera } | null>(null)
  const prevRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLDivElement>(null)
  const giveUp = useRef(0)
  /** 第几次翻。宿主的回话来晚了(已经滑回去、或又翻了一次)就不算。 */
  const turnNo = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      window.clearTimeout(giveUp.current)
    }
  }, [])
  const [hint, setHint] = useState<'pull' | 'release' | null>(null)

  const size = useCallback(() => {
    const st = api!.getAppState()
    return { width: st.width, height: st.height }
  }, [api])
  const faceOf = (delta: -1 | 1): BoardSettings => {
    const face = delta < 0 ? live.current.book?.prev : live.current.book?.next
    return face ? bookView(face.settings) : live.current.settings
  }
  /** 翻一页画面要走多远(px)。纸比画布窄时,邻页刚好从画布边上露头;装不下时就是一屏。 */
  const travel = useCallback((face: BoardSettings, axis: 'x' | 'y', z: number): number => {
    const { width, height } = size()
    const [a, b] = [paperSize(live.current.settings), paperSize(face)]
    const [span, room] = axis === 'x' ? [Math.max(a?.w ?? 0, b?.w ?? 0) * z, width] : [Math.max(a?.h ?? 0, b?.h ?? 0) * z, height]
    return span < room ? (room + span) / 2 + 12 : room
  }, [size])
  const has = useCallback(() => {
    const b = live.current.book!
    const last = b.index >= b.count - 1
    // 末页还空着就拉不出新的:连着快划到底时,每划一下都会多出一张空白页
    return { prev: b.index > 0, next: !last, pullable: last && !!api && api.getSceneElements().length > 0 }
  }, [api])

  const place = useCallback((st: View) => {
    const s = slide.current
    const z = st.zoom.value
    const off = s ? (s.axis === 'x' ? st.scrollX - s.rest.scrollX : st.scrollY - s.rest.scrollY) * z : 0
    for (const [el, delta] of [[prevRef.current, -1], [nextRef.current, 1]] as const) {
      if (!el) continue
      const show = !!s && !!api && Math.abs(off) > 0.5 && Math.sign(off) === -delta
      el.style.display = show ? '' : 'none'
      if (!show || !s) continue
      const face = faceOf(delta)
      const paper = paperSize(face)
      if (!paper) continue
      const view = size()
      const to = landing(face, view, pads.current, z, delta > 0 ? 'left' : 'right', s.axis === 'y' && delta < 0)
      const far = delta * travel(face, s.axis, z) + off
      Object.assign(el.style, {
        left: `${to.scrollX * to.zoom + (s.axis === 'x' ? far : 0)}px`, top: `${to.scrollY * to.zoom + (s.axis === 'y' ? far : 0)}px`,
        width: `${paper.w * to.zoom}px`, height: `${paper.h * to.zoom}px`,
      })
      const lines = el.querySelector<HTMLElement>('.amx-face-lines')
      if (lines) putInk(lines, paperInk(face, to.zoom), face)
    }
  }, [api, size, pads, putInk, travel])

  const settle = useCallback((c: Camera): Camera => clampViewport(live.current.settings, { ...size(), ...c }, null, { pads: pads.current, minZoom: minZoom.current }) ?? c, [size, pads, minZoom])

  const back = useCallback((no: number) => {
    if (!api || !alive.current || no !== turnNo.current || !turning.current) return
    turnNo.current++
    window.clearTimeout(giveUp.current)
    const done = (): void => {
      slide.current = null
      turning.current = false
      hostRef.current?.removeAttribute('data-turning')
      place(api.getAppState())
    }
    if (slide.current) glideTo(slide.current.rest, { done })
    else done()
  }, [api, glideTo, hostRef, place])

  const turn = useCallback((to: -1 | 1 | 'add', axis: 'x' | 'y' = 'x') => {
    const b = live.current.book
    if (!api || !b || turning.current || locked()) return
    if (to !== 'add' && (to < 0 ? b.index <= 0 : b.index >= b.count - 1)) return
    const st = api.getAppState()
    if (st.newElement || st.selectionElement || st.selectedElementsAreBeingDragged || st.resizingElement || st.isRotating) return
    const delta = to === 'add' ? 1 : to
    // 正在打的字先收进这一页
    const focus = document.activeElement
    if (focus instanceof HTMLElement && isTyping(focus) && hostRef.current?.contains(focus)) focus.blur()
    turning.current = true
    press.current = null
    setHint(null)
    hostRef.current?.setAttribute('data-turning', '')
    const no = ++turnNo.current
    const rest = slide.current?.axis === axis ? slide.current.rest : settle(cameraOf(st))
    slide.current = { axis, rest }
    const z = rest.zoom
    const far = travel(faceOf(delta), axis, z) / z
    const at = landing(faceOf(delta), size(), pads.current, z, delta > 0 ? 'left' : 'right', axis === 'y' && delta < 0)
    const view: BookView = { x: at.scrollX, y: at.scrollY, z: at.zoom, fit: 1 }
    onLeave(view)
    const end: Camera = axis === 'x' ? { ...rest, scrollX: rest.scrollX - delta * far } : { ...rest, scrollY: rest.scrollY - delta * far }
    glideTo(end, { ms: TURN_MS, done: () => {
      place(api.getAppState())
      const host = live.current.book
      giveUp.current = window.setTimeout(() => back(no), GIVE_UP_MS)
      void new Promise<boolean | void>((answer) => answer(to === 'add' ? host?.onAdd(view) : host?.onTurn?.(delta, view)))
        .then((ok) => { if (ok === false) back(no) }, () => back(no))
    } })
  }, [api, back, glideTo, hostRef, isTyping, locked, onLeave, pads, place, settle, size, travel])

  const hold = useCallback((view: View): Camera | null => {
    if (turning.current || deciding.current) return cameraOf(view)
    const p = press.current
    if (!p || !api) return null
    const camera = cameraOf(view)
    if (!p.panned) {
      if (near(camera, p.start)) return camera
      if (camera.zoom !== p.start.zoom) { // 缩放了就不是翻页
        press.current = null
        return null
      }
      p.panned = true
    }
    const h = has()
    const r = swipeTo(live.current.settings, size(), pads.current, p.swipe, p.at.x - p.from.x, p.at.y - p.from.y, h)
    p.swipe = r.swipe
    p.off = r.off
    slide.current = { axis: 'x', rest: { ...r.camera, scrollX: r.camera.scrollX - r.off / r.camera.zoom } }
    setHint(!h.next && h.pullable && r.off < -8 ? (pullEnough(r.off, size().width) ? 'release' : 'pull') : null)
    return r.camera
  }, [api, has, pads, size])

  const startPress = useCallback<BookHandle['press']>((e, more) => {
    if (!api || turning.current || locked()) return
    if (more) { // 第二根手指:捏合和两指平移不翻页
      press.current = null
      slide.current = null
      place(api.getAppState())
      setHint(null)
      return
    }
    const start = cameraOf(api.getAppState())
    const now = performance.now()
    press.current = {
      id: e.pointerId, from: { x: e.clientX, y: e.clientY }, at: { x: e.clientX, y: e.clientY, t: now }, v: 0, start,
      swipe: startSwipe(live.current.settings, size(), pads.current, minZoom.current, start), panned: false, off: 0,
    }
  }, [api, locked, minZoom, pads, place, size])

  const on = !!book
  useEffect(() => {
    if (!api || !on) return
    let frame = 0
    const move = (e: PointerEvent): void => {
      const p = press.current
      if (!p || p.id !== e.pointerId) return
      const now = performance.now()
      p.v = 0.7 * p.v + 0.3 * ((e.clientX - p.at.x) / Math.max(1, now - p.at.t))
      p.at = { x: e.clientX, y: e.clientY, t: now }
    }
    const up = (e: PointerEvent): void => {
      const p = press.current
      if (!p || p.id !== e.pointerId) return
      press.current = null
      setHint(null)
      if (!p.panned && !slide.current) return // 弹回去的路上点了一下:画面还没到位,接着送回去
      const go = e.type === 'pointercancel' ? 0 : swipeEnd(p.off, performance.now() - p.at.t > 90 ? 0 : p.v, size().width, has())
      // 引擎先收完这次抬起
      deciding.current = true
      frame = requestAnimationFrame(() => {
        deciding.current = false
        if (turning.current || press.current) return
        if (go && !locked()) return turn(go)
        const at = cameraOf(api.getAppState())
        const rest = settle(at)
        const done = (): void => { if (!press.current && !turning.current) { slide.current = null; place(api.getAppState()) } }
        if (near(at, rest)) done()
        else glideTo(rest, { done })
      })
    }
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      cancelAnimationFrame(frame)
      deciding.current = false
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [api, on, glideTo, has, locked, place, settle, size, turn])

  // 滚轮:必须自己挂(React 的 wheel 是 passive 的,拦不住),而且要赶在引擎之前
  useEffect(() => {
    const host = hostRef.current
    if (!api || !on || !host) return
    const turner = createWheelTurner()
    const wheel = (e: WheelEvent): void => {
      const el = e.target as Element
      if (turning.current) {
        e.preventDefault()
        return e.stopPropagation()
      }
      // 遮罩转投给画布的那一份(forwardWheel)不再算一次;浮层、面板里的滚轮是它们自己的
      if (el.closest('.amx-zw') || !e.isTrusted || e.ctrlKey || e.metaKey || e.shiftKey || !(el instanceof HTMLCanvasElement || el.classList.contains('amx-matte'))) return
      const k = e.deltaMode === 1 ? 32 : 1
      const at = cameraOf(api.getAppState())
      const z = at.zoom
      const end = (scrollY: number): boolean => Math.abs(settle({ ...at, scrollY }).scrollY - at.scrollY) * z < 1.5
      const go = turner({
        dx: e.deltaX * k, dy: e.deltaY * k, now: performance.now(), atTop: end(1e7), atBottom: end(-1e7),
        fits: fitsWidth(live.current.settings, api.getAppState().width, z),
      })
      if (go === null) return
      e.preventDefault()
      e.stopPropagation()
      if (go) turn(go, Math.abs(e.deltaX) > Math.abs(e.deltaY) ? 'x' : 'y')
    }
    host.addEventListener('wheel', wheel, { capture: true, passive: false })
    return () => host.removeEventListener('wheel', wheel, true)
  }, [api, on, hostRef, settle, turn])

  useEffect(() => {
    if (!api || !on) return
    const key = (e: KeyboardEvent): void => {
      const target = e.target as Node | null
      const board = hostRef.current?.querySelector('.excalidraw')
      if (!board || !target || !board.contains(target)) return
      if (turning.current) {
        e.preventDefault()
        return e.stopImmediatePropagation()
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTyping(e.target)) return
      const delta = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : !selectionFree() ? 0 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (!delta) return
      e.preventDefault()
      e.stopImmediatePropagation()
      turn(delta)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [api, on, hostRef, isTyping, selectionFree, turn])

  const handle = useRef<BookHandle>(null!)
  handle.current ??= { hold: () => null, place: () => {}, press: () => {}, busy: () => turning.current, moving: () => turning.current || deciding.current || !!slide.current, turn: () => {} }
  Object.assign(handle.current, { hold, place, press: startPress, turn })

  const face = (delta: -1 | 1): React.ReactNode => {
    const f = delta < 0 ? book?.prev : book?.next
    return (
      <div key={delta} className="amx-face" ref={delta < 0 ? prevRef : nextRef} style={{ display: 'none' }}>
        {f?.image && <img src={f.image} alt="" draggable={false} decoding="async" />}
        <div className="amx-face-lines" />
        {delta > 0 && hint && <span className="amx-face-hint">{t(hint === 'release' ? 'xuanbook.release' : 'xuanbook.pull')}</span>}
      </div>
    )
  }
  return {
    handle: handle.current,
    faces: book && <>{face(-1)}{face(1)}</>,
    pill: book && root && createPortal(<PagePill index={book.index} count={book.count} onTurn={(d) => turn(d)} onAdd={() => turn('add')} onOverview={book.onOverview} />, root),
  }
}
