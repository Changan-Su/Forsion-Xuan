/** 选区属性浮条(外壳 B + D 的 D)。宿主的 SelectionBar 画条、OverlayAt 摆位(都是可选的宿主部件,没有就不出);
 *  弹层(色板 / 线宽 / 线形 / 字体 / 字号)也用宿主 OverlayAt + `ui-popover ctx-menu`,进出场与「减少动态效果」都归宿主那张名单。
 *  改值全走引擎动作(shellEngine.run),和左侧 / 右栏的引擎面板是同一条路,撤销照旧。
 *
 *  出现:有选区(或在改字)、松手了、没在框选 / 新建 / 缩放旋转 / 改线条点、没开菜单与弹层。自己订 api.onChange /
 *  onScrollChange,不经画布的 state(画一笔每帧都来,画布重渲代价大;这里模型没变就不重渲)。
 *  data-selbar 打在白板宿主上:有选区时藏画布内左侧的引擎属性面板(浮条接手);data-leftprops 让它在「⋯」后露出来。 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlignCenter, AlignLeft, AlignRight, ALargeSmall, Copy, Ellipsis, Link, Trash2, Type } from 'lucide-react'
import { OverlayAt, SelectionBar, UI_ZOOM_EVENT, registerMessages, useI18n, type SelectionBarAction, type SelectionBarTool } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { getCommonBounds } from '../forkRuntime'
import { darkFilter, rgbHex, type Rgb } from '../signal'
import { shellEngine } from './engine'
import { pointerHeld, subscribePointerHeld } from './pointerHeld'
import { busy, FONT_SIZES, FONTS, hasSelection, panelPopupOpen, sameModel, sceneToLocal, selectionModel, WIDTH_KEYS, type BoundsOf, type El, type SelModel, type St, type WidthKey } from './selection'

registerMessages({
  'floatbar.label': { zh: '选区属性', en: 'Selection properties' },
  'floatbar.stroke': { zh: '描边颜色', en: 'Stroke color' },
  'floatbar.fill': { zh: '填充颜色', en: 'Fill color' },
  'floatbar.color': { zh: '文字颜色', en: 'Text color' },
  'floatbar.width': { zh: '线宽', en: 'Stroke width' },
  'floatbar.style': { zh: '线形', en: 'Stroke style' },
  'floatbar.font': { zh: '字体', en: 'Font' },
  'floatbar.size': { zh: '字号', en: 'Font size' },
  'floatbar.alignLeft': { zh: '左对齐', en: 'Align left' },
  'floatbar.alignCenter': { zh: '居中', en: 'Align center' },
  'floatbar.alignRight': { zh: '右对齐', en: 'Align right' },
  'floatbar.link': { zh: '链接', en: 'Link' },
  'floatbar.duplicate': { zh: '复制一份', en: 'Duplicate' },
  'floatbar.delete': { zh: '删除', en: 'Delete' },
  'floatbar.more': { zh: '更多属性', en: 'More properties' },
  'floatbar.mixed': { zh: '{name}(混合)', en: '{name} (mixed)' },
  'floatbar.transparent': { zh: '透明', en: 'Transparent' },
  'floatbar.extraThin': { zh: '极细', en: 'Extra thin' },
  'floatbar.thin': { zh: '细', en: 'Thin' },
  'floatbar.medium': { zh: '中', en: 'Medium' },
  'floatbar.bold': { zh: '粗', en: 'Bold' },
  'floatbar.extraBold': { zh: '极粗', en: 'Extra bold' },
  'floatbar.solid': { zh: '实线', en: 'Solid' },
  'floatbar.dashed': { zh: '虚线', en: 'Dashed' },
  'floatbar.dotted': { zh: '点线', en: 'Dotted' },
  'floatbar.font5': { zh: '手写', en: 'Hand-drawn' },
  'floatbar.font6': { zh: '普通', en: 'Normal' },
  'floatbar.font8': { zh: '代码', en: 'Code' },
  'floatbar.size16': { zh: '小', en: 'Small' },
  'floatbar.size20': { zh: '中', en: 'Medium' },
  'floatbar.size28': { zh: '大', en: 'Large' },
  'floatbar.size36': { zh: '特大', en: 'Extra large' },
})

/** 引擎同款快选色(nQ / gQ),第二行补几支色相(同一档深浅),都在引擎色板里。 */
const STROKE_PICKS = ['#1e1e1e', '#e03131', '#2f9e44', '#1971c2', '#f08c00', '#868e96', '#0c8599', '#6741d9', '#c2255c', '#e8590c']
const FILL_PICKS = ['transparent', '#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99', '#e9ecef', '#99e9f2', '#d0bfff', '#fcc2d7', '#ffd8a8']
/** 混合态的色点:一圈色相。 */
const MIXED_DOT = 'conic-gradient(#e03131, #f08c00, #2f9e44, #1971c2, #9c36b5, #e03131)'
const TRANSPARENT_DOT = 'repeating-conic-gradient(var(--overlay-strong, #ccc) 0 25%, transparent 0 50%) 50% / 6px 6px'
/** 浮条离选区上沿多远(视口 px):要让开引擎的旋转手柄(选框上方约 24–34px)和上边的「+」(见 PlusHandles 的 PLUS_TOP)。 */
const GAP_TEXT = 10
const GAP_PLAIN = 14
const GAP_ROTATE = 40
const GAP_PLUS = 66
/** 下边的「+」在选区下方约 28px:浮条被挤到下方时也让开它。 */
const GAP_BELOW_PLUS = 46

