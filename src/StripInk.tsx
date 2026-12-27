/** 上下滚动时盖在图片页上收笔的画布:一块空白的第二画布(`ui={false}`),视口和主画布一样,只裁出图片页那几块。
 *  笔落在哪块画布上由浏览器的命中决定,一笔从按下到抬起都在同一块上。写完的笔记进 InkStore,谁来取、什么时候存都在那里。
 *
 *  先挂好等着,不能等笔落下才挂:挂一块画布要两三百毫秒,头几十个点会丢。 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { CaptureUpdateAction, Excalidraw } from './forkRuntime'
import type { Camera, StripPage } from './book'
import { keepBoardPlace } from './boardPlace'
import { penFollower, tellPenSeen } from './penFollow'
import { inkClip, type InkStore } from './inkStore'

export interface StripInkHand {
  /** 正写着一笔。 */
  writing(): boolean
  /** 跟上主画布的视口。`now` = 当场生效,紧接着的落笔按新位置换算。 */
  place(c: Camera, now: boolean): void
  /** 收完正写着的一笔。 */
  finish(): void
  /** 第二根手指来了:这一笔不要了,把第一根手指交出来。写的不是手指就什么都不做。 */
  giveUp(): PointerEvent | null
  canvas(): Element | null
}

export function StripInk({ api, store, theme, langCode, pages, ids, current, hand, onStroke }: {
  api: ExcalidrawImperativeAPI
  store: InkStore
  theme: 'light' | 'dark'
  langCode: string
  pages: () => readonly StripPage[]
  ids: () => readonly string[]
  current: () => number
  hand: RefObject<StripInkHand | null>
  /** 写完了一笔。 */
  onStroke: (page: number) => void
}): React.JSX.Element {
  const live = useRef({ pages, ids, current, onStroke })
  live.current = { pages, ids, current, onStroke }
  const box = useRef<HTMLDivElement>(null)
  const [pad, setPad] = useState<ExcalidrawImperativeAPI | null>(null)
  const [draws, setDraws] = useState(() => api.getAppState().activeTool.type === 'freedraw')
  const held = useRef(new Map<number, PointerEvent>())
  /** 正写着的这一笔归哪一页,和起笔那一刻那一页在哪:写到一半中间插进一页,坐标仍按起笔时的算。 */
  const start = useRef<{ page: string; x: number; y: number } | null>(null)
  const after = useRef(0)
  const at = useRef<Camera | null>(null)
  const laid = useRef<readonly StripPage[] | null>(null)

  const startAt = (e: PointerEvent): typeof start.current => {
    const st = api.getAppState()
    const z = st.zoom.value
    const [x, y] = [(e.clientX - st.offsetLeft) / z - st.scrollX, (e.clientY - st.offsetTop) / z - st.scrollY]
    const p = live.current.pages().find((p) => p.index !== live.current.current() && x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h)
    const page = p && live.current.ids()[p.index]
    return p && page !== undefined ? { page, x: p.x, y: p.y } : null
  }

  useLayoutEffect(() => {
    if (!pad) return
    const draw = (): void => {
      if (held.current.size) return // 换了内容正写着的这一笔就断了,收笔时会再来
      const ids = live.current.ids()
      const rects = new Map(live.current.pages().filter((p) => p.index !== live.current.current()).map((p) => [ids[p.index], p]))
      const elements = store.shown().flatMap(({ page: id, element: e }) => {
        const r = rects.get(id)
        return r ? [{ ...e, x: e.x + r.x, y: e.y + r.y }] : []
      })
      pad.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER })
    }
    /** 引擎收完一笔以后:记进 store。`keep` = 这一笔算数。 */
    const settle = (keep = true): void => {
      window.clearTimeout(after.current)
      after.current = 0
      if (held.current.size) return
      const at = start.current
      start.current = null
      const known = new Set(store.shown().map((k) => k.element.id))
      const i = at ? live.current.ids().indexOf(at.page) : -1
      const fresh = !at || i < 0 || !keep ? [] : pad.getSceneElements().filter((e): e is ExcalidrawElement => e.type === 'freedraw' && !known.has(e.id))
      for (const e of fresh) store.add({ page: at!.page, element: { ...e, x: e.x - at!.x, y: e.y - at!.y } })
      draw()
      if (fresh.length) live.current.onStroke(i)
    }
    const el = box.current!
    const canvas = (): Element | null => el.querySelector('canvas.excalidraw__canvas.interactive')
    const lift = (type: 'pointerup' | 'pointercancel'): void => {
      for (const [pointerId, e] of [...held.current]) {
        canvas()?.dispatchEvent(new PointerEvent(type, { pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, clientX: e.clientX, clientY: e.clientY, bubbles: true, cancelable: true }))
        held.current.delete(pointerId)
      }
    }
    hand.current = {
      writing: () => held.current.size > 0 || !!after.current,
      place: (c, now) => {
        const rects = live.current.pages()
        el.style.clipPath = inkClip(rects, live.current.current(), c)
        if (laid.current !== rects) {
          laid.current = rects
          if (store.shown().length) draw() // 前面有一页的纸晚到,后面的页都挪了
        }
        const was = at.current
        if (was && was.zoom === c.zoom && was.scrollX === c.scrollX && was.scrollY === c.scrollY) return
        at.current = c
        const run = (): void => pad.updateScene({ appState: { scrollX: c.scrollX, scrollY: c.scrollY, zoom: { value: c.zoom } } as unknown as Pick<AppState, keyof AppState>, captureUpdate: CaptureUpdateAction.NEVER })
        if (now) flushSync(run)
        else run()
      },
      finish: () => { lift('pointerup'); settle() },
      giveUp: () => {
        const [first] = [...held.current.values()]
        if (!first || first.pointerType !== 'touch') return null
        lift('pointercancel')
        settle(false)
        return first
      },
      canvas,
    }
    const st = api.getAppState()
    hand.current.place({ scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }, false)
    store.onChange = draw
    draw()
    // 同一种指针又来了一个主触点 = 前一个早抬起了,只是抬起没传到。先收掉,不然后面的笔都算在它那一页,画布也一直等它停笔
    const stale = (e: PointerEvent): void => { if (e.isPrimary && [...held.current.values()].some((h) => h.isPrimary && h.pointerType === e.pointerType)) hand.current?.finish() }
    const down = (e: PointerEvent): void => {
      if (after.current) settle()
      if (!held.current.size) start.current = startAt(e)
      held.current.set(e.pointerId, e)
    }
    const move = (e: PointerEvent): void => { if (held.current.has(e.pointerId)) held.current.set(e.pointerId, e) }
    // 引擎在自己的 pointerup 里收笔,排在后面
    const up = (e: PointerEvent): void => { if (held.current.delete(e.pointerId) && !held.current.size) after.current = window.setTimeout(settle) }
    const lost = (): void => { if (held.current.size) hand.current?.finish() }
    window.addEventListener('pointerdown', stale, true)
    el.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', lost)
    const unplace = keepBoardPlace(el, pad)
    const follow = penFollower(pad, { background: false })
    const sync = (st: AppState): void => {
      follow(st)
      setDraws(st.activeTool.type === 'freedraw')
    }
    sync(api.getAppState())
    const offMain = api.onChange((_els, st) => sync(st))
    const offPad = pad.onChange((_els, st) => tellPenSeen(st, api))
    return () => {
      if (held.current.size || after.current) hand.current?.finish() // 写到一半收笔画布就没了(改成只读、换回左右翻):这一笔照样算
      unplace()
      offMain()
      offPad()
      window.clearTimeout(after.current)
      store.onChange = () => {}
      window.removeEventListener('pointerdown', stale, true)
      el.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', lost)
      hand.current = null
    }
  }, [api, pad, store, hand])

  // 引擎收笔以后把焦点放到了自己身上:键盘还给主画布
  const keys = (e: React.KeyboardEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    const main = box.current?.closest('.amx-boardhost')?.querySelector<HTMLElement>('.excalidraw')
    main?.focus({ preventScroll: true })
    main?.dispatchEvent(new KeyboardEvent(e.type, e.nativeEvent))
  }

  return (
    <div className="amx-strip-ink" data-strip-move="" data-on={(draws && !!pad) || undefined} ref={box} onKeyDownCapture={keys} onKeyUpCapture={keys} onContextMenuCapture={(e) => { e.preventDefault(); e.stopPropagation() }}>
      <Excalidraw
        onInitialize={setPad} ui={false} activeTool={{ type: 'freedraw' }} theme={theme} langCode={langCode} handleKeyboardGlobally={false} autoFocus={false}
        initialData={{ elements: [], appState: { viewBackgroundColor: 'transparent' }, scrollToContent: false }}
      />
    </div>
  )
}
