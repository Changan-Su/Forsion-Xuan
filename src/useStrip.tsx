/** 笔记本的上下滚动,接在画布上的那一半:页的样子(图、纸纹)、页码岛、和画布外壳说话。画面怎么动在 stripScroll。
 *
 *  宿主每画一次就给一个新的 `strip` 对象,手势比它活得久:StripScroller 只在上下滚动开始和结束时换,别的都经 `live` 现取。 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { reducedMotion, useI18n } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { BookFace, BookProps, BookStrip, BookView } from './canvasTypes'
import { bookView, stripPages, type Camera, type StripPage } from './book'
import { PagePill } from './PagePill'
import { paperInk, type PaperInk } from './paperInk'
import { PAGE_GAP, pageZooms, type BoardSettings, type Pads } from './geometry'
import { StripScroller } from './stripScroll'
import type { BookHandle } from './useBook'

type View = Parameters<BookHandle['hold']>[0]

export interface StripHandle extends Omit<BookHandle, 'press'> {
  /** 引擎看见之前的按下。true = 页带收了。 */
  press(e: PointerEvent): boolean
  /** 画布自己摆位置时用:钳进页带,连缩放下限一起。 */
  clamp(c: Camera): Camera
  home(zoom: number): Camera
  /** 画布自己摆好了位置,之后的移动都算读者的。 */
  start(): void
}