const hexRgb = (c: string): Rgb | null => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())
  if (!m) return null
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}
/** 画布深色档整层套着 invert(93%) hue-rotate(180deg);宿主空间的色点不经过它 —— 过一遍正运算,和画布上看到的对上。 */
export function dotColor(c: string | null | undefined, dark: boolean): string {
  if (c == null) return MIXED_DOT
  if (c === 'transparent' || c === '') return TRANSPARENT_DOT
  const rgb = dark ? hexRgb(c) : null
  return rgb ? rgbHex(darkFilter(rgb)) : c
}

const WIDTH_PX: Record<WidthKey, number> = { extraThin: 1, thin: 1.5, medium: 2.5, bold: 3.5, extraBold: 5 }
const LineIcon = ({ w = 2, dash }: { w?: number; dash?: string }): React.JSX.Element => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 8h12" stroke="currentColor" strokeWidth={w} strokeLinecap={dash ? 'butt' : 'round'} strokeDasharray={dash} />
  </svg>
)
const DASH: Record<string, string | undefined> = { solid: undefined, dashed: '4 2.5', dotted: '1.5 2' }
/** 浮条上的「线宽」钮:三条由细到粗(线形钮画的是当前线形,实线时两颗不能长得一样)。 */
const WidthIcon = (): React.JSX.Element => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 4h12" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    <path d="M2 8h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M2 12.5h12" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
)

type Pos = { cx: number; top: number; bottom: number }
type Pop = 'stroke' | 'fill' | 'width' | 'style' | 'font' | 'size' | 'color'

