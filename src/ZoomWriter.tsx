/** 放大书写:笔记本一页底部的大格子。格子是盖在同一页上的第二块画布(`ui={false}`,视口由这里定)。
 *
 *  不变量:
 *  - 这一页只有主画布写盘、只有主画布记撤销。格子里写完一笔就并进主画布,自己什么都不存。
 *  - 交给主画布的只有两样:新写的笔画、橡皮擦掉的元素。格子里别的变化一律不带过去,主画布上的内容以主画布为准。
 *  - 格子里正写着一笔时,不把主画布的内容推进来,也不许翻页:换了内容,这一笔就断了。
 *  - 关面板时主画布还在,由这里收尾;整块画布卸载时主画布的引擎先没,所以由画布在那之前调 finish。
 *    不能靠 `api.isDestroyed` 判断:引擎卸载时换掉的是它自己手上的对象,早先拿到的 api 一直是 false。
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
import { ADVANCE_WAIT, advance, homeSpot, keepOnPage, newLine, openingSpot, regionSize, type ZoomRegion, type ZoomSpot } from './zoomWrite'

registerMessages({
  'xuanbook.zoom': { zh: '放大书写', en: 'Zoom writing' },
  'xuanbook.zoomHint': { zh: '写到右边自动往前', en: 'Moves on as you reach the right' },
  'xuanbook.zoomLine': { zh: '换行', en: 'New line' },
  'xuanbook.zoomClose': { zh: '关闭放大书写', en: 'Close zoom writing' },
})

/** 从哪写起。`home` = 那一页自己的页头(两页的纸可以不一样大)。 */
export type ZoomStart = ZoomSpot | 'home'
/** 翻页时把「开着、停在哪」带给下一页的画布。键是交给宿主的那个画面对象,宿主要原样交回来;换成副本就当面板没开。 */
export const zoomCarry = new WeakMap<BookView, ZoomStart>()

/** 主画布选着笔或橡皮时,格子的笔照抄这些字段。选着别的工具时不抄,格子接着用刚才那支笔。 */
const PEN_KEYS = [
  'currentItemStrokeColor', 'currentItemBackgroundColor', 'currentItemFillStyle', 'currentItemStrokeWidth', 'currentItemStrokeWidthKey',
  'currentItemStrokeStyle', 'currentItemStrokeVariability', 'currentItemRoughness', 'currentItemOpacity', 'currentStrokeOptions',
] as const
/** 这几样不管什么工具都照抄。 */
const BOARD_KEYS = ['penMode', 'penDetected', 'viewBackgroundColor'] as const
type AppPatch = Pick<AppState, keyof AppState>
type Elements = readonly ExcalidrawElement[]
/** 引擎会就地改元素,所以记值,不记对象。 */
type Seen = readonly (readonly [id: string, version: number, nonce: number])[]
const note = (els: Elements): Seen => els.map((e) => [e.id, e.version, e.versionNonce])
const unchanged = (els: Elements, was: Seen | null): boolean => !!was && els.length === was.length
  && els.every((e, i) => e.id === was[i][0] && e.version === was[i][1] && e.versionNonce === was[i][2])
/** 嵌入的网页和视频不进格子:那会再开一份。 */
const shown = (e: ExcalidrawElement): boolean => e.type !== 'embeddable' && e.type !== 'iframe'
const lastX = (e: ExcalidrawElement): number => e.type === 'freedraw' ? e.x + (e.points.at(-1)?.[0] ?? 0) : e.x + e.width

export interface ZoomWriterProps {
  api: ExcalidrawImperativeAPI
  settings: BoardSettings
  theme: 'light' | 'dark'
  langCode: string
  tool: 'freedraw' | 'eraser'
  narrow: boolean
  /** 从上一页带过来的位置;null = 刚打开。 */
  start: ZoomStart | null
  putInk: (el: HTMLElement, ink: PaperInk, s: BoardSettings) => void
  /** 那一小块在页上的位置变了。 */
  onRegion: (r: ZoomRegion) => void
  /** 把那一小块滚到看得见的地方;`fit` = 顺便回到适应页宽。 */
  reveal: (r: ZoomRegion, fit: boolean) => void
  /** 这一页写满了:去下一页的页头,没有下一页就加一页。 */
  onNextPage: () => void
  onTurn: (to: -1 | 1) => void
  onClose: () => void
  /** 正在翻页:格子什么都不收。 */
  busy: () => boolean
  /** 正写着一笔。画布据此不翻页。 */
  writing: React.RefObject<boolean>
  hand: React.RefObject<ZoomHand | null>
}
export interface ZoomHand {
  /** 收完正写着的一笔,并进主画布。返回有没有并进东西。两边的引擎都还在时才能调。 */
  finish(): boolean
}