export function useStrip({ api, hostRef, root, settings, book, pads, glideTo, putInk, isTyping, locked, leaving, onRest }: {
  api: ExcalidrawImperativeAPI | null
  hostRef: RefObject<HTMLDivElement | null>
  root: Element | null
  settings: BoardSettings
  book: BookProps | undefined
  pads: RefObject<Pads>
  glideTo: (to: Camera, opts?: { ms?: number; done?: () => void }) => void
  putInk: (el: HTMLElement, ink: PaperInk, s: BoardSettings) => void
  isTyping: (t: EventTarget | null) => boolean
  locked: () => boolean
  leaving: () => (view: BookView) => void
  onRest: (c: Camera) => void
}): { handle: StripHandle; faces: React.ReactNode; pill: React.ReactNode } {
  const { t } = useI18n()
  const on = !!book?.strip
  const live = useRef({ settings, book, glideTo, locked, isTyping, leaving, onRest })
  live.current = { settings, book, glideTo, locked, isTyping, leaving, onRest }
  const scroller = useRef<StripScroller | null>(null)
  const started = useRef(false)
  const [shown, setShown] = useState<{ main: number; first: number; last: number; extra: boolean } | null>(null)
  const [hint, setHint] = useState<'pull' | 'release' | null>(null)

  /** 读过一次的页放掉以后还记得它的纸:换成别的大小会让后面所有的页挪位置。 */
  const known = useRef(new Map<number, BoardSettings>())
  const faceOf = useCallback((i: number): BookFace => {
    const { book: b, settings: own } = live.current
    const face = b && i < b.count ? b.strip?.page(i) : null
    if (face) known.current.set(i, bookView(face.settings))
    return { settings: i === b?.index ? own : known.current.get(i) ?? own, image: face?.image }
  }, [])
  const cache = useRef<{ strip: BookStrip | undefined; settings: BoardSettings; index: number; count: number; pages: StripPage[]; papers: BoardSettings[] } | null>(null)
  const pages = useCallback((extra: boolean): readonly StripPage[] => {
    const { book: b, settings: own } = live.current
    if (!b) return []
    let c = cache.current
    if (!c || c.strip !== b.strip || c.settings !== own || c.index !== b.index || c.count !== b.count) {
      if (c && (c.index !== b.index || c.count !== b.count)) known.current.clear() // 插页、删页以后号码对不上了
      const all = Array.from({ length: b.count }, (_, i) => faceOf(i).settings)
      c = cache.current = { strip: b.strip, settings: own, index: b.index, count: b.count, pages: stripPages(b.count, b.index, own, (i) => all[i] ?? null), papers: [...new Set(all)] }
    }
    const last = c.pages.at(-1)
    return extra && last ? [...c.pages, { ...last, index: b.count, y: last.y + last.h + PAGE_GAP }] : c.pages
  }, [faceOf])

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!api || !on || !host) return
    const s = new StripScroller({
      api, host, pages, reducedMotion,
      current: () => live.current.book?.index ?? 0,
      count: () => live.current.book?.count ?? 0,
      pads: () => pads.current,
      // 每一页都要能整张看见。各页用自己的下限的话,换到窄一点的页,画面会自己放大一截
      minZoom: () => {
        const st = api.getAppState()
        pages(false)
        // 量不出来(画布正在变矮)= 这一刻不设下限
        return Math.min(1, ...(cache.current?.papers ?? []).map((s) => pageZooms(s, st, pads.current)?.page ?? 0))
      },
      locked: () => live.current.locked(),
      isTyping: (el) => live.current.isTyping(el),
      glideEngine: (to, done) => live.current.glideTo(to, { done }),
      onShow: (next) => {
        setShown(next)
        live.current.book?.strip?.onRange(next.first, next.last)
      },
      onPull: setHint,
      onRest: (c) => live.current.onRest(c),
      leaving: () => live.current.leaving(),
      onGo: (i, view) => live.current.book?.strip?.onGo(i, view) ?? undefined,
      onAdd: (view) => live.current.book?.onAdd(view),
    })
    scroller.current = s
    if (started.current) s.start() // 半路切过来的:画布早就摆好了
    return () => {
      scroller.current = null
      s.dispose(host.isConnected)
      setShown(null)
      setHint(null)
    }
  }, [api, on, hostRef, pads, pages])

  const facesRef = useRef(new Map<number, HTMLDivElement>())
  const place = useCallback((st: View) => {
    const z = st.zoom.value
    const at = new Map(pages(true).map((p) => [p.index, p]))
    for (const [i, el] of facesRef.current) {
      const p = at.get(i)
      el.style.display = p ? '' : 'none'
      if (!p) continue
      Object.assign(el.style, { left: `${(p.x + st.scrollX) * z}px`, top: `${(p.y + st.scrollY) * z}px`, width: `${p.w * z}px`, height: `${p.h * z}px` })
      const s = faceOf(i).settings
      const lines = el.querySelector<HTMLElement>('.amx-face-lines')
      if (lines) putInk(lines, paperInk(s, z), s)
    }
    scroller.current?.announce()
  }, [faceOf, pages, putInk])
  // 每画一次都摆一遍:刚进来的页、刚读到纸的页还没有位置
  useLayoutEffect(() => {
    if (!api || !on) return
    place(api.getAppState())
    scroller.current?.paint()
  })
  useEffect(() => { scroller.current?.grown() }, [book?.count])

  const handle = useRef<StripHandle>({
    hold: (view) => {
      const c = { scrollX: view.scrollX, scrollY: view.scrollY, zoom: view.zoom.value }
      return scroller.current?.hold(c) ?? c
    },
    place: () => {},
    press: (e) => scroller.current?.press(e) ?? false,
    busy: () => !!scroller.current?.turning,
    moving: () => !!scroller.current?.moving,
    turn: (to) => scroller.current?.turn(to),
    clamp: (c) => scroller.current?.clamp(c) ?? c,
    home: (zoom) => scroller.current?.home(zoom) ?? { zoom, scrollX: 0, scrollY: 0 },
    start: () => {
      started.current = true
      scroller.current?.start()
    },
  })
  handle.current.place = place

  if (!on || !book) return { handle: handle.current, faces: null, pill: null }
  const [first, last] = shown ? [shown.first, shown.last] : [Math.max(0, book.index - 1), Math.min(book.count - 1, book.index + 1)]
  const list = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i)
  // 当前页自己也垫一张:往回滚时,画布还没画到的那一截要有东西看
  if (!list.includes(book.index)) list.push(book.index)
  if (shown?.extra) list.push(book.count)
  return {
    handle: handle.current,
    faces: list.map((i) => {
      const image = faceOf(i).image
      return (
        <div
          key={i} className="amx-face amx-strip-face" data-strip-move="" data-strip-page={i} data-strip-current={i === book.index ? '' : undefined}
          ref={(el) => { if (el) facesRef.current.set(i, el); else facesRef.current.delete(i) }}
        >
          {image && <img src={image} alt="" draggable={false} decoding="async" />}
          <div className="amx-face-lines" />
        </div>
      )
    }).concat(hint ? [<span key="hint" className="amx-strip-hint" data-strip-pull={hint}>{t(hint === 'release' ? 'xuanbook.release' : 'xuanbook.pull')}</span>] : []),
    pill: root && createPortal(<PagePill index={Math.min(shown?.main ?? book.index, book.count - 1)} count={book.count} onTurn={(d) => handle.current.turn(d)} onAdd={() => handle.current.turn('add')} onOverview={book.onOverview} />, root),
  }
}