export default function FloatBar({ api, root, host, parts, dark, onMore }: {
  api: ExcalidrawImperativeAPI
  /** 画布的 `.excalidraw` 根(场景坐标按它换算到视口) */
  root: HTMLElement
  /** `.amx-boardhost`:data-selbar / data-leftprops 打在它上面 */
  host: HTMLElement
  /** 本白板画在宿主那边的部件(右栏属性容器、素材库挂载点):焦点在里面、或在包着它们的面板上,也算在本白板里(Esc 见 close) */
  parts: readonly HTMLElement[]
  dark: boolean
  /** 浮条「⋯」 */
  onMore: () => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const engine = shellEngine(api)
  const [model, setModel] = useState<SelModel | null>(null)
  const [pos, setPos] = useState<Pos | null>(null)
  const [pop, setPop] = useState<Pop | null>(null)
  const barEl = useRef<HTMLDivElement | null>(null)
  const popEl = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const read = (): void => {
      const st = api.getAppState() as unknown as St & { scrollX: number; scrollY: number; zoom: { value: number } }
      const sel = hasSelection(st)
      // 引擎的取色 / 字体弹层开着(S / G / ⇧F):左侧面板别藏,让它和弹层照原样出来(见 panelPopupOpen)
      const selbar = sel && !panelPopupOpen(st)
      if (host.hasAttribute('data-selbar') !== selbar) host.toggleAttribute('data-selbar', selbar)
      if (!sel) host.removeAttribute('data-leftprops') // 下一次选中时左侧面板照旧让给浮条
      // 浮条 portal 在 body 上,不随白板藏:白板挂在后台标签里(宽 0 / 已卸下)时当没有选区
      const shown = root.isConnected && root.offsetWidth > 0
      const m = sel && shown && !busy(st, pointerHeld()) ? selectionModel(st, api.getSceneElementsIncludingDeleted() as unknown as El[], getCommonBounds as unknown as BoundsOf) : null
      setModel((cur) => (sameModel(cur, m) ? cur : m))
      if (!m) return setPos((cur) => (cur ? null : cur))
      // 场景 → 画布根局部 px → 视口 px(画布根反补偿过界面缩放,比值一般是 1;以防万一按实测换算)
      const r = root.getBoundingClientRect()
      const k = root.offsetWidth ? r.width / root.offsetWidth : 1
      const v = { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
      const a = sceneToLocal(m.bounds[0], m.bounds[1], v)
      const b = sceneToLocal(m.bounds[2], m.bounds[3], v)
      const next = { cx: r.left + ((a.x + b.x) / 2) * k, top: r.top + a.y * k, bottom: r.top + b.y * k }
      setPos((cur) => (cur && cur.cx === next.cx && cur.top === next.top && cur.bottom === next.bottom ? cur : next))
    }
    read()
    const offChange = api.onChange(read)
    const offScroll = api.onScrollChange(read)
    const offHeld = subscribePointerHeld(read)
    window.addEventListener('resize', read)
    window.addEventListener(UI_ZOOM_EVENT, read)
    // 切标签藏起 / 露出白板时上面几路信号都不来,只有尺寸变
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read)
    ro?.observe(root)
    return () => {
      ro?.disconnect()
      offChange()
      offScroll()
      offHeld()
      window.removeEventListener('resize', read)
      window.removeEventListener(UI_ZOOM_EVENT, read)
      host.removeAttribute('data-selbar')
      host.removeAttribute('data-leftprops')
    }
  }, [api, root, host])

  // 换了选区 / 浮条收起:弹层跟着收
  const ids = model?.ids ?? null
  const mode = model?.mode ?? null
  useEffect(() => setPop(null), [ids, mode])

  // 弹层开着:点在弹层和浮条以外 / Esc 收掉(Esc 不交给引擎,免得连选区一起取消)
  useEffect(() => {
    if (!pop) return
    const down = (e: PointerEvent): void => {
      const tgt = e.target as Node | null
      if (tgt && (popEl.current?.contains(tgt) || barEl.current?.contains(tgt))) return
      setPop(null)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      setPop(null)
    }
    document.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [pop])

  const run = useCallback((name: string, value?: unknown): void => { engine?.run(name, value) }, [engine])
  const toggle = (p: Pop) => (): void => setPop((cur) => (cur === p ? null : p))

  if (!OverlayAt || !SelectionBar || !engine || !model || !pos) return null

  const name = (key: string, v: unknown): string => (v === null ? t('floatbar.mixed', { name: t(key) }) : t(key))
  const tools: SelectionBarTool[] = []
  const actions: SelectionBarAction[] = []
  if (model.mode === 'text') {
    tools.push({ id: 'size', title: t('floatbar.size'), icon: <ALargeSmall size={16} />, label: model.size ? String(model.size) : undefined, on: pop === 'size', onRun: toggle('size') })
    for (const [a, Icon, key] of [['left', AlignLeft, 'floatbar.alignLeft'], ['center', AlignCenter, 'floatbar.alignCenter'], ['right', AlignRight, 'floatbar.alignRight']] as const) {
      tools.push({ id: `align-${a}`, title: t(key), icon: <Icon size={16} />, on: model.align === a, onRun: () => run('changeTextAlign', a) })
    }
    tools.push({ id: 'color', title: name('floatbar.color', model.stroke), color: dotColor(model.stroke, dark), on: pop === 'color', onRun: toggle('color') })
  } else {
    if (model.stroke !== undefined) tools.push({ id: 'stroke', title: name('floatbar.stroke', model.stroke), color: dotColor(model.stroke, dark), on: pop === 'stroke', onRun: toggle('stroke') })
    if (model.fill !== undefined) tools.push({ id: 'fill', title: name('floatbar.fill', model.fill), color: dotColor(model.fill, dark), on: pop === 'fill', onRun: toggle('fill') })
    if (model.width !== undefined) tools.push({ id: 'width', title: name('floatbar.width', model.width), icon: <WidthIcon />, on: pop === 'width', onRun: toggle('width') })
    if (model.style !== undefined) tools.push({ id: 'style', title: name('floatbar.style', model.style), icon: <LineIcon dash={model.style ? DASH[model.style] : '4 2.5'} />, on: pop === 'style', onRun: toggle('style') })
    if (model.font !== undefined) tools.push({ id: 'font', title: name('floatbar.font', model.font), icon: <Type size={16} />, on: pop === 'font', onRun: toggle('font') })
    if (model.single) actions.push({ id: 'link', label: '', title: t('floatbar.link'), icon: <Link size={16} />, onRun: () => run('hyperlink') })
    actions.push({ id: 'duplicate', label: '', title: t('floatbar.duplicate'), icon: <Copy size={16} />, onRun: () => run('duplicateSelection') })
    actions.push({ id: 'delete', label: '', title: t('floatbar.delete'), icon: <Trash2 size={16} />, onRun: () => run('deleteSelectedElements') })
    actions.push({ id: 'more', label: '', title: t('floatbar.more'), icon: <Ellipsis size={16} />, testId: 'board-floatbar-more', onRun: onMore })
  }

  // Esc:浮条在时宿主 SelectionBar 在 window 上把 Esc 全拦下交给这里(画布 / 编辑框自己处理过的不会到这)。
  // 所以这里必须让 Esc 有个结果:改字时交稿(同编辑框里按 Esc),否则取消选中(同画布上按 Esc)。
  // 浮条随之收起,下一次 Esc 回到正常链路(比如关右栏属性);光收弹层不清选区会让 Esc 永远到不了右栏。
  // 但只认焦点在本白板里的 Esc(画布 / 宿主框、浮条与弹层、右栏属性与素材库,或没有焦点):焦点在别的窗格(另一块白板、
  // 别的视图)时那一下不是冲这块白板来的,什么都不做(Codex 评审 P2)。SelectionBar 照样吞了它,那是共用组件的既有行为。
  // 包着右栏部件的面板也算:宿主开右栏属性时把焦点放在面板自己身上(那时面板里还没有按钮),那一下 Esc 得照旧取消选中,
  // 否则右栏永远关不掉(20:58 那条)。
  const close = (): void => {
    const a = document.activeElement
    const mine = !a || a === document.body || host.contains(a) || !!barEl.current?.contains(a) || !!popEl.current?.contains(a) ||
      parts.some((p) => p.contains(a) || a.contains(p))
    if (!mine) return
    if (model.mode === 'text') root.querySelector<HTMLTextAreaElement>('textarea.excalidraw-wysiwyg')?.blur()
    else run('deselect')
  }

  const gapTop = model.mode === 'text' ? GAP_TEXT : model.plus ? GAP_PLUS : model.rotateHandle ? GAP_ROTATE : GAP_PLAIN
  const bar = (
    <OverlayAt
      innerRef={(el) => { barEl.current = el }}
      className="ui-popover selbar amx-floatbar"
      x={pos.cx}
      y={pos.bottom + (model.plus ? GAP_BELOW_PLUS : GAP_PLAIN)}
      anchorTop={pos.top - gapTop}
      prefer="above"
      center
      keep=".selbar-row"
      role="toolbar"
      aria-label={t('floatbar.label')}
      data-testid="board-floatbar"
      data-mode={model.mode}
      // 点在条的空白处也不能抢走焦点(改字时 textarea 一失焦就交稿);按钮各自也 preventDefault
      onMouseDown={(e) => e.preventDefault()}
    >
      <SelectionBar tools={tools} actions={actions} moreLabel={t('floatbar.more')} onClose={close} />
    </OverlayAt>
  )
  return createPortal(
    <>
      {bar}
      {pop && <FloatPop pop={pop} model={model} dark={dark} bar={barEl.current} selTop={pos.top} at={`${pos.cx},${pos.top},${pos.bottom}`} popRef={popEl} run={run} close={() => setPop(null)} />}
    </>,
    document.body,
  )
}

