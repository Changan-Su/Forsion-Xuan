/** 放大书写:笔记本一页底部的大格子。格子是盖在同一页上的第二块画布(`ui={false}`,视口由这里定)。
 *
 *  不变量:
 *  - 这一页只有主画布写盘、只有主画布记撤销。格子里写完一笔就并进主画布,自己什么都不存。
 *  - 并的时候只动格子里真的变了的元素(比对 version),主画布上别的改动一律保留。
 *  - 格子里正写着一笔时,不把主画布的内容推进来,也不许翻页:换了内容,这一笔就断了。
 *  - 展开状态不进文件、不进工具设置;翻页时挂在交给宿主的画面对象上带到下一页(见 zoomCarry)。 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { CornerDownLeft, X } from 'lucide-react'
import type { AppState, BinaryFileData, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { reducedMotion, registerMessages, useI18n } from '@xuan/host'
import { CaptureUpdateAction, Excalidraw, getCommonBounds, newElementWith } from './forkRuntime'
import { keepBoardPlace } from './boardPlace'
import type { BookView } from './canvasTypes'
import { paperSize, type BoardSettings } from './geometry'
import { paperInk, type PaperInk } from './paperInk'
import { ADVANCE_WAIT, advance, homeSpot, newLine, openingSpot, regionSize, type ZoomRegion, type ZoomSpot } from './zoomWrite'

registerMessages({
  'xuanbook.zoom': { zh: '放大书写', en: 'Zoom writing' },
  'xuanbook.zoomHint': { zh: '写到右边自动往前', en: 'Moves on as you reach the right' },
  'xuanbook.zoomLine': { zh: '换行', en: 'New line' },
  'xuanbook.zoomClose': { zh: '关闭放大书写', en: 'Close zoom writing' },
})

/** 面板多高(CSS px)。board.css 的 --amx-zw 同值。 */
export const ZOOM_PANEL = 266
/** 翻页时把「开着、停在哪」带给下一页的画布:键是交给宿主、宿主原样交回来的那个画面对象。 */
export const zoomCarry = new WeakMap<BookView, ZoomSpot>()

/** 格子里的笔跟主画布一样:这些字段照抄。 */
const PEN_KEYS = [
  'currentItemStrokeColor', 'currentItemBackgroundColor', 'currentItemFillStyle', 'currentItemStrokeWidth', 'currentItemStrokeWidthKey',
  'currentItemStrokeStyle', 'currentItemStrokeVariability', 'currentItemRoughness', 'currentItemOpacity', 'currentStrokeOptions',
  'penMode', 'penDetected', 'viewBackgroundColor',
] as const
type AppPatch = Pick<AppState, keyof AppState>
type Elements = readonly ExcalidrawElement[]
const stamp = (e: ExcalidrawElement): string => `${e.version}:${e.versionNonce}`
const signature = (els: Elements): string => { let n = 0; for (const e of els) n = (n * 31 + e.version * 7 + e.versionNonce) % 2147483647; return `${els.length}:${n}` }
const lastX = (e: ExcalidrawElement): number => e.type === 'freedraw' ? e.x + (e.points.at(-1)?.[0] ?? 0) : e.x + e.width

export interface ZoomWriterProps {
  api: ExcalidrawImperativeAPI
  settings: BoardSettings
  theme: 'light' | 'dark'
  langCode: string
  tool: 'freedraw' | 'eraser'
  narrow: boolean
  /** 从上一页带过来的位置;没有 = 刚打开。 */
  start: ZoomSpot | null
  putInk: (el: HTMLElement, ink: PaperInk, s: BoardSettings) => void
  /** 页上那一小块动了。 */
  onRegion: (r: ZoomRegion) => void
  /** 把页上那一小块滚到看得见的地方;`fit` = 顺便回到适应页宽。 */
  reveal: (r: ZoomRegion, fit: boolean) => void
  /** 这一页写满了:去下一页(没有就加一页),从 `at` 写起。 */
  onNextPage: (at: ZoomSpot) => void
  onClose: () => void
  /** 正写着一笔。画布据此不翻页。 */
  writing: React.RefObject<boolean>
}