export function ZoomWriter(props: ZoomWriterProps): React.JSX.Element {
  const { api, settings, theme, langCode, tool, start, writing, hand, onClose } = props
  const { t } = useI18n()
  const live = useRef(props)
  live.current = props
  const box = useRef<HTMLDivElement>(null)
  const lines = useRef<HTMLDivElement | null>(null)
  const off = useRef<HTMLDivElement>(null)
  const [pad, setPad] = useState<ExcalidrawImperativeAPI | null>(null)
  const [layer, setLayer] = useState<Element | null>(null)
  const padRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const spot = useRef<ZoomSpot | null>(start === 'home' ? homeSpot(settings) : start)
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
    spot.current = keepOnPage(s, size, spot.current)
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
    // 纸外不能起笔:写上去的主画布不显示。做法同主画布的遮罩,evenodd 挖出纸
    if (off.current && paper) off.current.style.clipPath = `path(evenodd,"M0 0H${el.clientWidth}V${el.clientHeight}H0Z M${-r.x * zoom} ${-r.y * zoom}h${paper.w * zoom}v${paper.h * zoom}h${-paper.w * zoom}Z")`
    live.current.onRegion(r)
    const p = padRef.current
    if (!p) return
    const run = (): void => p.updateScene({ appState: { scrollX: -r.x, scrollY: -r.y, zoom: { value: zoom } } as unknown as AppPatch, captureUpdate: CaptureUpdateAction.NEVER })
    if (sync) flushSync(run)
    else run()
  }, [region])

  /** 正滑向哪里。 */
  const going = useRef<ZoomSpot | null>(null)
  /** 没滑完的一步到位。`sync` = 当场生效,紧接着的落笔按新位置换算。 */
  const land = useCallback((sync = false): void => {
    window.clearTimeout(timer.current)
    if (!going.current) return
    cancelAnimationFrame(frame.current)
    spot.current = going.current
    going.current = null
    show(sync)
    const r = region()
    if (r) live.current.reveal(r, false)
  }, [region, show])
  const slideTo = useCallback((to: ZoomSpot): void => {
    const from = spot.current ?? to
    const began = performance.now()
    going.current = to
    cancelAnimationFrame(frame.current)
    if (reducedMotion()) return land()
    const step = (now: number): void => {
      const p = Math.min(1, Math.max(0, now - began) / 200)
      if (p >= 1) return land()
      const e = 1 - (1 - p) ** 3
      spot.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }
      show()
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }, [land, show])
  const go = useCallback((to: ZoomSpot | null): void => {
    if (to) slideTo(to)
    else live.current.onNextPage()
  }, [slideTo])
  const line = useCallback((): void => {
    if (writing.current) return
    land()
    const r = region()
    if (r) go(newLine(live.current.settings, r))
  }, [go, land, region, writing])

  // ── 内容 ──
  /** 推给格子时主画布是什么样。null = 还没推过。 */
  const seen = useRef<Seen | null>(null)
  /** 两边都有的元素。格子里有、这里没有 = 新写的;反过来 = 擦掉的。 */
  const base = useRef(new Set<string>())
  const sent = useRef(new Set<string>())
  /** 按在格子上的指针和它最后一个事件。 */
  const held = useRef(new Map<number, PointerEvent>())
  const after = useRef(0)
  /** 最近一次落笔用的是不是橡皮。不是橡皮就不许从主画布删东西。 */
  const erasing = useRef(false)
  /** 等着往前挪的那一笔。 */
  const armed = useRef<string | null>(null)
  const stale = useRef(false)

  const pull = useCallback((): void => {
    const p = padRef.current
    if (!p || writing.current) return
    const files = (Object.values(api.getFiles()) as BinaryFileData[]).filter((f) => !sent.current.has(`${f.id}:${f.version ?? 0}`))
    if (files.length) {
      for (const f of files) sent.current.add(`${f.id}:${f.version ?? 0}`)
      p.addFiles(files)
    }
    const all = api.getSceneElements()
    if (unchanged(all, seen.current)) return
    seen.current = note(all)
    const els = all.filter(shown)
    base.current = new Set(els.map((e) => e.id))
    if (armed.current && !base.current.has(armed.current)) window.clearTimeout(timer.current) // 那一笔撤掉了
    // 副本:引擎会就地改元素,两块画布不能共用同一个对象。链接去掉,点到了会跳走
    p.updateScene({ elements: els.map((e) => ({ ...e, link: null })), captureUpdate: CaptureUpdateAction.NEVER })
  }, [api, writing])

  /** 返回有没有并进东西。`force` = 马上要卸载了,不等主画布那边松手。 */
  const commit = useCallback((force = false): boolean => {
    const p = padRef.current
    if (!p || !seen.current || (!force && api.getAppState().cursorButton === 'down')) return false
    const now = p.getSceneElements()
    const here = new Set(now.map((e) => e.id))
    const gone = new Set(erasing.current ? [...base.current].filter((id) => !here.has(id)) : [])
    const main = api.getSceneElementsIncludingDeleted()
    const have = new Set(main.map((e) => e.id))
    // 新笔画跟在格子里排它前面的那个元素后面:荧光笔由引擎放在最底下
    const fresh = new Map<string, ExcalidrawElement[]>()
    let before = ''
    for (const e of now) {
      if (have.has(e.id)) before = e.id
      else if (e.type === 'freedraw' && !base.current.has(e.id)) fresh.set(before, [...(fresh.get(before) ?? []), { ...e }])
    }
    if (!fresh.size && !gone.size) return false
    const inStep = unchanged(api.getSceneElements(), seen.current)
    const next = [
      ...(fresh.get('') ?? []),
      ...main.flatMap((e) => [gone.has(e.id) && !e.isDeleted ? newElementWith(e, { isDeleted: true }) : e, ...(fresh.get(e.id) ?? [])]),
    ]
    const added = [...fresh.values()].flat()
    for (const e of added) base.current.add(e.id)
    for (const id of gone) base.current.delete(id)
    api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY })
    // 写这一笔期间主画布另有改动的话,留给 pull 整份推过来
    if (inStep) seen.current = note(api.getSceneElements())
    const r = region()
    if (!erasing.current && r) {
      const to = advance(live.current.settings, r, Math.max(...added.map(lastX)))
      window.clearTimeout(timer.current)
      armed.current = added.at(-1)!.id
      if (to !== 'stay') timer.current = window.setTimeout(() => { if (!writing.current) go(to) }, ADVANCE_WAIT)
    }
    return true
  }, [api, go, region, writing])

  /** 引擎收完一笔以后:并进主画布,再把这期间主画布上的改动接过来。 */
  const settle = useCallback((force = false): boolean => {
    window.clearTimeout(after.current)
    after.current = 0
    if (held.current.size) return false
    writing.current = false
    const did = commit(force)
    if (!force) {
      pull()
      if (stale.current) { stale.current = false; show() }
    }
    return did
  }, [commit, pull, show, writing])

  const finish = useCallback((force = true): boolean => {
    const canvas = box.current?.querySelector('canvas.excalidraw__canvas.interactive')
    for (const [pointerId, e] of [...held.current]) {
      canvas?.dispatchEvent(new PointerEvent('pointerup', { pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, clientX: e.clientX, clientY: e.clientY, bubbles: true, cancelable: true }))
      held.current.delete(pointerId)
    }
    return settle(force)
  }, [settle])

  // 主画布 → 格子:笔的样子、撤销、别的设备写进来的内容
  useEffect(() => {
    if (!pad) return
    const last = new Map<string, unknown>()
    const sync = (st: AppState): void => {
      const tools = st.activeTool.type === 'freedraw' || st.activeTool.type === 'eraser'
      const keys = [...BOARD_KEYS, ...(tools || !last.size ? PEN_KEYS : [])].filter((k) => !last.has(k) || last.get(k) !== st[k])
      if (keys.length) {
        for (const k of keys) last.set(k, st[k])
        pad.updateScene({ appState: Object.fromEntries(keys.map((k) => [k, st[k]])) as unknown as AppPatch, captureUpdate: CaptureUpdateAction.NEVER })
      }
      if (st.cursorButton === 'down' || st.newElement || writing.current) return
      commit()
      pull()
    }
    sync(api.getAppState())
    return api.onChange((_els, st) => sync(st))
  }, [api, pad, commit, pull, writing])

  // 格子 → 主画布。抬笔时已经并过(settle);这里接引擎自己补收的那些
  useEffect(() => {
    if (!pad) return
    return pad.onChange((_els, st) => {
      if (st.cursorButton === 'down' || st.newElement) return
      if (st.penDetected && !api.getAppState().penDetected) {
        api.updateScene({ appState: { penDetected: true, penMode: st.penMode } as unknown as AppPatch, captureUpdate: CaptureUpdateAction.NEVER })
      }
      if (!writing.current) commit()
    })
  }, [api, pad, commit, writing])

  useEffect(() => {
    const el = box.current
    if (!el || !pad) return
    const swallow = (e: Event): void => { e.preventDefault(); e.stopPropagation() }
    const down = (e: PointerEvent): void => {
      const st = pad.getAppState()
      // 笔模式里手指和手掌不写字;别的画布手势(右键、两指)在格子里也没有
      if (live.current.busy() || (e.pointerType === 'mouse' && e.button !== 0) || (e.pointerType === 'touch' && st.penMode)) return swallow(e)
      if (after.current) settle() // 上一笔还没并就又落笔了
      if (!held.current.size) {
        window.clearTimeout(timer.current)
        land(true)
        writing.current = true
        erasing.current = st.activeTool.type === 'eraser' || e.button === 5 // 5 = 笔尾的橡皮
      }
      held.current.set(e.pointerId, e)
    }
    const move = (e: PointerEvent): void => { if (held.current.has(e.pointerId)) held.current.set(e.pointerId, e) }
    const up = (e: PointerEvent): void => {
      // 引擎在自己的 pointerup 里收笔,排在后面
      if (held.current.delete(e.pointerId) && !held.current.size) after.current = window.setTimeout(settle)
    }
    // 抬起事件没来(切走窗口、系统收走指针):替它收笔,不然一直翻不了页
    const lost = (e: PointerEvent): void => { if (held.current.has(e.pointerId)) after.current = window.setTimeout(() => { if (held.current.has(e.pointerId)) finish(false) }) }
    const blur = (): void => { if (held.current.size) finish(false) }
    const wheel = (e: WheelEvent): void => swallow(e)
    el.addEventListener('pointerdown', down, true)
    el.addEventListener('wheel', wheel, { capture: true, passive: false })
    el.addEventListener('lostpointercapture', lost)
    for (const g of ['gesturestart', 'gesturechange', 'gestureend']) el.addEventListener(g, swallow, { capture: true, passive: false }) // Safari 的捏合,引擎在 document 上听
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', blur)
    const unplace = keepBoardPlace(el, pad)
    return () => {
      unplace()
      window.clearTimeout(after.current)
      el.removeEventListener('pointerdown', down, true)
      el.removeEventListener('wheel', wheel, true)
      el.removeEventListener('lostpointercapture', lost)
      for (const g of ['gesturestart', 'gesturechange', 'gestureend']) el.removeEventListener(g, swallow, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', blur)
    }
  }, [pad, finish, land, settle])

  // 只在卸载时收尾。画布已经调过 finish 的话这里没有东西可并
  const last = useRef(finish)
  last.current = finish
  useLayoutEffect(() => {
    hand.current = { finish: () => last.current() }
    return () => {
      hand.current = null
      last.current()
      window.clearTimeout(timer.current)
      cancelAnimationFrame(frame.current)
    }
  }, [hand])

  // 格子的大小或纸变了:重摆。第一次摆好以后把页上那一小块露出来
  const opened = useRef(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const place = (): void => {
      if (writing.current) { stale.current = true; return } // 写着的时候不动视口,抬笔再摆
      show()
      const r = region()
      if (r && !opened.current) { opened.current = true; live.current.reveal(r, !live.current.start) }
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    return () => ro.disconnect()
  }, [pad, layer, region, settings, show, writing])

  return (
    <div
      className="amx-zw" role="group" aria-label={t('xuanbook.zoom')}
      onContextMenuCapture={(e) => { e.preventDefault(); e.stopPropagation() }}
      onCopyCapture={(e) => { e.preventDefault(); e.stopPropagation() }}
      onCutCapture={(e) => { e.preventDefault(); e.stopPropagation() }}
      onPasteCapture={(e) => { e.preventDefault(); e.stopPropagation() }}
      onDragOverCapture={(e) => { e.preventDefault(); e.stopPropagation() }}
      onDropCapture={(e) => { e.preventDefault(); e.stopPropagation() }}
      onKeyUpCapture={(e) => e.stopPropagation()}
      onKeyDownCapture={(e) => {
        // 正写着一笔、正在翻页时键盘不管用
        if (writing.current && !held.current.size) settle()
        if (writing.current || props.busy()) { e.preventDefault(); return e.stopPropagation() }
        const mod = e.metaKey || e.ctrlKey
        const key = e.key.toLowerCase()
        if (mod && (key === 'z' || key === 'y')) {
          e.preventDefault()
          if (key === 'y' || e.shiftKey) api.history.redo()
          else api.history.undo()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        } else if (e.key === 'PageDown' || e.key === 'PageUp') {
          e.preventDefault()
          props.onTurn(e.key === 'PageDown' ? 1 : -1)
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
      <div className="amx-zw-pad" ref={box} data-ready={!!pad || undefined}>
        <Excalidraw
          onInitialize={(a) => {
            padRef.current = a
            seen.current = null
            sent.current.clear()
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
        {layer && createPortal(<><div className="amx-grid" data-zoom-lines="" ref={lines} /><div className="amx-zw-off" ref={off} /></>, layer)}
        <div className="amx-zw-next" aria-hidden />
      </div>
    </div>
  )
}