function FloatPop({ pop, model, dark, bar, selTop, at, popRef, run, close }: {
  pop: Pop
  model: SelModel
  dark: boolean
  bar: HTMLDivElement | null
  /** 选区上沿(视口 px):浮条在它上方时弹层也往上开,别盖住选区 */
  selTop: number
  /** 浮条位置的指纹:平移缩放后浮条挪了,弹层跟着重新量锚点 */
  at: string
  popRef: React.RefObject<HTMLDivElement | null>
  run: (name: string, value?: unknown) => void
  close: () => void
}): React.JSX.Element | null {
  const { t } = useI18n()
  const [a, setA] = useState<DOMRect | null>(null)
  // 锚在浮条上那颗按钮:浮条刚摆好位(OverlayAt 的 layout effect)之后再量
  useLayoutEffect(() => {
    const btn = bar?.querySelector<HTMLElement>(`[data-act="${pop}"]`)
    setA(btn ? btn.getBoundingClientRect() : null)
  }, [bar, pop, model, at])
  if (!a || !OverlayAt) return null
  const barAbove = !!bar && bar.getBoundingClientRect().bottom <= selTop + 1
  const pick = (name: string, value: unknown) => (): void => {
    run(name, value)
    close()
  }
  const row = (key: string, on: boolean, onRun: () => void, icon?: React.ReactNode, hint?: string): React.JSX.Element => (
    <button key={key} type="button" role="menuitemradio" aria-checked={on} data-on={on || undefined} data-value={key} onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) onRun() }} onClick={(e) => { if (e.detail === 0) onRun() }}>
      {icon}<span>{t(key)}</span>{hint && <span className="ctx-shortcut">{hint}</span>}
    </button>
  )
  let body: React.ReactNode
  if (pop === 'stroke' || pop === 'fill' || pop === 'color') {
    const picks = pop === 'fill' ? FILL_PICKS : STROKE_PICKS
    const cur = pop === 'fill' ? model.fill : model.stroke
    const action = pop === 'fill' ? 'changeBackgroundColor' : 'changeStrokeColor'
    const field = pop === 'fill' ? 'currentItemBackgroundColor' : 'currentItemStrokeColor'
    body = (
      <div className="amx-swatches">
        {picks.map((c) => (
          <button key={c} type="button" className="amx-swatch" role="menuitemradio" aria-checked={cur === c} data-on={cur === c || undefined} data-value={c}
            title={c === 'transparent' ? t('floatbar.transparent') : c} aria-label={c === 'transparent' ? t('floatbar.transparent') : c}
            style={{ '--c': dotColor(c, dark) } as React.CSSProperties}
            onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) pick(action, { [field]: c })() }}
            onClick={(e) => { if (e.detail === 0) pick(action, { [field]: c })() }} />
        ))}
      </div>
    )
  } else if (pop === 'width') {
    body = WIDTH_KEYS.map((k) => row(`floatbar.${k}`, model.width === k, pick('changeStrokeWidth', k), <LineIcon w={WIDTH_PX[k]} />))
  } else if (pop === 'style') {
    body = (['solid', 'dashed', 'dotted'] as const).map((s) => row(`floatbar.${s}`, model.style === s, pick('changeStrokeStyle', s), <LineIcon dash={DASH[s]} />))
  } else if (pop === 'font') {
    body = FONTS.map((f) => row(`floatbar.font${f}`, model.font === f, pick('changeFontFamily', { currentItemFontFamily: f })))
  } else {
    body = FONT_SIZES.map((s) => row(`floatbar.size${s}`, model.size === s, pick('changeFontSize', s), undefined, String(s)))
  }
  return (
    <OverlayAt
      innerRef={(el) => { popRef.current = el }}
      className="ui-popover ctx-menu amx-floatpop"
      x={a.left + a.width / 2}
      y={a.bottom + 6}
      anchorTop={a.top - 6}
      prefer={barAbove ? 'above' : 'below'}
      center
      role="menu"
      data-testid="board-floatpop"
      data-pop={pop}
      onMouseDown={(e) => e.preventDefault()}
    >
      {body}
    </OverlayAt>
  )
}