export function ZoomWriter(props: ZoomWriterProps): React.JSX.Element {
  const { api, settings, theme, langCode, tool, narrow, start, writing, onClose } = props
  const { t } = useI18n()
  const live = useRef(props)
  live.current = props
  const box = useRef<HTMLDivElement>(null)
  const lines = useRef<HTMLDivElement | null>(null)
  const [pad, setPad] = useState<ExcalidrawImperativeAPI | null>(null)
  const [layer, setLayer] = useState<Element | null>(null)
  const padRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const spot = useRef<ZoomSpot | null>(start)
  const timer = useRef(0)
  const frame = useRef(0)

  // ── 位置 ──
  const region = useCallback((): ZoomRegion | null => {
    const el = box.current
    if (!el?.clientWidth || !el.clientHeight) return null
    const s = live.current.settings
    const size = regionSize(s, { width: el.clientWidth, height: el.clientHeight }, live.current.narrow)
    if (!spot.current) {
      const ink = api.getSceneElements()
      spot.current = openingSpot(s, size, ink.length ? getCommonBounds(ink)[3] : null)
    }
    return { ...spot.current, ...size }
  }, [api])

  const show = useCallback((sync = false): void => {
    const r = region()
    const el = box.current
    if (!r || !el) return
    const zoom = el.clientWidth / r.w
    const s = live.current.settings
    const paper = paperSize(s)
    if (lines.current && paper) {
      live.current.putInk(lines.current, paperInk(s, zoom), s)
      Object.assign(lines.current.style, { left: `${-r.x * zoom}px`, top: `${-r.y * zoom}px`, width: `${paper.w * zoom}px`, height: `${paper.h * zoom}px` })
    }
    live.current.onRegion(r)
    const p = padRef.current
    if (!p || p.isDestroyed) return
    const run = (): void => p.updateScene({ appState: { scrollX: -r.x, scrollY: -r.y, zoom: { value: zoom } } as unknown as AppPatch, captureUpdate: CaptureUpdateAction.NEVER })
    if (sync) flushSync(run)
    else run()
  }, [region])

  /** 挪过去。`now` 用来在落笔那一刻直接到位。 */
  const going = useRef<ZoomSpot | null>(null)
  const land = useCallback((sync = false): void => {
    window.clearTimeout(timer.current)
    if (!going.current) return
    cancelAnimationFrame(frame.current)
    spot.current = going.current
    going.current = null
    show(sync)
  }, [show])
  const slideTo = useCallback((to: ZoomSpot): void => {
    const from = spot.current ?? to
    const began = performance.now()
    going.current = to
    cancelAnimationFrame(frame.current)
    const done = (): void => { land(); const r = region(); if (r) live.current.reveal(r, false) }
    if (reducedMotion()) return done()
    const step = (now: number): void => {
      const p = Math.min(1, Math.max(0, now - began) / 200)
      if (p >= 1) return done()
      const e = 1 - (1 - p) ** 3
      spot.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }
      show()
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }, [land, region, show])
  const go = useCallback((to: ZoomSpot | null): void => {
    if (to) slideTo(to)
    else live.current.onNextPage(homeSpot(live.current.settings))
  }, [slideTo])
  const line = useCallback((): void => {
    land()
    const r = region()
    if (r && !writing.current) go(newLine(live.current.settings, r))
  }, [go, land, region, writing])

  // ── 内容 ──
  /** 上次两边对齐时,格子里每个元素的版本。 */
  const base = useRef(new Map<string, string>())
  const seen = useRef('')
  const pull = useCallback((): void => {
    const p = padRef.current
    if (!p || p.isDestroyed || api.isDestroyed || writing.current) return
    const els = api.getSceneElements()
    const now = signature(els)
    if (now === seen.current) return
    seen.current = now
    base.current = new Map(els.map((e) => [e.id, stamp(e)]))
    // 副本:引擎会就地改正在画的元素,两块画布不能共用同一个对象
    p.updateScene({ elements: els.map((e) => ({ ...e })), captureUpdate: CaptureUpdateAction.NEVER })
    const files = Object.values(api.getFiles()) as BinaryFileData[]
    if (files.length) p.addFiles(files)
  }, [api, writing])

  const commit = useCallback((): void => {
    const p = padRef.current
    if (!p || p.isDestroyed || api.isDestroyed) return
    const now = p.getSceneElements()
    const here = new Set(now.map((e) => e.id))
    const changed = new Map<string, ExcalidrawElement>()
    for (const e of now) if (base.current.get(e.id) !== stamp(e)) changed.set(e.id, { ...e })
    const gone = new Set([...base.current.keys()].filter((id) => !here.has(id)))
    if (!changed.size && !gone.size) return
    const fresh = [...changed.values()].filter((e) => !base.current.has(e.id))
    const next: ExcalidrawElement[] = api.getSceneElementsIncludingDeleted().map((e) => {
      if (e.isDeleted) return e // 主画布上已经删了的,不带回来
      if (gone.has(e.id)) return newElementWith(e, { isDeleted: true })
      return changed.get(e.id) ?? e
    })
    const have = new Set(next.map((e) => e.id))
    next.push(...fresh.filter((e) => !have.has(e.id)))
    base.current = new Map(now.map((e) => [e.id, stamp(e)]))
    seen.current = signature(next.filter((e) => !e.isDeleted))
    api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY })
    const pen = fresh.filter((e) => e.type === 'freedraw')
    const r = region()
    if (!pen.length || !r) return
    const to = advance(live.current.settings, r, Math.max(...pen.map(lastX)))
    window.clearTimeout(timer.current)
    if (to !== 'stay') timer.current = window.setTimeout(() => { if (!writing.current) go(to) }, ADVANCE_WAIT)
  }, [api, go, region, writing])

  // 主画布 → 格子:笔的样子、撤销、别的设备写进来的内容
  useEffect(() => {
    if (!pad) return
    let last: unknown[] = []
    const mirror = (st: AppState): void => {
      const tools = st.activeTool.type === 'freedraw' || st.activeTool.type === 'eraser'
      const values = PEN_KEYS.map((k) => st[k])
      // 主画布换成了抓手或选择:格子接着用刚才那支笔
      if (last.length && (!tools || values.every((v, i) => v === last[i]))) return
      last = values
      pad.updateScene({ appState: Object.fromEntries(PEN_KEYS.map((k, i) => [k, values[i]])) as unknown as AppPatch, captureUpdate: CaptureUpdateAction.NEVER })
    }
    const sync = (st: AppState): void => {
      mirror(st)
      if (st.cursorButton !== 'down' && !st.newElement) pull()
    }
    sync(api.getAppState())
    return api.onChange((_els, st) => sync(st))
  }, [api, pad, pull])

  // 格子 → 主画布:引擎收完这一笔才并
  useEffect(() => {
    if (!pad) return
    return pad.onChange((_els, st) => {
      if (st.cursorButton === 'down' || st.newElement) return
      if (st.penDetected && !api.getAppState().penDetected) {
        api.updateScene({ appState: { penDetected: true, penMode: st.penMode } as unknown as AppPatch, captureUpdate: CaptureUpdateAction.NEVER })
      }
      if (writing.current) return
      commit()
    })
  }, [api, pad, commit, writing])

  useEffect(() => {
    const el = box.current
    if (!el || !pad) return
    const held = new Set<number>()
    let after = 0
    const down = (e: PointerEvent): void => {
      held.add(e.pointerId)
      window.clearTimeout(timer.current)
      land(true)
      writing.current = true
    }
    const up = (e: PointerEvent): void => {
      if (!held.delete(e.pointerId) || held.size) return
      // 引擎在自己的 pointerup 里收笔,排在后面
      after = window.setTimeout(() => {
        if (held.size) return
        writing.current = false
        commit()
        pull()
      })
    }
    el.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    const off = keepBoardPlace(el, pad)
    return () => {
      off()
      window.clearTimeout(after)
      el.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      writing.current = false
    }
  }, [pad, commit, land, pull, writing])

  // 关面板时把还没并的一笔收进来。要在格子的引擎销毁之前:layout 的收尾先于子组件的卸载
  const flush = useRef(commit)
  flush.current = commit
  useLayoutEffect(() => () => flush.current(), [])

  useEffect(() => () => { window.clearTimeout(timer.current); cancelAnimationFrame(frame.current) }, [])

  // 格子的大小或纸变了:重摆。第一次摆好以后把页上那一小块露出来
  const opened = useRef(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const place = (): void => {
      show()
      const r = region()
      if (r && !opened.current) { opened.current = true; live.current.reveal(r, !live.current.start) }
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    return () => ro.disconnect()
  }, [pad, layer, region, settings, show])

  return (
    <div
      className="amx-zw" role="group" aria-label={t('xuanbook.zoom')}
      onContextMenuCapture={(e) => { e.preventDefault(); e.stopPropagation() }}
      onKeyDownCapture={(e) => {
        const mod = e.metaKey || e.ctrlKey
        const key = e.key.toLowerCase()
        if (mod && (key === 'z' || key === 'y')) {
          e.preventDefault()
          if (key === 'y' || e.shiftKey) api.history.redo()
          else api.history.undo()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        } else if ((e.target as Element).closest('button')) return
        // 格子里不许选、删、粘贴:这些动作只在主画布上有
        e.stopPropagation()
      }}
    >
      <div className="amx-zw-head">
        <span>{t('xuanbook.zoom')}<i> · {t('xuanbook.zoomHint')}</i></span>
        <button type="button" data-zoom="line" onClick={line}><CornerDownLeft size={16} />{t('xuanbook.zoomLine')}</button>
        <button type="button" data-zoom="close" title={t('xuanbook.zoomClose')} aria-label={t('xuanbook.zoomClose')} onClick={onClose}><X size={16} /></button>
      </div>
      <div className="amx-zw-pad" ref={box} onWheelCapture={(e) => e.stopPropagation()} onPasteCapture={(e) => { e.preventDefault(); e.stopPropagation() }}>
        <Excalidraw
          onInitialize={(a) => {
            padRef.current = a
            seen.current = ''
            setLayer(box.current?.querySelector('.excalidraw') ?? null)
            setPad(a)
          }}
          ui={false}
          activeTool={{ type: tool }}
          theme={theme}
          langCode={langCode}
          handleKeyboardGlobally={false}
          autoFocus={false}
          initialData={{ elements: [], appState: { viewBackgroundColor: 'transparent' }, scrollToContent: false }}
          onScrollChange={(x, y, z) => {
            // 引擎自己动了视口(双指、空格拖):拉回来
            const r = region()
            const w = box.current?.clientWidth
            if (r && w && (Math.abs(x + r.x) > 1e-6 || Math.abs(y + r.y) > 1e-6 || Math.abs(z.value - w / r.w) > 1e-6)) queueMicrotask(() => { if (padRef.current) show() })
          }}
        />
        {layer && createPortal(<div className="amx-grid" data-zoom-lines="" ref={lines} />, layer)}
        <div className="amx-zw-next" aria-hidden />
      </div>
    </div>
  )
}
