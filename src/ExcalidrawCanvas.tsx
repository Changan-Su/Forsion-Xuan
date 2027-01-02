import type { BookView, CanvasProps } from './canvasTypes'
/** 真画布。这里是**唯一**碰白板引擎的地方,由 ExcalidrawEmbed 经 React.lazy 隔成独立 chunk ——
 *  不含画板的笔记一个字节都不加载。引擎本体走 forkRuntime(<script> 装自托管副本,连 CSS 一起,
 *  原因见那个文件);字体同样自托管(见 ExcalidrawEmbed)。
 *  远端合并(reconcile+restoreElements+updateScene)也必须留在本 chunk 内 —— drawingStore 在启动
 *  bundle 里,绝不能碰引擎;它只经 registerApplier 拿到一个闭包。 */
import { Excalidraw, MainMenu, Footer, serializeAsJSON, restoreElements, newElementWith, CaptureUpdateAction, getCommonBounds } from './forkRuntime'
import { getBoardUiMode, setBoardUiMode, subscribeBoardUiMode, type BoardUiMode } from './boardUiMode'
import { captureFileTools, changedFileTools, heldTools, readToolSeed } from './fileTools'
import { newPenState, type PenState } from './PenRow'
import InkBar from './InkBar'
import { useInk } from './useInk'
import { channelFor } from './inkPalette'
import BoardToolbar, { LINE_MEMBERS, SHAPE_MEMBERS, activateTool, type LineMember, type ShapeMember, type GroupState, type ToolRefs } from './BoardToolbar'
import PanelExtras from './PanelExtras'
import EmbedToolbar from './EmbedToolbar'
import { getToolbarLayout, isDefaultLayout, resetToolbarLayout, subscribeToolbarLayout } from './toolbarOrder'
import { newBoardUi, sameBoardUi, type BoardUi } from './boardUi'
import ViewIsland, { type ViewToggle } from './ViewIsland'
import { useBoardGrid, type BoardGrid } from './useBoardGrid'
import { installBoardRightPan } from './rightPan'
import { ClipboardCopy, Eye, Grid3x3, ImageDown, Keyboard, Layers, Library, Magnet, Palette, ScanText, Search } from 'lucide-react'
import { ShortcutsDialog } from './ShortcutsDialog'
import { ghostOnRemove, isContextMenu, isRadixPopper, retainBodyGhosts } from './menuMotion'
import { setBoardSignalTheme } from './signal'
import { PAPER_BACKGROUND } from './paper'
import { runAfterMenuCloses, shellEngine } from './shell/engine'
import { useBoardShell } from './shell/useBoardShell'
import LibraryPanel, { LibraryFeed } from './shell/LibraryPanel'
import FloatBar from './shell/FloatBar'
import PlusHandles from './shell/PlusHandles'
import PhoneToolbar from './phone/PhoneToolbar'
import PhoneDrawer from './phone/PhoneDrawer'
import PenBox from './phone/PenBox'
import Sheet from './phone/Sheet'
import { canvasLabel, phoneMenuItems, shellKindOf, type MenuId } from './phone/menu'
import { penPrefOf, penSeed, readPenPref, writePenPref, type PenPref } from './phone/penMemory'
import type { BoardMenuItem } from './canvasTypes'
import './shell/shell.css'
import './phone/phone.css'
import './board.css'
import './viewIsland.css'
import './excalidrawTheme.css' // 引擎 token → LCL 契约(见该文件),随画布 chunk 一起加载
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { OverlayAt, SelectionBar, UI_ZOOM_EVENT, useNativeChromeExtras } from '@xuan/host'
import type { ObsidianResetCustomPenState } from '@excalidraw/excalidraw/obsidianTypes'
import type { AppState, ExcalidrawInitialDataState, ExcalidrawImperativeAPI, BinaryFileData } from '@excalidraw/excalidraw/types'
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { reconcileElements, sameElements, type SceneElement, type SceneLike } from './reconcile'
import { registerMessages, useI18n } from '@xuan/host'
import {
  pagePullStart,
  clampViewport,
  elementBounds,
  pageRange,
  pageRect,
  pageSide,
  pageZooms,
  paperSize,
  pullPastEnd,
  reflowPages,
  paperKind,
  PAPER_IDS,
  PAPER_KINDS,
  PAPERS,
  type BoardSettings,
  type Bounds,
  type Pads,
  type PageElement,
} from './geometry'
import { reducedMotion } from '@xuan/host'
import { agentContextMenu } from './agentMenu'
import { fitAgentWrite, sameCamera, type AgentViewState, type Area, type Camera } from './agentView'
import { createSceneEmitter, elementsSignature } from './sceneEmit'
import { snapScroll } from './scrollPaint'
import { flingStep, freeSpeed, trackSwipe } from './fling'
import { forwardTouch, sceneRead } from './penInput'
import { keepBoardPlace } from './boardPlace'
import { ZoomWriter, zoomCarry, type ZoomHand, type ZoomStart } from './ZoomWriter'
import type { ZoomRegion } from './zoomWrite'
import { notePen, usePenSeen } from './penSeen'
import { installPenButtons, penButtonHeld } from './penButton'
import { penButtonSeen } from './penButtonPrefs'
import { PenButtonRows } from './PenButtonRows'
import { GridDensity } from './GridDensity'
import { cssZoomOf } from './cssZoom'
import { bookView } from './book'
import { useBook, type BookHandle } from './useBook'
import { useStrip, type StripHandle } from './useStrip'
import { stripCarry, type StripCarry } from './stripScroll'
import { MIN_VISIBLE_PX, paperInk, type PaperInk } from './paperInk'

registerMessages({
  'excalicanvas.addPage': { zh: '＋ 新建页面', en: '+ New page' },
  'excalicanvas.addPagePull': { zh: '再拉一点，加一页', en: 'Keep pulling to add a page' },
  'excalicanvas.addPageRelease': { zh: '松手加一页', en: 'Release to add a page' },
  'excalicanvas.delBlankPage': { zh: '删掉这张空白页', en: 'Delete this blank page' },
  'excalicanvas.modeFull': { zh: '常规', en: 'Standard' },
  'excalicanvas.modeCompact': { zh: '紧凑', en: 'Compact' },
  'excalicanvas.paper': { zh: '纸张', en: 'Paper' },
  'excalicanvas.paperNone': { zh: '无限', en: 'Infinite' },
  'excalicanvas.portrait': { zh: '纵向', en: 'Portrait' },
  'excalicanvas.landscape': { zh: '横向', en: 'Landscape' },
  'excalicanvas.flow': { zh: '页面排布', en: 'Page layout' },
  'excalicanvas.flowV': { zh: '上下', en: 'Top to bottom' },
  'excalicanvas.flowH': { zh: '左右', en: 'Left to right' },
  'xuanbook.paper': { zh: '纸样', en: 'Paper style' },
  'xuanbook.lined': { zh: '横线', en: 'Lined' },
  'xuanbook.grid': { zh: '方格', en: 'Grid' },
  'xuanbook.dots': { zh: '点阵', en: 'Dotted' },
  'xuanbook.cornell': { zh: '康奈尔', en: 'Cornell' },
  'xuanbook.blank': { zh: '空白', en: 'Blank' },
  'excalicanvas.uiMode': { zh: '属性面板', en: 'Properties panel' },
  'excalicanvas.allBoards': { zh: '所有白板', en: 'All boards' },
  'excalicanvas.toolbar': { zh: '工具栏', en: 'Toolbar' },
  'excalicanvas.resetOrder': { zh: '恢复默认顺序', en: 'Reset to default order' },
  'excalicanvas.copyPng': { zh: '复制为 PNG', en: 'Copy as PNG' },
  'excalicanvas.paperBg': { zh: '画布跟纸面', en: 'Canvas matches paper' },
  'excalicanvas.propsEmpty': { zh: '选中对象或选一个画图工具后在这里改属性', en: 'Select something or pick a drawing tool to edit its properties here' },
  // 引擎那句(hints.canvasPanning)教的是鼠标中键 / 空格拖动;触屏上换这句(见 data-touch-hint)
  'excalicanvas.panHintTouch': { zh: '双指拖动或捏合，移动和缩放画布', en: 'Drag or pinch with two fingers to move and zoom' },
  // 手机单列壳页面「⋯」的行(phone/menu.ts)与「画布与纸张」抽屉
  'phoneboard.export': { zh: '导出图片', en: 'Export image' },
  'phoneboard.find': { zh: '查找', en: 'Find' },
  'phoneboard.library': { zh: '素材库', en: 'Library' },
  'phoneboard.canvas': { zh: '画布与纸张', en: 'Canvas and paper' },
  'phoneboard.background': { zh: '画布背景', en: 'Canvas background' },
})

const MENU_ICONS: Partial<Record<MenuId, BoardMenuItem['icon']>> = {
  export: ImageDown, 'copy-png': ClipboardCopy, find: Search, library: Library, grid: Grid3x3, snap: Magnet, view: Eye, canvas: Palette,
}

/** 上下滚动里工具跟人走。以交给宿主的 `view` 对象为键,值是旧画布此刻拿着的。 */
interface HeldTools { st: AppState; pen: PenState; group: GroupState }
const toolCarry = new WeakMap<BookView, () => HeldTools>()

/** 提示行出过没有(本机)。hintShown = 本窗口已经出过 / 正在出,别的画布不再出。 */
const HINT_KEY = 'amx.boardHintSeen'
let hintShown = false

/** Android 宽屏:标题胶囊被封顶到比这还窄(dp,左钮 + 三四个字)就不封了,菜单钮与工具岛整排退到胶囊下面。 */
const CAP_FLOOR = 120
/** 胶囊宽度探针(见 fit):--nc-capl-w / --nc-capr-w 由 mobile/src/nativeChrome.ts 写在 [data-nc-caps] 上,别处为 0。 */
const CAP_PROBE: React.CSSProperties = {
  position: 'absolute', top: 0, left: 0, visibility: 'hidden', pointerEvents: 'none',
  width: 'calc(var(--nc-capl-w, 0) * 1px)', height: 'calc(var(--nc-capr-w, 0) * 1px)',
}

/** 换了就要搬内容的那几项设置。 */
const PAPER_KEYS = ['paper', 'landscape', 'flow'] as const
type PaperPatch = Partial<Pick<BoardSettings, (typeof PAPER_KEYS)[number]>>
const hasPaper = (s: BoardSettings, want: PaperPatch): boolean => PAPER_KEYS.every((k) => !(k in want) || want[k] === s[k])
const samePaper = (a: BoardSettings, b: BoardSettings): boolean => hasPaper(a, { paper: b.paper, landscape: b.landscape, flow: b.flow })
interface Spot { x: number; y: number; w: number }
const spotOf = (e: { x: number; y: number; width: number }): Spot => ({ x: e.x, y: e.y, w: e.width })
const sameSpot = (a: Spot, b: Spot): boolean => a.x === b.x && a.y === b.y && a.w === b.w
const clampNum = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)
/** 把纸样铺到一层上。 */
function putInk(el: HTMLElement, ink: PaperInk, s: BoardSettings): void {
  el.style.backgroundImage = ink.image
  el.style.backgroundSize = ink.size
  el.style.backgroundPosition = ink.position
  el.style.backgroundRepeat = ink.repeat
  // 淡化网格 = 直接调这层的 opacity(混合前先按 alpha 衰减,正好就是「线变淡」)。
  // 自身 opacity 不影响 mix-blend-mode —— 被禁的是拿**父容器**造层叠上下文。
  el.style.opacity = s.gridOpacity >= 100 ? '' : String(s.gridOpacity / 100)
}
const mod = (a: number, n: number): number => ((a % n) + n) % n

/** Esc 来自正在打字的地方(文字编辑框、数字框、可编辑区)= 结束编辑,不是退全屏。复选框 / 滑杆这类 input 不算。 */
const NON_TEXT_INPUT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image'])
function isTextEntry(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  if (t instanceof HTMLInputElement) return !NON_TEXT_INPUT.has(t.type)
  return t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable
}

/** 「新建页面」和页带两端之间的距离,以及给它留的那条空(画布 CSS px)。 */
const ADD_GAP = 22
const ADD_BAND = 44
/** 手指把页带尾巴往外拖过这么远,松手就加一页。 */
const PULL_ADD = 90
/** 回弹 / 滑到新页的时长。 */
const GLIDE_MS = 240

/** 引擎那块画布的框。放大书写的面板占着宿主的底部,那一截不算画布。 */
const canvasBox = (host: HTMLElement): DOMRect => (host.querySelector('.excalidraw') ?? host).getBoundingClientRect()
type CanvasRect = Pick<AppState, 'width' | 'height' | 'offsetLeft' | 'offsetTop'>

/** 画布顶上和底下被工具岛、底栏盖住多高(画布 CSS px)。量不到(引擎界面还没画出来)的那一边 = null。 */
function covered(host: HTMLElement, st: Pick<AppState, 'width'>): { top: number | null; bottom: number | null } {
  const hb = canvasBox(host)
  const k = hb.width ? st.width / hb.width : 1
  const rects = (sel: string): DOMRect[] => [...host.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.height)
  const tops = rects('.App-menu_top > *').filter((r) => r.top < hb.top + hb.height / 2)
  const foots = rects('.layer-ui__wrapper__footer-left, .App-bottom-bar .App-toolbar, .amx-pagepill')
  return {
    top: tops.length ? Math.max(0, (Math.max(...tops.map((r) => r.bottom)) - hb.top) * k) : null,
    bottom: foots.length ? Math.max(0, (hb.bottom - Math.min(...foots.map((r) => r.top))) * k) : null,
  }
}

/** 页码岛:手机上在工具岛上面居中;触屏上底下中间有空就居中(右下角是写字时手掌搁的地方);别处在右下角。
 *  画布窄到右下角会压住左下那排按钮时,抬到那排按钮上面。 */
function placePill(host: HTMLElement): void {
  const pill = host.querySelector<HTMLElement>('.amx-pagepill')
  if (!pill) return
  const hb = canvasBox(host)
  const right = (sel: string): number => Math.max(0, ...[...host.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.height).map((r) => r.right))
  const room = hb.left + hb.width / 2 - pill.offsetWidth / 2 - 12
  const mid = host.hasAttribute('data-touch-hint') || window.matchMedia('(pointer: coarse)').matches
  pill.toggleAttribute('data-mid', mid && right('.undo-redo-buttons, .amx-viewisle') < room)
  const bar = host.querySelector('.App-bottom-bar .App-toolbar')?.getBoundingClientRect()
  pill.style.removeProperty('--amx-foot')
  if (bar?.height) pill.style.setProperty('--amx-foot', `${hb.bottom - bar.top}px`)
  pill.removeAttribute('data-up')
  if (bar?.height || pill.hasAttribute('data-mid')) return
  const own = pill.getBoundingClientRect()
  const under = [...host.querySelectorAll('.layer-ui__wrapper__footer-left button, .amx-viewisle')].map((e) => e.getBoundingClientRect()).filter((r) => r.height && r.left < own.right + 8 && r.right > own.left - 8)
  if (!under.length) return
  pill.style.setProperty('--amx-foot', `${hb.bottom - Math.min(...under.map((r) => r.top))}px`)
  pill.setAttribute('data-up', '')
}

/** 画布上没被浮动的工具岛 / 汉堡菜单 / 侧栏钮 / 底栏盖住的那块(画布 CSS px)。拿不到尺寸 = null。
 *  measure=false(嵌入外壳):不量界面、直接用下面的缺省边距 = preview 量到的值(它的界面整个藏着),两边适配出同一个视口。 */
function safeArea(host: HTMLElement, st: AppState, measure = true): Area | null {
  const hb = canvasBox(host)
  const k = hb.width ? st.width / hb.width : 1 // DOM 尺寸 → 画布 CSS px(宿主带 UI 缩放补偿时两者不同)
  const tops = measure ? [...host.querySelectorAll('.App-menu_top > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.height) : []
  const foot = measure ? host.querySelector('.layer-ui__wrapper__footer-left')?.getBoundingClientRect() : undefined
  const GAP = 16
  const top = (tops.length ? Math.max(...tops.map((r) => r.bottom)) - hb.top : 64) * k + GAP
  const bottom = (foot?.height ? hb.bottom - foot.top : 56) * k + GAP
  const side = 24
  const width = st.width - 2 * side
  const height = st.height - top - bottom
  return width > 0 && height > 0 ? { left: side, top, width, height } : null
}

/** 无限画布的「适配全图」。引擎的 zoomToFit 按整块画布算,内容会顶进浮动的工具岛 / 汉堡菜单 / 侧栏钮 / 底栏
 *  下面(走查 P2-4)—— 先扣掉这几条带再适配。放大上限 2,同引擎(zoomToFitMaxLevel)。 */
function fitInsets(a: ExcalidrawImperativeAPI, host: HTMLElement, st: AppState, measure = true): void {
  // 用引擎自己的包围盒:elementBounds 只取 x + width,箭头 / 线的点往负方向走时会算错
  const [minX, minY, maxX, maxY] = getCommonBounds(a.getSceneElements())
  const area = safeArea(host, st, measure)
  if (!area) return void a.zoomToFit()
  const zoom = clampNum(Math.min(area.width / Math.max(1, maxX - minX), area.height / Math.max(1, maxY - minY)), 0.1, 2)
  a.updateScene({
    appState: {
      scrollX: (area.left + area.width / 2) / zoom - (minX + maxX) / 2,
      scrollY: (area.top + area.height / 2) / zoom - (minY + maxY) / 2,
      zoom: { value: zoom as AppState['zoom']['value'] },
    },
    captureUpdate: CaptureUpdateAction.NEVER,
  })
}

/** 往引擎自己的 DOM 里插一个挂点,并在引擎重挂那块 DOM 时**自动补回去**。
 *  ⚠️ 只插一次是不够的:属性面板每换一次工具就整块重建,工具栏在切换面板形态时也会重建 ——
 *     插一次的锚点第二次就不在了(症状:换个工具笔排就没了,再也回不来)。 */
function useEngineAnchor(root: Element | null, selector: string, cls: string): HTMLElement | null {
  const [node, setNode] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!root) return
    let cur: HTMLElement | null = null
    const ensure = (): void => {
      const host = root.querySelector(selector)
      if (!host) {
        if (cur) {
          cur.remove()
          cur = null
          setNode(null)
        }
        return
      }
      if (cur && cur.parentElement === host) return // 已经在位:零动作,免得自己触发自己
      cur?.remove()
      const el = document.createElement('div')
      el.className = cls
      host.insertBefore(el, host.firstChild)
      cur = el
      setNode(el)
    }
    ensure()
    const mo = new MutationObserver(ensure)
    mo.observe(root, { childList: true, subtree: true })
    return () => {
      mo.disconnect()
      cur?.remove()
      setNode(null)
    }
  }, [root, selector, cls])
  return node
}

/** 引擎的弹层(汉堡菜单 / ⋮ / 取色器 / 对话框)不在画布里 —— `useCreatePortalContainer` 不给
 *  `parentSelector` 就 `document.body.appendChild(<div class="excalidraw">)`。后果实测两条:
 *   ① 它在 `.tangu-lovable .amx-boardhost` 作用域外 → 主题桥够不着(字体/圆角/配色全是引擎原样);
 *   ② 它在画布的 zoom 反补偿外 → 端级界面缩放≠100% 时整体错位并被放大(实测 zoom=1.1 偏 27px)。
 *  这里给它打上标记类(供 excalidrawTheme.css 取色)并跟着做同一份 zoom 补偿。 */
function useBoardPortalRoots(zoom: string): void {
  useEffect(() => {
    // ⚠️ 引擎那个 hook 每次主题/形态变化都 `el.className = ""` 再重新加一遍类 —— 只打一次标记
    //    会被它抹掉(表现:切一次深浅色,弹层的皮就掉回引擎原样)。所以每个根还要单独盯 class。
    const watched = new Map<HTMLElement, MutationObserver>()
    // 弹层退场替身(menuMotion.ts):Radix 弹层关掉时,它的定位包装层从这个根上被摘掉
    const ghosts = new Map<HTMLElement, () => void>()
    const mark = (el: HTMLElement): void => {
      if (!el.classList.contains('amx-board-portal')) el.classList.add('amx-board-portal')
      if (el.style.zoom !== zoom) el.style.zoom = zoom
    }
    const tag = (n: Node): void => {
      if (!(n instanceof HTMLElement) || !n.classList.contains('excalidraw')) return
      if (n.closest('.amx-boardhost')) return // 画布本体,不是弹层
      if (n.hasAttribute('data-amx-exit')) return // 退场替身(menuMotion.ts),播完自己删
      mark(n)
      if (watched.has(n)) return
      const ob = new MutationObserver(() => mark(n))
      ob.observe(n, { attributes: true, attributeFilter: ['class', 'style'] })
      watched.set(n, ob)
      ghosts.set(n, ghostOnRemove(n, isRadixPopper))
    }
    for (const el of [...document.body.children]) tag(el)
    const releaseBody = retainBodyGhosts()
    const mo = new MutationObserver((recs) => {
      for (const r of recs) {
        for (const n of r.addedNodes) tag(n)
        for (const n of r.removedNodes) {
          if (n instanceof HTMLElement && watched.has(n)) {
            watched.get(n)?.disconnect()
            watched.delete(n)
            ghosts.get(n)?.()
            ghosts.delete(n)
          }
        }
      }
    })
    mo.observe(document.body, { childList: true })
    return () => {
      mo.disconnect()
      for (const ob of watched.values()) ob.disconnect()
      for (const off of ghosts.values()) off()
      releaseBody()
    }
  }, [zoom])
}

export default function ExcalidrawCanvas({
  initialData,
  initialTools,
  initialViewport,
  onViewportChange,
  theme,
  langCode,
  settings: given,
  onSettings,
  onSceneChange,
  onSendToAgent,
  menuRows,
  registerApplier,
  viewMode = false,
  preview = false,
  chrome = 'full',
  registerShell,
  shellMode,
  onRequestProps,
  book,
}: CanvasProps): React.JSX.Element {
  const { t } = useI18n()
  const paged = !!book
  const bookRef = useRef(book)
  bookRef.current = book
  const settings = useMemo(() => (paged ? bookView(given) : given), [paged, given])
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  const [initializedApi, setInitializedApi] = useState<ExcalidrawImperativeAPI | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const gridRefs = useRef<(HTMLDivElement | null)[]>([])
  const matteRef = useRef<HTMLDivElement>(null)
  const addBeforeRef = useRef<HTMLDivElement>(null)
  const addAfterRef = useRef<HTMLDivElement>(null)
  const clamping = useRef(false)
  const [layerHost, setLayerHost] = useState<HTMLElement | null>(null)
  const [inkHost, setInkHost] = useState<HTMLElement | null>(null)
  // 视口钳制要用最新坐标。只有内容跨过页边时，才需要重排纸张和更新加减页按钮。
  const bounds = useRef<Bounds | null>(null)
  const [floor, setFloor] = useState({ min: 0, max: 0 })
  const range = useMemo(() => paperSize(settings)
    ? { min: Math.min(settings.pageFirst, floor.min), max: Math.max(settings.pageLast, floor.max) }
    : { min: 0, max: 0 }, [settings, floor])
  const pages = useMemo(() => Array.from({ length: range.max - range.min + 1 }, (_, i) => range.min + i), [range])
  const uiMode = useSyncExternalStore(subscribeBoardUiMode, getBoardUiMode, getBoardUiMode)
  // 笔 / 合并按钮的「最近用过哪个成员」都归**画布**持有:工具栏与属性面板都是 portal 进引擎 DOM 的,
  // 引擎一重挂它们就卸载重建,ref 放在组件里必然归零(上一轮 Codex 抓到的就是这个 bug 类)。
  const [seed] = useState(() => readToolSeed(initialTools, initialData))
  const penState = useRef(newPenState(seed.pen, seed.parkedPen))
  const groupState = useRef(seed.group)
  const previousTools = useRef<Record<string, unknown> | null>(null)
  const [sceneEmitter] = useState(() => createSceneEmitter())
  useEffect(() => () => sceneEmitter.dispose(), [sceneEmitter])
  const toolRefs: ToolRefs = useMemo(() => ({ pen: penState, group: groupState }), [])
  const embed = chrome === 'embed'
  // 嵌入外壳「⋯」展开与否。放画布这里而不是工具岛里:工具岛 portal 进引擎 DOM,引擎重挂时会卸载重建(理由同上)
  const [embedMore, setEmbedMore] = useState(false)
  // 我们自建的 UI 需要的那一小片 appState(为什么不是整份见 boardUi.ts)
  const [ui, setUi] = useState<BoardUi>(newBoardUi)
  // 最近一次按下的是不是鼠标(Pad 接了鼠标照旧给引擎原句)。还没按过 = 看设备的主指针。
  const [mouse, setMouse] = useState(() => !window.matchMedia('(pointer: coarse)').matches)
  const [hostZoom, setHostZoom] = useState('')
  const [root, setRoot] = useState<Element | null>(null)
  const toolbarAnchor = useEngineAnchor(root, '.App-toolbar', 'amx-toolbar-slot')
  // ⚠️ 必须限定 `.Island >`:外面还套着一层同名的 `section.selected-shape-actions`(它是**整列**的
  //    容器,包含常规档那张岛),而 querySelector 逗号选择器按**文档顺序**取,不按写的顺序 ——
  //    不限定就锚在外层 section 上,笔排会飘在面板岛外面、被岛盖住(实测)。
  //    手机档又不一样:类名落在 Island **自己**身上(`Island.compact-shape-actions.mobile-shape-actions`),
  //    没有 `.Island > .compact-shape-actions` 这层 —— 第三条选择器就是给它的。
  const panelAnchor = useEngineAnchor(
    root,
    '.Island > .selected-shape-actions, .Island > .compact-shape-actions, .Island.compact-shape-actions',
    'amx-panel-slot',
  )
  useBoardPortalRoots(hostZoom)
  const ink = useInk(preview || viewMode ? null : api, ui.tool, toolRefs, initialTools, onSettings)
  const showInk = !preview && !viewMode && !ui.view && !ui.zen && !!channelFor(ui.tool,false)
  const grid = useBoardGrid(api, ui, settings, onSettings, hostRef)

  /** 视图岛的四个开关。直接改 appState,**不传受控 prop**(传了引擎对应的快捷键 / 右键项就失效)。
   *  吸附至对象与引擎网格互斥 —— 照抄引擎 actionToggleObjectsSnapMode 的那条;纸张模式的覆盖层不吸附,不受影响。 */
  const toggleView = useCallback(
    (k: ViewToggle): void => {
      if (!api) return
      const st = api.getAppState()
      const appState: Partial<AppState> =
        k === 'snap'
          ? { objectsSnapModeEnabled: !st.objectsSnapModeEnabled, ...(st.objectsSnapModeEnabled ? {} : { gridModeEnabled: false }) }
          : k === 'view'
            ? { viewModeEnabled: !st.viewModeEnabled }
            : k === 'zen'
              ? { zenModeEnabled: !st.zenModeEnabled }
              : { penMode: !st.penMode }
      api.updateScene({ appState: appState as AppState, captureUpdate: CaptureUpdateAction.NEVER })
    },
    [api],
  )

  /** 全屏 = 窗口进系统全屏 + 白板盖住 App 外框。⚠️ 不能对白板元素本身 requestFullscreen:引擎的弹层
   *  (取色器、菜单)挂在 body 上,会被挡在全屏外面。浏览器会自己吃掉 Esc 退系统全屏(只能听 fullscreenchange);
   *  Electron 不一定,拿不到系统全屏时更没人管 —— 所以 Esc 也自己听一份。 */
  const [full, setFull] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  /** 进全屏那一下,白板铺满窗口、视图岛跟着左下角挪走,指针底下就没有按钮了 —— 在刚才那颗按钮的位置
   *  放一枚「退出全屏」胶囊(几秒后淡出),「点一下进、再点一下出」照样成立(走查 P2-3)。 */
  const [fullHint, setFullHint] = useState<{ x: number; y: number } | null>(null)
  // 「减少动态效果」下全局把动画压成 0.001ms,onAnimationEnd 会立刻卸掉胶囊 → 那档改用计时器,CSS 那边去掉动画
  useEffect(() => {
    if (!fullHint || !reducedMotion()) return
    const id = window.setTimeout(() => setFullHint(null), 3000)
    return () => window.clearTimeout(id)
  }, [fullHint])
  const fullRef = useRef(full)
  fullRef.current = full
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const toggleFull = useCallback((): void => {
    if (full) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
      setFull(false)
      return
    }
    const r = hostRef.current?.querySelector('[data-view="full"]')?.getBoundingClientRect()
    setFullHint(r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight - 36 })
    setFull(true)
    // ponytail: 拿不到系统全屏(安卓 WebView / 权限)时退化成只盖住 App 外框,不报错。
    // 请求是异步的:落地前用户已经退出 / 关掉了白板,落地后马上退回去,别把窗口留在全屏里
    void document.documentElement.requestFullscreen?.()
      .then(() => {
        if (!alive.current || !fullRef.current) void document.exitFullscreen().catch(() => {})
      })
      .catch(() => {})
  }, [full])
  useEffect(() => {
    if (!full) return
    const onChange = (): void => {
      if (!document.fullscreenElement) setFull(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // 写字 / 填数字时的 Esc 是「结束编辑」,不是退全屏(走查 P2-2)
      if (isTextEntry(e.target)) return
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
      setFull(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      window.removeEventListener('keydown', onKey)
    }
  }, [full])
  // 进 / 出全屏:全屏里「⋯」开的左侧面板(data-leftprops)不带出来,出全屏后「⋯」照旧开右栏
  useEffect(() => {
    hostRef.current?.removeAttribute('data-leftprops')
  }, [full])
  // 卸载(关标签 / 切 Space)时还在全屏 → 把窗口也放回来
  useEffect(() => () => {
    if (fullRef.current && document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  }, [])
  const phone = api?.getEditorInterface().formFactor === 'phone'
  /** 整页白板(不是 Desk 磁贴 / 只读分享页 / 笔记里的嵌入卡)。 */
  const fullChrome = !preview && !viewMode && !embed
  /** 宿主外壳的形态(规则见 phone/menu.ts 的 shellKindOf)。嵌入卡(chrome === 'embed')本来不传 registerShell,fullChrome 再与上 !embed 兜底。 */
  const shellKind = shellKindOf({ registered: !!registerShell, fullChrome, mode: shellMode, phone })
  /** 此刻是不是页面外壳:宿主菜单里那一行可能是转屏前开出来的(原生半屏还开着),点到时已不是 'page' 就不认 */
  const pageShell = useRef(false)
  pageShell.current = shellKind === 'page'
  /** 方案 B + D 的那一套:浮条、四边「+」、右栏属性、素材库标签、菜单交给头行「⋯」。 */
  const shellUi = shellKind === 'head'
  /** 方案手机 B:底部 8 格工具岛、选中后的属性抽屉、笔盒。跟引擎 formFactor 走,和宿主接不接菜单无关。 */
  const phoneUi = phone && fullChrome
  const [feed] = useState(() => new LibraryFeed())
  // 页面「⋯」的行:宿主每次开菜单现取 —— 读的都是此刻的值(ref / getAppState),不靠画布重渲
  const menuRef = useRef<() => BoardMenuItem[]>(() => [])
  const pageItems = useCallback(() => menuRef.current(), [])
  const { propsRoot, propsSlot, libs } = useBoardShell({
    api, enabled: !!shellKind, registerShell, dark: theme === 'dark', hostZoom, full, menuItems: shellKind === 'page' ? pageItems : undefined,
  })
  // 右栏属性面板里也要笔排 / 形状 / 线切换(第二个锚点,各 portal 一份)
  const propsAnchor = useEngineAnchor(propsSlot, '.Island > .selected-shape-actions', 'amx-panel-slot')
  /** 画布底色此刻是不是「跟纸面」(transparent):外壳菜单里那一项打勾。setState 同值不重渲。 */
  const [paperBg, setPaperBg] = useState(false)
  // 浮条要宿主的两件部件 + 引擎外壳补丁;缺一样就不出,选中后左侧引擎面板照旧出
  const floatBar = shellUi && !!OverlayAt && !!SelectionBar && !!shellEngine(api)

  // ── 方案手机 B ──
  /** 工具岛最后一格「⋯」开着(状态放画布:工具岛 portal 进引擎 DOM,引擎重挂时会卸载重建) */
  const [phoneMore, setPhoneMore] = useState(false)
  /** 「画布与纸张」抽屉(页面「⋯」里那一行开) */
  const [canvasSheet, setCanvasSheet] = useState(false)
  /** 选中抽屉「更多」页的引擎面板容器:PhoneDrawer 登记完调这里,画布重渲一次,引擎底栏才把面板 portal 过去(同右栏属性) */
  const [, setDrawerSlot] = useState<HTMLElement | null>(null)
  const gridRef = useRef(grid)
  gridRef.current = grid
  const togglePen = useCallback(() => toggleView('pen'), [toggleView])
  menuRef.current = (): BoardMenuItem[] => {
    if (!api || shellKind !== 'page') return []
    const st = api.getAppState()
    const engine = shellEngine(api)
    return phoneMenuItems({ grid: gridRef.current.model.on, snap: st.objectsSnapModeEnabled, view: st.viewModeEnabled, paper: paged || !!settings.paper, engine: !!engine }, t, MENU_ICONS, (id) => {
      if (!alive.current || !pageShell.current) return
      if (id === 'export') api.updateScene({ appState: { openDialog: { name: 'imageExport' } } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER })
      else if (id === 'copy-png') engine?.run('copyAsPng')
      else if (id === 'find') engine?.run('searchMenu')
      else if (id === 'library') api.toggleSidebar({ name: 'default', tab: 'library' })
      else if (id === 'grid') gridRef.current.set({ on: !gridRef.current.model.on })
      else if (id === 'snap' || id === 'view') toggleView(id)
      else if (id === 'canvas') setCanvasSheet(true)
    })
  }
  // 宿主撤掉页面外壳(转成横屏)/ 换成别的形态:抽屉跟着收
  useEffect(() => {
    if (shellKind !== 'page') setCanvasSheet(false)
  }, [shellKind])
  const restoringPenPref = useRef<PenPref>(null)
  // Scene restoration can overwrite pen mode even after the imperative API is available.
  useEffect(() => {
    restoringPenPref.current = null
    if (!api || api !== initializedApi || !phoneUi) return
    const preference = readPenPref()
    const pen = penSeed(preference)
    restoringPenPref.current = preference
    if (!pen) return
    // A seeded penDetected skips the engine's first-pen pressure default.
    const stored = seed.data.appState?.currentItemStrokeVariability
    api.updateScene({ appState: { ...pen, ...(stored ? {} : { currentItemStrokeVariability: 'variable' }) } as Partial<AppState> as AppState, captureUpdate: CaptureUpdateAction.NEVER })
  }, [api, initializedApi, phoneUi, seed.data])
  useEffect(() => {
    if (!api || api !== initializedApi || !phoneUi) return
    const preference = penPrefOf({ penMode: ui.pen, penDetected: ui.penDetected })
    // The imported scene can report its old mode before the engine applies our update.
    if (restoringPenPref.current !== null && restoringPenPref.current !== preference) return
    restoringPenPref.current = null
    if (preference) writePenPref(preference)
  }, [api, initializedApi, phoneUi, ui.pen, ui.penDetected])
  const penBox = phoneUi && ui.pen && !ui.view
  const penSeen = usePenSeen()
  /** 放大书写:手机、平板一直有,电脑要用过手写笔。 */
  const canZoomWrite = !!book && fullChrome && !ui.view && (phoneUi || penSeen || window.matchMedia('(pointer: coarse)').matches)

  // 选框色的深浅档(signal.ts:深色要补偿画布的反相滤镜)。只有白板视图报,Better PDF 批注面不报(见 signal.ts)
  useEffect(() => setBoardSignalTheme(theme), [theme])

  /** 引擎的提示行只在第一次打开白板时出一次(12-11 方案 A):3 秒,淡出走 CSS(board.css),到点卸掉标记。
   *  手机、Desk 磁贴、分享页、嵌入外壳(笔记里的白板卡片)不出。记在本机(和面板形态同一种存法:写不进去就只活在本次会话)。 */
  const [hint, setHint] = useState(false)
  useEffect(() => {
    // 藏在后台标签里挂载的不算「出过」:那 3 秒没人看得见
    if (!api || preview || viewMode || phone || embed || hintShown || !hostRef.current?.offsetWidth) return
    hintShown = true
    try {
      if (localStorage.getItem(HINT_KEY)) return
      localStorage.setItem(HINT_KEY, '1')
    } catch {
      /* 存不下:本次会话内也只出这一次(hintShown) */
    }
    setHint(true)
    const id = window.setTimeout(() => setHint(false), 3000)
    return () => {
      window.clearTimeout(id)
      setHint(false) // 中途换成手机档 / 卸载:计时器没了,标记也一起收
    }
  }, [api, preview, viewMode, phone, embed])

  // 合并按钮记住「最近用过的成员」。键盘直接按 r/d/o/a/l 也算 —— 所以只能盯 appState,不能只在点击时记。
  useEffect(() => {
    if ((SHAPE_MEMBERS as readonly string[]).includes(ui.tool)) groupState.current.shape = ui.tool as ShapeMember
    if ((LINE_MEMBERS as readonly string[]).includes(ui.tool)) groupState.current.line = ui.tool as LineMember
  }, [ui.tool])

  /** 数字键按**中段的当前顺序**重映射(拖动改顺序 = 改快捷键)。
   *  ⚠️ 必须 window 捕获阶段 + stopImmediatePropagation:引擎自己也绑了 1..0,不截住就两边都动。
   *  只在事件确实落在本画布内时接管,否则会把整个 App 的数字键都吃掉。 */
  useEffect(() => {
    if (!api) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || !/^[0-9]$/.test(e.key)) return
      const el = hostRef.current?.querySelector('.excalidraw')
      const tgt = e.target as HTMLElement | null
      if (!el || !tgt || !el.contains(tgt)) return
      if (tgt.isContentEditable || tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA') return // 正在打字
      const id = getToolbarLayout().mid[e.key === '0' ? 9 : Number(e.key) - 1]
      if (!id) return
      e.preventDefault()
      e.stopImmediatePropagation()
      activateTool(id, api, toolRefs)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [api, toolRefs])

  // 属性面板形态。引擎自己也会回调 host.getPreferredUIMode()(见 forkRuntime),但那只在它下次重排时读到;
  // 这里显式推一把,勾完立刻变形。
  useEffect(() => {
    api?.setDesktopUIMode(uiMode)
  }, [api, uiMode])

  /** Follow a turn's additions on this canvas only. Camera changes stay outside the write's undo step. */
  const agentView = useRef<AgentViewState | null>(null)
  /** 跟随时要的画面被纸张边界纠偏过:纠偏前的那一份。 */
  const asked = useRef<Camera | null>(null)
  const pendingPaperBounds = useRef<Bounds | null>(null)
  const rightHeld = useRef(false)
  const boardFocus = useRef<EventTarget | null>(null)
  const showAgentWrite = useCallback(
    (agentTurn: string, before: readonly OrderedExcalidrawElement[], after: readonly OrderedExcalidrawElement[]) => {
      const host = hostRef.current
      if (!api) return
      const st = api.getAppState()
      // 正在画 / 正在白板里打字(画布文字或白板自己的输入框)/ 按着鼠标 / 视图模式:别从光标底下挪走画布。
      // ⚠️ 只认白板里的输入框:用户刚在聊天输入框里回车发出请求,焦点就在那儿 —— 那正是要把新内容带进视野的时候。
      // React focus capture reaches this canvas's portals even when the picker lives under document.body.
      const focus = document.activeElement
      const typing = (host?.contains(focus) || boardFocus.current === focus) && isTextEntry(focus)
      const guarded = preview || viewMode || rightHeld.current || st.cursorButton === 'down' || st.newElement || st.editingTextElement || st.viewModeEnabled || typing
      const { state, camera: next } = fitAgentWrite(agentView.current, {
        agentTurn, before, after,
        current: { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value },
        canvas: { left: 0, top: 0, width: st.width, height: st.height },
        safe: host?.offsetWidth && !guarded ? safeArea(host, st, !embed) : null,
        bounds: getCommonBounds,
      })
      agentView.current = state
      asked.current = null
      if (!next) return
      // onScrollChange can run before onChange publishes the new page range.
      pendingPaperBounds.current = settings.paper && !paged ? elementBounds(after) : null
      api.updateScene({
        appState: { scrollX: next.scrollX, scrollY: next.scrollY, zoom: { value: next.zoom as AppState['zoom']['value'] } },
        captureUpdate: CaptureUpdateAction.NEVER,
      })
    },
    [api, preview, viewMode, embed, paged, settings.paper],
  )

  useEffect(() => {
    if (!api || !registerApplier) return
    return registerApplier((remote, opts) => {
      const before = api.getSceneElementsIncludingDeleted()
      const live = before as unknown as SceneElement[]
      const merged = reconcileElements(live, remote.elements ?? [])
      if (sameElements(merged, live)) return // 已收敛:零动作,斩断「合并→onChange→写盘→回声」链
      const restored: readonly OrderedExcalidrawElement[] = restoreElements(merged as unknown as OrderedExcalidrawElement[], null)
      // The pointer handler mutates the original freedraw until lift. Restoring
      // an unrelated remote edit must keep that same object in the live scene.
      const active = api.getAppState().newElement
      const keepActive = active?.type === 'freedraw' && merged.includes(active as unknown as SceneElement)
      api.updateScene({
        elements: keepActive ? restored.map(el => el.id === active.id ? active : el) : restored,
        // 远端笔画不进本端 undo 栈;agent writes are one undoable step each (RemoteApplyOptions in canvasTypes.ts).
        captureUpdate: opts?.agentTurn ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER,
      })
      const files = Object.values(remote.files ?? {})
      if (files.length) api.addFiles(files as BinaryFileData[])
      if (opts?.agentTurn) showAgentWrite(opts.agentTurn, before, restored)
    })
  }, [api, registerApplier, showAgentWrite])

  // 纸张/网格两层 portal 进 <Excalidraw> 内部(见 amadeus-host.css 的长注释):
  // - 载体用 display:contents,**不能**是个带 z-index 的盒子 —— 那会新建层叠上下文,网格的
  //   mix-blend-mode 就只在容器内部混合,画布看不见,网格立刻退化成一层灰蒙。
  // - 插在最前:z-index 3 压过两张画布(1/2),而 DOM 靠前让位给 wysiwyg(3)与 UI(4)。
  // ⚠️ 必须挂在 [api] 上而不是 []:<Excalidraw> 首帧渲染的是 LoadingMessage(等语言包),
  //    `.excalidraw` 那一刻**还不在 DOM 里** —— mount 时查一次必然落空,两层从此永不出现。
  //    excalidrawAPI 回调是在真 App 挂载后才来的,拿它当「DOM 就绪」的信号。
  useEffect(() => {
    const el = api && hostRef.current?.querySelector('.excalidraw')
    if (!el) return
    const node = document.createElement('div')
    node.style.display = 'contents'
    el.insertBefore(node, el.firstChild)
    setLayerHost(node)
    const top = document.createElement('div')
    top.style.display = 'contents'
    el.appendChild(top) // 排在画布后面:按选择器找画布,先找到的得是主画布
    setInkHost(top)
    setRoot(el)
    // 右键菜单关掉时整块 .context-menu-popover 从画布根上被摘掉 → 原位留退场替身(menuMotion.ts)
    const offGhosts = ghostOnRemove(el as HTMLElement, isContextMenu)
    return () => {
      offGhosts()
      node.remove()
      top.remove()
      setLayerHost(null)
      setInkHost(null)
      setRoot(null)
    }
  }, [api])

  /** 笔记本的翻页(useBook)或上下滚动(useStrip);不是笔记本 = null。 */
  const bookHandle = useRef<Omit<BookHandle, 'press'> | null>(null)
  const sidePress = useRef<BookHandle['press'] | null>(null)
  const stripPress = useRef<StripHandle['press'] | null>(null)
  const stripPlace = useRef<StripHandle | null>(null)
  const stripStart = useRef<() => void>(() => {})
  /** 放大书写在页上的那个框,跟着画面走。 */
  const zoomPlace = useRef<((st: Pick<AppState, 'scrollX' | 'scrollY' | 'zoom'>) => void) | null>(null)
  /** 遮罩上的洞是照哪一刻的画面挖的(见 layout 末尾)。 */
  const matteAt = useRef<{ settings: BoardSettings; range: { min: number; max: number }; z: number; W: number; H: number; x: number; y: number } | null>(null)
  const apiRef = useRef(api)
  apiRef.current = api
  const inkPlacement = useRef<(Camera & { stroke: string }) | null>(null)
  const layout = useCallback(
    (view: Pick<AppState, 'scrollX' | 'scrollY' | 'zoom'>, stroke?: string) => {
      // 同一笔只增加了采样点时，纸张、邻页和放大书写框都没动。滚动、尺寸和设置变化总会重新排版。
      const last = inkPlacement.current
      const writing = stroke && !bookHandle.current?.moving()
      if (writing && last?.stroke === stroke && last.scrollX === view.scrollX && last.scrollY === view.scrollY && last.zoom === view.zoom.value) return
      inkPlacement.current = null
      const matte = matteRef.current
      const grids = gridRefs.current.filter((g): g is HTMLDivElement => !!g)
      if (!matte || !grids.length) return
      if (writing) inkPlacement.current = { stroke, scrollX: view.scrollX, scrollY: view.scrollY, zoom: view.zoom.value }
      bookHandle.current?.place(view)
      zoomPlace.current?.(view)
      const z = view.zoom.value
      const dpr = window.devicePixelRatio || 1
      // 和画布里的笔迹落在同一格设备像素上(scrollPaint.ts),滑动时线和字不会互相抖
      const st = { scrollX: snapScroll(view.scrollX, z, dpr), scrollY: snapScroll(view.scrollY, z, dpr) }
      const paper = paperSize(settings)
      const vStep = settings.gridV * z
      const hStep = settings.gridH * z

      // 网格铺法:有纸张时每层就是一整页 → 页内从 0 起铺;无限画布时整屏铺、按滚动取模。
      const ink = paperInk(settings, z, paper || vStep < MIN_VISIBLE_PX ? 0 : mod(st.scrollX * z, vStep), paper || hStep < MIN_VISIBLE_PX ? 0 : mod(st.scrollY * z, hStep))
      for (const g of grids) {
        putInk(g, ink, settings)
        // 没网格但有纸张时也要留着:那圈 1px box-shadow 就是纸边。
        g.style.display = ink.image || paper ? '' : 'none'
      }

      if (!paper) {
        Object.assign(grids[0].style, { transform: '', willChange: '', width: '100%', height: '100%' })
        matte.style.display = 'none'
        matteAt.current = null
        return
      }
      // 「新建页面」贴在页带两端外侧的余量里(钳制留了 6% 的余量,所以滚得到)
      const put = (el: HTMLDivElement | null, r: { x: number; y: number; w: number; h: number }, after: boolean): void => {
        if (!el) return
        const l = (r.x + st.scrollX) * z
        const ty = (r.y + st.scrollY) * z
        const pad = ADD_GAP
        const ax = settings.flow === 'h' ? (after ? l + r.w * z + pad : l - pad) : l + (r.w * z) / 2
        const ay = settings.flow === 'h' ? ty + (r.h * z) / 2 : after ? ty + r.h * z + pad : ty - pad
        // 左右排布时按钮立起来:横躺着要占掉一大条页外空间。两端各转一边,文字都朝着背离纸的方向读。
        el.style.transform = `translate(${ax}px, ${ay}px) translate(-50%, -50%)${settings.flow === 'h' ? ` rotate(${after ? 90 : -90}deg)` : ''}`
      }
      // viewportX = (sceneX + scrollX) * zoom
      // 滑动时纸、线和遮罩只挪位置(合成器的活),不改尺寸、不改裁剪:改了浏览器每帧都要重新排版、重画整层。
      const holes: { l: number; t: number; w: number; h: number }[] = []
      for (let i = 0; i < grids.length; i++) {
        const r = pageRect(settings, range.min + i)
        if (!r) continue
        const hole = { l: (r.x + st.scrollX) * z, t: (r.y + st.scrollY) * z, w: r.w * z, h: r.h * z }
        const { style } = grids[i]
        const [width, height] = [`${hole.w}px`, `${hole.h}px`]
        if (style.width !== width) style.width = width
        if (style.height !== height) style.height = height
        style.willChange = 'transform'
        style.transform = `translate(${hole.l}px, ${hole.t}px)`
        holes.push(hole)
      }
      const firstR = pageRect(settings, range.min)
      const lastR = pageRect(settings, range.max)
      if (firstR) put(addBeforeRef.current, firstR, false)
      if (lastR) put(addAfterRef.current, lastR, true)
      matte.style.display = ''
      // evenodd 挖洞:洞被裁掉 → 不参与命中测试,事件穿到画布;洞外保留 → 事件被本层吃掉 = 越界不可画。
      // ⚠️ 多页必须用 path() 而不是 polygon():polygon() 只有一条子路径,挖不出第二个洞。
      // ponytail: 拦的是**起手**。从纸内起手再拖出界,指针已被 excalidraw 捕获(它监听 window),
      //   那一笔仍会越过纸边(视觉上被遮罩盖住,数据里越界)。真要一刀切,得按纸张裁剪元素包围盒 ——
      //   那是在改用户内容,没做。
      // 遮罩比画布四面各大出一整屏,洞按某一刻的画面挖好,之后跟着画面挪;挪满一屏、换了缩放或尺寸才重挖。
      const size = apiRef.current?.getAppState()
      const [W, H] = [size?.width || hostRef.current?.offsetWidth || 0, size?.height || hostRef.current?.offsetHeight || 0]
      let at = matteAt.current
      if (!at || at.settings !== settings || at.range !== range || at.z !== z || at.W !== W || at.H !== H
        || Math.abs(st.scrollX - at.x) * z > W || Math.abs(st.scrollY - at.y) * z > H) {
        at = matteAt.current = { settings, range, z, W, H, x: st.scrollX, y: st.scrollY }
        Object.assign(matte.style, { left: `${-W}px`, top: `${-H}px`, width: `${3 * W}px`, height: `${3 * H}px`, willChange: 'transform' })
        const path = holes.map(({ l, t, w, h }) => `M${(l + W).toFixed(2)} ${(t + H).toFixed(2)}h${w.toFixed(2)}v${h.toFixed(2)}h${(-w).toFixed(2)}Z`).join(' ')
        matte.style.clipPath = `path(evenodd,"M0 0H${3 * W}V${3 * H}H0Z ${path}")`
      }
      matte.style.transform = `translate(${(st.scrollX - at.x) * z}px, ${(st.scrollY - at.y) * z}px)`
    },
    [settings, range],
  )

  /** 页带四周的留空(见 Pads)。量 DOM 要强制排版,滚动时每帧都来一次太贵:只在尺寸和界面形态变了时重量。 */
  const pads = useRef<Pads>({ top: 0, right: 0, bottom: 0, left: 0 })
  /** 纸张白板的缩小下限。磁贴和嵌入卡要整张适配,不设。 */
  const minZoom = useRef(0)
  const measurePads = useCallback((size?: CanvasRect) => {
    const host = hostRef.current
    if (!api || !host?.offsetWidth) return
    const st = size ?? api.getAppState()
    if (paged) placePill(host) // 先摆好再量:页码岛自己也算被盖住的那一截
    const { top, bottom } = covered(host, st)
    const band = preview || viewMode || paged ? 0 : ADD_BAND // 只读和笔记本里没有「新建页面」
    const side = pageSide(st.width)
    const [t, b] = [(top ?? 0) + 8, (bottom ?? 0) + 8]
    pads.current = settings.flow === 'h' ? { top: t, bottom: b, left: Math.max(side, band), right: Math.max(side, band) } : { top: t + band, bottom: b + band, left: side, right: side }
    minZoom.current = preview || embed ? 0 : pageZooms(settings, st, pads.current)?.page ?? 0
  }, [api, settings, preview, viewMode, embed, paged])

  /** 正在把画面滑到某处(回弹、滑到新页)。按下或滚轮随时打断。 */
  const glide = useRef(0)
  const stopGlide = useCallback(() => {
    cancelAnimationFrame(glide.current)
    glide.current = 0
  }, [])
  useEffect(() => stopGlide, [stopGlide])
  const glideTo = useCallback(
    (to: Camera, { ms = GLIDE_MS, done }: { ms?: number; done?: () => void } = {}) => {
      if (!api) return
      stopGlide()
      const put = (c: Camera): void => api.updateScene({
        appState: { scrollX: c.scrollX, scrollY: c.scrollY, zoom: { value: c.zoom as AppState['zoom']['value'] } },
        captureUpdate: CaptureUpdateAction.NEVER,
      })
      if (reducedMotion()) {
        put(to)
        // 引擎下一拍才换上这份画面
        if (done) glide.current = requestAnimationFrame(() => { glide.current = 0; done() })
        return
      }
      const st = api.getAppState()
      const from = { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }
      let start = 0
      const step = (now: number): void => {
        start ||= now
        const p = Math.min(1, (now - start) / ms)
        const e = 1 - (1 - p) ** 3
        glide.current = p < 1 ? requestAnimationFrame(step) : 0
        put(p < 1 ? { scrollX: from.scrollX + (to.scrollX - from.scrollX) * e, scrollY: from.scrollY + (to.scrollY - from.scrollY) * e, zoom: from.zoom + (to.zoom - from.zoom) * e } : to)
        if (p >= 1) done?.()
      }
      glide.current = requestAnimationFrame(step)
    },
    [api, stopGlide],
  )

  /** 手指划完松开:画面接着滑一段,越来越慢;到纸边停住。碰一下、滚一下滚轮就停(takeOver)。 */
  const swipe = useRef(trackSwipe())
  const fling = useCallback((): void => {
    const now = performance.now()
    const lifted = swipe.current.lift(now)
    if (!api || !lifted || goPage.current !== null || bookHandle.current || reducedMotion()) return
    const { width, height } = api.getAppState()
    const clamp = (c: Camera): Camera => clampViewport(settings, { ...c, width, height }, bounds.current, { pads: pads.current, minZoom: minZoom.current }) ?? c
    let last = now
    let at: Camera = { scrollX: api.getAppState().scrollX, scrollY: api.getAppState().scrollY, zoom: api.getAppState().zoom.value }
    let v = freeSpeed(at, lifted, clamp)
    if (!v) return // 拖出了纸边:照 clampView 的动画弹回去
    stopGlide() // 横着偏了一点的弹回由下面一起做,竖着接着滑
    const step = (t: number): void => {
      const st = api.getAppState()
      if (st.width !== width || st.height !== height || st.zoom.value !== at.zoom) { glide.current = 0; return } // 转了屏、按键缩放:这一程作废
      const next = flingStep(at, v!, t - last, clamp)
      last = Math.max(last, t)
      at = next.at
      v = next.v
      glide.current = v ? requestAnimationFrame(step) : 0
      api.updateScene({ appState: { scrollX: at.scrollX, scrollY: at.scrollY }, captureUpdate: CaptureUpdateAction.NEVER })
    }
    glide.current = requestAnimationFrame(step)
  }, [api, settings, stopGlide])
  const flingRef = useRef(fling)
  flingRef.current = fling

  /** 按下时记住缩放和页尾回弹的剩余距离。鼠标和笔不参与拖页。 */
  const finger = useRef<{ zoom: number; pullStart: number | null } | null>(null)
  /** 还按在屏幕上的手指。不能只看 cursorButton:手指刚按下时引擎还会报一两次「没按着」。 */
  const touches = useRef(new Set<number>())
  /** 手指把页带尾巴拖出去了多远(见 PULL_ADD);按钮的字跟着换。 */
  const pull = useRef(0)
  const [pullHint, setPullHint] = useState<'pull' | 'release' | null>(null)
  const canAdd = !preview && !viewMode && !paged && !!settings.paper
  /** 能不能拖过末尾来加页。末页还空着就不加:连着快划到底时,每划一下都会多出一张空白页。 */
  const canPull = canAdd && floor.max >= range.max

  /** 加完页滑过去:页数要等宿主存完设置才变,先记着去哪一页。 */
  const goPage = useRef<number | null>(null)
  const goTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(goTimer.current), [])
  /** 用户自己动了画面:不再滑,也不再等着去新页。 */
  const takeOver = useCallback(() => {
    if (bookHandle.current?.busy()) return
    stopGlide()
    window.clearTimeout(goTimer.current)
    goPage.current = null
  }, [stopGlide])
  const addPage = useCallback((end: 'before' | 'after') => {
    // 从此刻显示的页数往外加,不从设置里那个数加:内容可能早就占到更后面的页了
    const page = end === 'after' ? range.max + 1 : range.min - 1
    goPage.current = page
    window.clearTimeout(goTimer.current)
    goTimer.current = window.setTimeout(() => {
      // 宿主没存成(只读、写盘失败):不再等,把画面放回页带里
      goPage.current = null
      if (api) clampRef.current(api.getAppState())
    }, 3000)
    onSettings(end === 'after' ? { pageLast: page } : { pageFirst: page })
  }, [api, range, onSettings])

  /** 纸张硬边界:算在 geometry.clampViewport(纯函数),这里只负责下发。
   *  返回**钳制后**的视口(没越界就原样返回),调用方拿它去排层。
   *  ⚠️ 必须**同步**下发,不许等下一帧:等一帧 = 越界的那一帧真的画出去了,贴着纸边推的时候
   *     就是一路「推出去→弹回来」的闪烁拖影。同理层也得用钳制后的值排,否则层自己先漂出去。
   *     只有手指松开那一下例外:手指拖动时没有顶住,已经在界外了,用动画弹回来。 */
  const clampView = useCallback(
    (view: { scrollX: number; scrollY: number; zoom: AppState['zoom'] }, resize?: CanvasRect) => {
      if (!api || clamping.current || glide.current || goPage.current !== null) return view // 正在下发或正要滑去新页,别自激
      const held = bookHandle.current?.hold(view)
      if (held) {
        if (held.zoom !== view.zoom.value || Math.abs(held.scrollX - view.scrollX) + Math.abs(held.scrollY - view.scrollY) > 1e-3) {
          clamping.current = true
          try {
            api.updateScene({ appState: { scrollX: held.scrollX, scrollY: held.scrollY }, captureUpdate: CaptureUpdateAction.NEVER })
          } finally {
            clamping.current = false
          }
        }
        return { scrollX: held.scrollX, scrollY: held.scrollY, zoom: view.zoom }
      }
      const st = api.getAppState()
      const camera = { scrollX: view.scrollX, scrollY: view.scrollY, zoom: view.zoom.value }
      // 跟着 Agent 画的画面要装得下它这一轮画的所有页,不设缩小下限;用户自己一动就恢复
      const turn = agentView.current
      // 纠偏过的画面下一拍才提交,中间引擎还会再报一次纠偏前的(asked)
      const following = !!turn?.camera && (sameCamera(turn.camera, camera) || (!!asked.current && sameCamera(asked.current, camera)))
      const { width, height } = resize ?? st
      const next = clampViewport(settings, { ...camera, width, height }, pendingPaperBounds.current ?? bounds.current, { pads: pads.current, minZoom: following ? 0 : minZoom.current })
      // ⚠️ 按着鼠标时绝不纠偏:excalidraw 是按**当下的** scrollX/zoom 把指针换算成场景坐标的,
      //    半途改视口 = 正在画的那一笔从光标底下滑开(表现就是「光标和实际作用位置偏移」)。
      //    松手后 cursorButton 翻回 up 会再来一次事件,那时补纠。
      const down = st.cursorButton === 'down' || touches.current.size > 0
      const touch = finger.current
      // 只接受从页尾起手的单指拖动。捏合和从页带中间一路划到底都不加页。
      if (!canPull || touch?.pullStart == null || Math.abs(camera.zoom - touch.zoom) >= 1e-3) pull.current = 0
      else if (down) pull.current = pullPastEnd(settings, camera, next, touch.pullStart)
      if (down) {
        setPullHint(pull.current >= PULL_ADD ? 'release' : pull.current > 8 ? 'pull' : null)
        return view
      }
      const add = pull.current >= PULL_ADD
      pull.current = 0
      setPullHint(null)
      finger.current = null
      if (add) {
        addPage('after')
        return view
      }
      if (!next) return view
      // The engine commits updateScene later. Only follow corrections to our own camera, never a user's pan.
      if (following && turn) {
        asked.current = camera
        agentView.current = { ...turn, camera: next } as AgentViewState
      }
      if (touch) {
        glideTo(next)
        return view
      }
      const corrected = { scrollX: next.scrollX, scrollY: next.scrollY, zoom: { value: next.zoom as AppState['zoom']['value'] } }
      const captureUpdate = CaptureUpdateAction.NEVER // 视口纠偏不进 undo 栈
      clamping.current = true
      try {
        // 只有改宽且确实需要纠偏时，才在浏览器绘制前一起提交画布和纸张的新位置。
        if (resize) flushSync(() => api.updateScene({ appState: { ...resize, ...corrected }, captureUpdate }))
        else api.updateScene({ appState: corrected, captureUpdate })
      } finally {
        clamping.current = false
      }
      return corrected
    },
    [api, settings, canPull, addPage, glideTo],
  )
  const selectionFree = useCallback((): boolean => {
    const st = api?.getAppState()
    return !!st && !Object.keys(st.selectedElementIds).length && !st.editingTextElement && !st.newElement && !st.openPopup && !st.openMenu
  }, [api])
  // ── 放大书写(只在笔记本里)──
  /** null = 关着。`from` = 从上一页带过来的位置。 */
  const [zoomWrite, setZoomWrite] = useState<{ from: ZoomStart | null } | null>(() => {
    const from = paged && initialViewport ? zoomCarry.get(initialViewport as BookView) : undefined
    return from ? { from } : null
  })
  const padWriting = useRef(false)
  const zoomRegion = useRef<ZoomRegion | null>(null)
  const zoomFrame = useRef<HTMLDivElement | null>(null)
  const zoomHand = useRef<ZoomHand | null>(null)
  /** 写满了去下一页:那边从页头写起,不是从此刻的位置。 */
  const zoomFull = useRef(false)
  const locked = useCallback(() => padWriting.current, [])
  const leaving = useCallback(() => {
    const full = zoomFull.current
    return (view: BookView): void => {
      if (api) toolCarry.set(view, () => ({ st: api.getAppState(), pen: { ...penState.current }, group: { ...groupState.current } }))
      const r = zoomRegion.current
      if (r) zoomCarry.set(view, full ? 'home' : { x: r.x, y: r.y })
    }
  }, [api])
  const onLeave = useCallback((view: BookView) => leaving()(view), [leaving])
  // 只用一次:宿主拿同一个画面对象再挂这一页时,面板不自己打开
  useEffect(() => { if (initialViewport) zoomCarry.delete(initialViewport as BookView) }, [initialViewport])
  const placeZoomFrame = useCallback((st: Pick<AppState, 'scrollX' | 'scrollY' | 'zoom'>) => {
    const [el, r, z] = [zoomFrame.current, zoomRegion.current, st.zoom.value]
    if (el && r) Object.assign(el.style, { left: `${(r.x + st.scrollX) * z}px`, top: `${(r.y + st.scrollY) * z}px`, width: `${r.w * z}px`, height: `${r.h * z}px` })
  }, [])
  zoomPlace.current = placeZoomFrame
  const onRegion = useCallback((r: ZoomRegion) => {
    zoomRegion.current = r
    if (api) placeZoomFrame(api.getAppState())
  }, [api, placeZoomFrame])
  const revealing = useRef(0)
  useEffect(() => () => cancelAnimationFrame(revealing.current), [])
  const reveal = useCallback((r: ZoomRegion, fit: boolean, tries = 30) => {
    cancelAnimationFrame(revealing.current)
    const host = hostRef.current
    if (!api || !host || !zoomRegion.current || bookHandle.current?.busy()) return
    const st = api.getAppState()
    // 面板刚开时引擎还不知道画布变矮了:等它的尺寸跟上,不然算出来的位置在底栏下面
    // 新的一页要等它自己的画面摆好,拖页弹回来的要等它停住
    const canvas = host.querySelector<HTMLElement>('.excalidraw')
    if (tries > 0 && ((canvas && Math.abs(canvas.clientHeight - st.height) > 1) || fitState.current !== 'done' || bookHandle.current?.moving())) {
      revealing.current = requestAnimationFrame(() => reveal(r, fit, tries - 1))
      return
    }
    measurePads()
    const p = pads.current
    const page = paperSize(settings)
    const z = fit ? pageZooms(settings, st, p)?.width ?? st.zoom.value : st.zoom.value
    const [top, foot] = [(r.y + st.scrollY) * z, (r.y + r.h + st.scrollY) * z]
    const want = foot > st.height - p.bottom ? (st.height - p.bottom) / z - r.y - r.h : top < p.top ? p.top / z - r.y : st.scrollY
    const [left, right] = [(r.x + st.scrollX) * z, (r.x + r.w + st.scrollX) * z]
    const across = right > st.width && left > 0 ? Math.max(st.width / z - r.x - r.w, -r.x) : left < 0 ? -r.x : st.scrollX
    const to = { zoom: z, scrollX: fit && page ? (st.width / z - page.w) / 2 : across, scrollY: want }
    const at = clampViewport(settings, { ...to, width: st.width, height: st.height }, null, { pads: p, minZoom: minZoom.current }) ?? to
    if (sameCamera({ scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value }, at)) return
    glideTo(at)
  }, [api, glideTo, measurePads, settings])
  const nextPage = useCallback(() => {
    const b = bookRef.current
    if (!b) return
    zoomFull.current = true
    bookHandle.current?.turn(b.index >= b.count - 1 ? 'add' : 1)
    zoomFull.current = false
  }, [])
  // 整块画布卸载:放大书写里没并完的一笔在引擎销毁之前收进来。引擎这时已经不再报改动,自己交给宿主
  const lastInk = useRef<() => void>(() => {})
  lastInk.current = () => {
    stripPlace.current?.flush()
    if (!api || !zoomHand.current?.finish()) return
    const [els, st, files] = [api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles()]
    onSceneChange(() => serializeAsJSON(els, st, files, 'local'), false)
  }
  useLayoutEffect(() => () => lastInk.current(), [])
  const turnFromPad = useCallback((to: -1 | 1) => bookHandle.current?.turn(to), [])
  const turningNow = useCallback(() => !!bookHandle.current?.busy(), [])
  const closeZoom = useCallback(() => {
    zoomRegion.current = null
    cancelAnimationFrame(revealing.current)
    setZoomWrite(null)
    hostRef.current?.querySelector<HTMLElement>('.excalidraw')?.focus({ preventScroll: true })
  }, [])
  const vertical = !!book?.strip
  const side = useBook({ api, hostRef, root, settings, book: vertical ? undefined : book, pads, minZoom, glideTo, putInk, selectionFree, isTyping: isTextEntry, locked, onLeave })
  const reportRest = useCallback((c: Camera) => onViewportChange?.({ x: c.scrollX, y: c.scrollY, z: c.zoom, fit: 1 }), [onViewportChange])
  const strip = useStrip({ api, hostRef, root, inkHost, canWrite: !viewMode && !preview, theme, langCode, settings, book, pads, glideTo, putInk, isTyping: isTextEntry, locked, leaving, onRest: reportRest })
  const { faces, pill } = vertical ? strip : side
  const inkLayer = vertical ? strip.ink : null
  bookHandle.current = !paged ? null : vertical ? strip.handle : side.handle
  sidePress.current = paged && !vertical ? side.handle.press : null
  stripPress.current = vertical ? strip.handle.press : null
  stripPlace.current = vertical ? strip.handle : null
  stripStart.current = strip.handle.start
  const clampRef = useRef(clampView)
  clampRef.current = clampView
  useEffect(() => {
    if (!api) return
    let frame = 0
    const up = (e: PointerEvent): void => {
      if (!touches.current.delete(e.pointerId) || touches.current.size) return
      // 引擎处理完这次抬起再收尾:它不一定还会报一次视口
      // 手指停住的时刻按抬起算,别把等的这一帧也算进去
      frame = requestAnimationFrame(() => {
        if (touches.current.size) return
        clampRef.current(api.getAppState())
        flingRef.current()
      })
    }
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [api])

  // 新页有了:滑到它的页头
  useEffect(() => {
    const page = goPage.current
    if (page === null || !api || page < range.min || page > range.max) return
    goPage.current = null
    window.clearTimeout(goTimer.current)
    const r = pageRect(settings, page)
    const st = api.getAppState()
    if (!r) return
    const z = st.zoom.value
    const h = settings.flow === 'h'
    const to = { scrollX: h ? pads.current.left / z - r.x : st.scrollX, scrollY: h ? st.scrollY : pads.current.top / z - r.y, zoom: z }
    glideTo(clampViewport(settings, { ...to, width: st.width, height: st.height }, bounds.current, { pads: pads.current, minZoom: minZoom.current }) ?? to)
  }, [api, range, settings, glideTo])

  const syncRange = useCallback(
    (els: readonly { x: number; y: number; width?: number; height?: number; isDeleted?: boolean }[]) => {
      // 笔记本的一个文件只对应一页。无限画布没有页边。
      if (paged || !settings.paper) {
        if (!bounds.current) return
        bounds.current = null
      } else {
        bounds.current = elementBounds(els)
      }
      const next = pageRange({ ...settings, pageFirst: 0, pageLast: 0 }, bounds.current)
      setFloor(cur => cur.min === next.min && cur.max === next.max ? cur : next)
    },
    [paged, settings],
  )

  /** 上下滚动里来接手的画布:等旧画布停住,收下写在这一页图上的笔,摆成它此刻的画面,画出来以后再看一眼它没有又动,才换上来。 */
  const takeStrip = useCallback((a: ExcalidrawImperativeAPI, carry: StripCarry, held: (() => HeldTools) | undefined) => {
    const began = performance.now()
    let drawn: BookView | null = null
    let given: Partial<AppState> & Record<string, unknown> | null = null
    /** 旧画布手里拿着什么,这里就拿着什么。返回 false = 和上次看的一样。 */
    const pick = (): boolean => {
      if (!held) return false
      const { st, pen, group } = held()
      const { type, locked } = st.activeTool
      const next: Record<string, unknown> = { ...heldTools(st), type, locked }
      if (given && Object.keys(next).every((k) => given![k] === next[k])) return false
      given = next
      penState.current = pen
      groupState.current = group
      previousTools.current = null // 不是在这一页上改的,不用报给宿主
      flushSync(() => {
        a.updateScene({ appState: heldTools(st) as Pick<AppState, keyof AppState>, captureUpdate: CaptureUpdateAction.NEVER })
        if (type !== 'custom' && type !== 'image') a.setActiveTool({ type, locked })
      })
      return true
    }
    const step = (): void => {
      const strip = stripPlace.current
      if (!alive.current || !strip || carry.dead) return
      const again = (): void => {
        drawn = null
        requestAnimationFrame(step)
      }
      if (carry.busy()) return again()
      const strokes = strip.take(carry)
      for (const e of strokes) {
        const all = a.getSceneElementsIncludingDeleted()
        if (all.some((o) => o.id === e.id)) continue
        const low = !!(e.customData?.strokeOptions as { highlighter?: boolean } | undefined)?.highlighter // 荧光笔引擎放在最底下
        // 一笔一条撤销记录
        flushSync(() => a.updateScene({ elements: low ? [e, ...all] : [...all, e], captureUpdate: CaptureUpdateAction.IMMEDIATELY }))
      }
      // 换上来以后离开的那一页就只剩图了:图还没跟上刚写的,那一笔会不见一会儿
      if (strip.stale(carry.from) && performance.now() - began < STALE_MS) return again()
      const to = carry.view()
      if (!pick() && !strokes.length && drawn && drawn.x === to.x && drawn.y === to.y && drawn.z === to.z) {
        measurePads() // 刚挂上时量的不能信:手机的顶栏会先冒出来一下再收掉
        strip.start()
        return bookRef.current?.onReady?.()
      }
      drawn = to
      flushSync(() => a.updateScene({ appState: { scrollX: to.x, scrollY: to.y, zoom: { value: to.z as AppState['zoom']['value'] } }, captureUpdate: CaptureUpdateAction.NEVER }))
      requestAnimationFrame(() => requestAnimationFrame(step))
    }
    requestAnimationFrame(step)
  }, [measurePads])
  // 睡着的画布(只为撤销历史留着):醒来和新挂上的走同一条路
  const slept = useRef(false)
  const asleep = !!book?.asleep
  const wakeAt = book?.view ?? null
  useLayoutEffect(() => {
    const strip = stripPlace.current
    if (!api) return
    if (asleep) {
      slept.current = true
      setZoomWrite(null)
      strip?.sleep()
      api.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {} }, captureUpdate: CaptureUpdateAction.NEVER })
      return
    }
    if (!slept.current) return
    slept.current = false
    measurePads()
    const from = wakeAt ? zoomCarry.get(wakeAt) : undefined
    if (wakeAt) zoomCarry.delete(wakeAt)
    if (from) setZoomWrite({ from })
    const carry = wakeAt ? stripCarry.get(wakeAt) : undefined
    if (carry && strip) return takeStrip(api, carry, toolCarry.get(wakeAt!))
    const at = wakeAt ? { scrollX: wakeAt.x, scrollY: wakeAt.y, zoom: wakeAt.z } : strip?.home(api.getAppState().zoom.value)
    if (at) api.updateScene({ appState: { scrollX: at.scrollX, scrollY: at.scrollY, zoom: { value: at.zoom as AppState['zoom']['value'] } }, captureUpdate: CaptureUpdateAction.NEVER })
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!alive.current || slept.current) return
      strip?.start()
      bookRef.current?.onReady?.()
    }))
  }, [api, asleep, wakeAt, measurePads, takeStrip])

  /** Restore only after content and real host dimensions are ready. A Space switch remounts this
   * canvas; fitting on every mount discarded the user's camera. New boards use 100%, with distant
   * content centered so opening an imported drawing doesn't present an empty origin. */
  const fitState = useRef<'loading' | 'pending' | 'done'>('loading')
  const tryFit = useCallback(
    (a: ExcalidrawImperativeAPI) => {
      const host = hostRef.current
      if (fitState.current !== 'pending' || !host?.offsetWidth || !host.offsetHeight) return
      const st = a.getAppState()
      fitState.current = 'done'
      const els = a.getSceneElements()
      const b = paged ? null : elementBounds(els)
      const [minX, minY, maxX, maxY] = getCommonBounds(els)
      const page = pageRect(settings, pageRange(settings, b).min)
      // Desk 磁贴要整张(纸张模式也不止第一页),按全部内容适配。
      // 嵌入外壳挂载那一刻同样适配一次(从预览卡切过来画面不跳);之后不像 preview 那样反复重适配(下面那条 effect 只认 preview)。
      const carry = initialViewport ? stripCarry.get(initialViewport as BookView) : undefined
      if (carry) takeStrip(a, carry, toolCarry.get(initialViewport as BookView))
      else if (paged) requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!alive.current) return
        stripStart.current() // 左右翻的也要记下:半路可能切成上下滚动
        bookRef.current?.onReady?.()
      }))
      if (preview || embed) {
        if (els.length) fitInsets(a, host, st, !embed)
        return
      }
      measurePads()
      const imported = (initialData as ExcalidrawInitialDataState).appState
      const importedZoom = imported?.zoom?.value
      const remembered = initialViewport ?? (importedZoom && Number.isFinite(importedZoom)
        ? { x: imported?.scrollX ?? 0, y: imported?.scrollY ?? 0, z: clampNum(importedZoom, 0.1, 30) } : null)
      // 没有上次的位置:纸张按页宽打开(不放大过 100%),页头露在工具岛下面。
      // 没带 fit 记号的 100% 是按 100% 打开的版本自动记下的,不是用户放大的:比页宽大就也按页宽打开,看到的还是那一段。
      const wide = page ? pageZooms(settings, st, pads.current)?.width ?? 1 : 1
      const stale = !!remembered && page && wide < 1 && remembered.z === 1 && !(initialViewport?.fit)
      const zoom = stale ? wide : remembered?.z ?? wide
      const v = { scrollX: remembered?.x ?? (page ? (st.width / zoom - page.w) / 2 - page.x : b ? st.width / 2 - (minX + maxX) / 2 : 0),
        scrollY: stale ? remembered.y + (st.height / zoom - st.height) / 2 : remembered?.y ?? (page ? (pads.current.top - (viewMode || paged ? 0 : ADD_BAND)) / zoom - page.y : b ? st.height / 2 - (minY + maxY) / 2 : 0), zoom, width: st.width, height: st.height }
      const c = (remembered ? stripPlace.current?.clamp(v) : stripPlace.current?.home(zoom)) ?? clampViewport(settings, v, b, { pads: pads.current, minZoom: minZoom.current }) ?? v
      a.updateScene({
        appState: { scrollX: c.scrollX, scrollY: c.scrollY, zoom: { value: c.zoom as AppState['zoom']['value'] } },
        captureUpdate: CaptureUpdateAction.NEVER,
      })
    },
    [settings, initialViewport, initialData, preview, embed, viewMode, paged, measurePads, takeStrip],
  )

  // Desk 磁贴(preview):缩略图永远是整张 —— 磁贴尺寸变了、或者远端改动让内容范围变了,就重新适配一次。
  useEffect(() => {
    const host = hostRef.current
    if (!preview || !api || !host) return
    const refit = (): void => { fitState.current = 'pending'; requestAnimationFrame(() => tryFit(api)) }
    const ro = new ResizeObserver(refit)
    ro.observe(host)
    let last = ''
    const off = api.onChange((elements) => {
      const key = JSON.stringify(elementBounds(elements))
      if (key !== last) { last = key; refit() }
    })
    return () => { ro.disconnect(); off() }
  }, [preview, api, tryFit])

  /** 换尺寸 / 方向 / 排布 = **搬用户内容**:每个元素跟着它所在的那一页走(见 reflowPages)。进 undo 栈(IMMEDIATELY)。
   *  只认在这块画布上点的:别的设备改了设置,搬好的内容会随场景同步过来,这里再搬一次就错位了。
   *  asked = 已交给宿主、还没回来的改动。宿主先写盘,连着点两下会分几次回来,全部到齐才搬一次。
   *  moved = 内容已经在位(撤销 / 重做带回来的),设置回来时不用再搬。 */
  const paperAsk = useRef<{ was: PaperPatch; want: PaperPatch; moved: boolean; at: number } | null>(null)
  /** 每页现在是原来的几分之几(见 reflowPages 的 shrunk)。 */
  const shrunk = useRef<ReadonlyMap<number, number>>(new Map())
  /** 这块画布上搬过的每一次。撤销只会把元素放回去,不会动纸张设置:认出代表元素回到了搬之前的位置,就把纸也换回去。 */
  const reflows = useRef<{ was: PaperPatch; want: PaperPatch; id: string; before: Spot; after: Spot; shrunk: readonly [ReadonlyMap<number, number>, ReadonlyMap<number, number>] }[]>([])
  /** 等了 10 秒还没回来 = 宿主没存成,不再等。 */
  const openAsk = useCallback(() => {
    if (paperAsk.current && performance.now() - paperAsk.current.at > 10_000) paperAsk.current = null
    return paperAsk.current
  }, [])
  const askPaper = useCallback((patch: PaperPatch, moved: boolean) => {
    const open = openAsk()
    const was = Object.fromEntries(Object.keys(patch).map((k) => [k, settings[k as keyof PaperPatch]]))
    paperAsk.current = { was: { ...was, ...(open?.moved ? {} : open?.was) }, want: { ...open?.want, ...patch }, moved, at: performance.now() }
  }, [settings, openAsk])
  const changePaper = useCallback((patch: Partial<BoardSettings>) => {
    const paper = Object.fromEntries(PAPER_KEYS.filter((k) => k in patch).map((k) => [k, patch[k]])) as PaperPatch
    if (settings.paper && !hasPaper(settings, paper)) askPaper(paper, false)
    onSettings(patch)
  }, [settings, onSettings, askPaper])
  const seenPaper = useRef(settings)
  useEffect(() => {
    if (!api) return
    const ask = openAsk()
    const changed = !samePaper(seenPaper.current, settings)
    seenPaper.current = settings
    if (!ask || !hasPaper(settings, ask.want)) {
      if (changed && !ask) {
        // 别处换的纸,内容也是那边搬的:这里记的比例和搬动都对不上了
        shrunk.current = new Map()
        reflows.current = []
      }
      return
    }
    paperAsk.current = null
    const from = { ...settings, ...ask.was }
    if (ask.moved || !settings.paper || samePaper(from, settings)) return
    // 连同已删除的一起交回去:updateScene 是整个替换,少了删除记录,别的设备稍后同步来的旧内容会把删掉的带回来
    const els = api.getSceneElementsIncludingDeleted()
    const plan = reflowPages(from, settings, els as unknown as PageElement[], shrunk.current)
    const before = shrunk.current
    shrunk.current = plan.shrunk
    const next = els.map((el) => {
      const move = plan.moves.get(el.id)
      return move ? newElementWith(el, move as never) : el
    })
    const i = els.findIndex((el) => plan.moves.has(el.id))
    if (i < 0) return
    reflows.current.push({ was: ask.was, want: ask.want, id: els[i].id, before: spotOf(els[i]), after: spotOf(next[i]), shrunk: [before, plan.shrunk] })
    api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY })
  }, [api, settings, openAsk])
  /** 撤销 / 重做跨过了一次搬动:纸张设置跟着走。 */
  const followUndo = useCallback((elements: readonly OrderedExcalidrawElement[]) => {
    if (!reflows.current.length || openAsk()) return
    for (const r of reflows.current) {
      const back = hasPaper(settings, r.want)
      if (!back && !hasPaper(settings, r.was)) continue
      const el = elements.find((e) => e.id === r.id)
      if (!el || !sameSpot(spotOf(el), back ? r.before : r.after)) continue
      shrunk.current = r.shrunk[back ? 0 : 1]
      const patch = back ? r.was : r.want
      askPaper(patch, true)
      onSettings(patch)
      return
    }
  }, [settings, onSettings, askPaper, openAsk])

  // 改设置后画布本身没动,onChange/onScrollChange 都不会来 —— 主动重排一次(顺带算一遍页数)。
  useEffect(() => {
    if (!api || !layerHost) return
    syncRange(api.getSceneElements())
    measurePads()
    layout(clampView(api.getAppState()))
  }, [api, layerHost, layout, clampView, syncRange, measurePads, phoneUi, penBox, full, shellKind, root, book?.index, book?.count, vertical])

  // ⚠️ 端级 UI 缩放(uiZoom 的 body `zoom`)会把 excalidraw 的指针换算整个带偏:它拿
  //    getBoundingClientRect() 的值当 CSS 像素用,而 rect 已经被 zoom 缩放过 →
  //    落点误差 = 位置 × (zoom-1)/zoom(实测 zoom=1.1 时 500px 处偏 45px,且离原点越远越大)。
  //    我们自己的层用的是**未缩放的局部 px**,是对的,于是层和内容也就对不上了。
  //    修:在画布容器上反向抵消祖先的 zoom,让 excalidraw 永远跑在 zoom=1 的坐标系里。
  //    代价:白板自带 UI 不跟随 App 的界面缩放 —— 它有自己的画布缩放,可接受。
  //
  //    ⚠️⚠️ 2026-08-14:光标偏移的真凶就在这条 effect 的**触发时机**。`Element.currentCSSZoom`
  //    规范规定「元素未参与渲染时返回 1」—— 白板挂在 Dockview 面板里,如果那一刻面板是隐藏的
  //    (后台 tab / 切换动画中),读到的就是 1,补偿被跳过;而唯一的重算信号 UI_ZOOM_EVENT 只在
  //    用户**改**缩放时才发,面板露出来时没人再算一遍 → 这块画布从此一直偏。
  //    修:ResizeObserver 也当信号(元素从隐藏变可见必然过一次 resize),并且只在值真变了才写
  //    style,避免自己触发自己。补偿值同时给弹层用(见 useBoardPortalRoots)。
  const syncZoom = useCallback((): void => {
    const el = hostRef.current
    if (!el) return
    const z = cssZoomOf(el.parentElement)
    const next = Math.abs(z - 1) > 1e-6 ? String(1 / z) : ''
    if (el.style.zoom !== next) el.style.zoom = next
    setHostZoom((cur) => (cur === next ? cur : next))
  }, [])

  useEffect(() => {
    syncZoom()
    window.addEventListener(UI_ZOOM_EVENT, syncZoom)
    return () => window.removeEventListener(UI_ZOOM_EVENT, syncZoom)
  }, [syncZoom])

  useEffect(() => {
    const el = hostRef.current
    if (el && api) return keepBoardPlace(el, api)
  }, [api])

  // 画布尺寸变了(分栏拖动/窗口缩放),纸张的居中与钳制都得重算 —— 这条既不走 onChange 也不走 onScrollChange。
  useEffect(() => {
    const el = hostRef.current
    if (!el || !api || typeof ResizeObserver === 'undefined') return
    // 侧栏动画可以只裁宿主，结束时才把画布收窄。只在画布本身改宽时同步尺寸和视口，
    // 否则首帧仍按旧宽度居中，纸和笔迹都会偏向一侧。
    const paperBoard = settings.paper && !paged && !preview && !embed
    const canvas = (paged || paperBoard) && el.querySelector('.excalidraw')
    const ro = new ResizeObserver(entries => {
      syncZoom() // 从隐藏变可见的那一下:currentCSSZoom 这才有真值(见上面那条 effect 的长注释)
      if (paperBoard && canvas && fitState.current === 'done' && entries.some(e => e.target === canvas)) {
        const st = api.getAppState()
        const { width, height, left: offsetLeft, top: offsetTop } = canvas.getBoundingClientRect()
        if (width && height && width !== st.width) {
          const size = { width, height, offsetLeft, offsetTop }
          measurePads(size)
          layout(clampView(st, size))
          return
        }
      }
      measurePads()
      layout(clampView(api.getAppState()))
      // 引擎自己的 ResizeObserver 未必排在这条前面,等一帧它的 width/height 才是新的
      if (fitState.current === 'pending') requestAnimationFrame(() => tryFit(api))
    })
    ro.observe(el)
    // 放大书写的面板开关时宿主的框不变,变的是里面那块画布
    if (canvas) ro.observe(canvas)
    return () => ro.disconnect()
  }, [api, layout, clampView, syncZoom, tryFit, measurePads, paged, settings.paper, preview, embed])

  // 嵌入外壳:宿主宽度交给 CSS(--amx-embed-w),窄卡片里展开的完整工具条折行,「⋯」不会被挤出卡片(board.css 末尾)
  useEffect(() => {
    const el = hostRef.current
    if (!embed || !el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => el.style.setProperty('--amx-embed-w', `${el.clientWidth}px`))
    ro.observe(el)
    return () => { ro.disconnect(); el.style.removeProperty('--amx-embed-w') }
  }, [embed])

  // Android 宽屏原生外壳下,菜单钮 + 工具岛挪进胶囊那一排(base.css ⑦,方案 A2)。三档全按几何算,不量溢出 ——
  // 标题胶囊的宽要原生走一趟才回来,量到的总是上一拍的:
  //   · capMax = 一排按最小间距排满时标题胶囊最多占多宽(12 + 胶囊 + 8 + 菜单钮 + 8 + 工具岛 + 8 + 右胶囊 + 12 = 白板宽),
  //     报给原生封顶、长标题省略号截断。算式里没有胶囊此刻的宽,一趟就收敛。
  //   · 'off':上限不到 CAP_FLOOR → 菜单钮与工具岛退回引擎自己那一排、挪到胶囊下面,不封顶。只看上限、不看胶囊报回来的宽:
  //     原生还没报(0)或报的是被我们封过的宽,拿它比都会把 30dp 这种上限放过去,胶囊从此窄过左钮(Codex 评审 P2)。
  //     ponytail: 标题本来就短于 CAP_FLOOR、上限又落在两者之间时也退到下面(放得下也退),这条窄带不值得多一层判断。
  //   · 'gap':工具岛放主区正中会碰到菜单钮(或右胶囊)→ 改在菜单钮右缘与右胶囊左缘之间的空当里居中,不一点点地让。
  //   · 都不是:主区正中。
  // 看白板根(旋转 / 开合左栏)、工具岛(工具栏改了顺序 / 增删)、两颗胶囊的宽(capProbeRef)。
  // 白板根里净缩放恒为 1(syncZoom 反向抵消了界面缩放):视口 px = 白板里的 px = dp。
  const [capMax, setCapMax] = useState(0)
  const capProbeRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = hostRef.current
    if (!el || !api || typeof ResizeObserver === 'undefined') return
    const fit = (): void => {
      el.removeAttribute('data-cap-row')
      // 页面外壳(手机单列壳):顶上没有汉堡钮这一排要挪,胶囊也不归这里封顶 —— 宿主那边登记着页面「⋯」的行,
      // 两边同一个 where 后登记的赢、不合并,这里再登记 capLeftMax 会把那批行盖掉
      if (pageShell.current) { setCapMax(0); return }
      const top = el.closest(".mb-shell[data-native-chrome][data-wide] .mb-main > .mb-view:is([data-view='amadeus-drawing'], [data-view='amadeus-notebook'])") && el.querySelector<HTMLElement>('.App-menu_top')
      const island = top && top.querySelector<HTMLElement>(':scope > .shapes-section')
      // 菜单钮可能被外壳藏了(display:none,宽 0):当它不存在,只排工具岛
      const menu = top && top.querySelector<HTMLElement>('.main-menu-trigger')
      const w = el.getBoundingClientRect().width
      if (!top || !island || !w) { setCapMax(0); return }
      const css = getComputedStyle(el)
      const capL = Number(css.getPropertyValue('--nc-capl-w')) || 0
      const capR = Number(css.getPropertyValue('--nc-capr-w')) || 0
      const iw = island.getBoundingClientRect().width
      const mw = menu?.offsetWidth ? menu.getBoundingClientRect().width : 0
      const max = Math.floor(w - capR - iw - mw - 48)
      if (max < CAP_FLOOR) { el.dataset.capRow = 'off'; setCapMax(0); return }
      setCapMax(max)
      const menuEnd = 12 + Math.min(capL, max) + 8 + mw
      if (menuEnd + 8 > (w - iw) / 2 || (w + iw) / 2 > w - 12 - capR - 16) el.dataset.capRow = 'gap'
    }
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    const island = el.querySelector('.App-menu_top > .shapes-section')
    if (island) ro.observe(island)
    if (capProbeRef.current) ro.observe(capProbeRef.current)
    return () => { ro.disconnect(); setCapMax(0) }
  }, [api, shellKind])
  useNativeChromeExtras(capMax > 0 && shellKind !== 'page' ? { where: 'main', capLeftMax: capMax } : null)

  // 空白处右键按住拖 = 平移、没拖松开才弹引擎的画布菜单(10-24 三张画布统一,做法与边界见 rightPan.ts)
  useEffect(() => {
    const el = hostRef.current
    if (!el || !api) return
    return installBoardRightPan(el, api, rightHeld)
  }, [api])

  // 手写笔侧键(规则见 penButton.ts)
  const uiRef = useRef(ui)
  uiRef.current = ui
  useEffect(() => {
    const el = hostRef.current
    if (!el || !api || viewMode || preview) return
    return installPenButtons(el, {
      now: () => {
        const tool = api.getAppState().activeTool
        const lit = tool.type === 'freedraw' && penState.current.active === 'highlighter'
        return { id: lit ? 'highlighter' : tool.type, restore: tool.type === 'freedraw' ? (lit ? 'highlighter' : 'freedraw') : { ...tool } }
      },
      use: (id) => activateTool(id, api, toolRefs),
      back: ({ restore: to }) => {
        if (to === 'freedraw' || to === 'highlighter') activateTool(to, api, toolRefs)
        else api.setActiveTool(to as Parameters<ExcalidrawImperativeAPI['setActiveTool']>[0])
      },
      undo: () => api.history.undo(),
    }, () => !uiRef.current.view && !padWriting.current)
  }, [api, viewMode, preview, toolRefs])

  const zoomOn = canZoomWrite && !!zoomWrite
  // 切到查看模式之类:面板没了,就当关了,不把位置带去下一页,切回来也不自己打开
  useEffect(() => { if (zoomWrite && !canZoomWrite) closeZoom() }, [zoomWrite, canZoomWrite, closeZoom])
  const toggleZoom = (): void => {
    if (zoomOn) return closeZoom()
    if (api && ui.tool !== 'freedraw' && ui.tool !== 'eraser') activateTool('freedraw', api, toolRefs)
    setZoomWrite({ from: null })
  }
  const zoomButton = canZoomWrite && (
    <button type="button" className="amx-tool" data-zoomwrite="" data-on={zoomOn || undefined} aria-pressed={zoomOn} title={t('xuanbook.zoom')} aria-label={t('xuanbook.zoom')} onClick={toggleZoom}>
      <ScanText size={phoneUi ? 18 : 17} />
    </button>
  )

  return (
    // data-nc-caps:Android 原生外壳往这里写两颗顶部胶囊的宽(mobile/src/nativeChrome.ts),宽屏时白板顶上那一排要绕开它们(base.css)。
    // data-touch-hint:提示条此刻是「怎么平移画布」、而手上不是鼠标 → 换成触屏说法(amadeus-host.css)。
    <div
      className="amx-boardhost" ref={hostRef} data-full={full || undefined} data-preview={preview || undefined} data-nc-caps="" data-hint={hint || undefined}
      data-chrome={embed ? 'embed' : undefined}
      data-shell={shellKind ?? undefined}
      data-ink={showInk && ui.tool === 'freedraw' || undefined}
      data-phone={phoneUi || undefined}
      data-draws={!viewMode && !['selection', 'lasso', 'hand'].includes(ui.tool) || undefined}
      data-penbox={penBox || undefined}
      data-zoomwrite={zoomOn || undefined}
      data-touch-hint={ui.idle && !mouse ? '' : undefined}
      style={{ '--amx-hint-pan': JSON.stringify(t('excalicanvas.panHintTouch')) } as React.CSSProperties}
      onFocusCapture={(e) => { boardFocus.current = e.target }}
      onBlurCapture={() => { boardFocus.current = null }}
      data-paper={settings.paper ? '' : undefined}
      data-strip={vertical ? '' : undefined}
      onPointerDownCapture={(e) => {
        if (e.pointerType === 'pen') notePen()
        if ((e.target as Element).closest('.amx-zw')) return // 放大书写的格子自己收
        if (padWriting.current) return e.stopPropagation() // 格子里正写着一笔:搁在页上的手不算数
        const m = e.pointerType === 'mouse'
        if (m !== mouse) setMouse(m)
        takeOver()
        if (stripPress.current?.(e.nativeEvent)) return e.stopPropagation()
        if (e.pointerType !== 'pen') sidePress.current?.(e, !e.isPrimary)
        if (e.isPrimary) {
          const st = e.pointerType === 'touch' ? api?.getAppState() : null
          const at = st && { scrollX: st.scrollX, scrollY: st.scrollY, zoom: st.zoom.value, width: st.width, height: st.height }
          finger.current = at ? { zoom: at.zoom, pullStart: pagePullStart(settings, at, bounds.current, { pads: pads.current, minZoom: minZoom.current }) } : null
          pull.current = 0
          touches.current.clear() // 主触点按下 = 屏幕上没有别的手指,抬起事件丢了的一并清掉
        } else if (finger.current) {
          finger.current = { ...finger.current, pullStart: null } // 两指平移不算拖页
        }
        if (e.pointerType === 'touch') {
          touches.current.add(e.pointerId)
          swipe.current.reset()
        }
      }}
      onWheelCapture={(e) => { if (!(e.target as Element).closest('.amx-zw')) takeOver() }}
    >
      <Excalidraw
        onExcalidrawAPI={setApi}
        onContextMenu={agentContextMenu(onSendToAgent)}
        initialData={seed.data}
        theme={theme}
        langCode={langCode}
        // ⚠️ 只在分享页传 true,其余传 undefined:prop 一旦有值(哪怕 false)就是受控,引擎的「查看模式」
        //    动作(Option+R / 右键菜单)predicate 要求 `typeof props.viewModeEnabled === 'undefined'`,整个失效。
        viewModeEnabled={viewMode || undefined}
        onInitialize={(a) => {
          setInitializedApi(a)
          // Excalidraw intentionally falls back to selection for an imported eraser.
          if (!viewMode && seed.tool === 'eraser') a.setActiveTool({ type: 'eraser', locked: seed.locked })
          fitState.current = 'pending'
          requestAnimationFrame(() => tryFit(a))
        }}
        // serializeAsJSON 出的正是 .excalidraw 的规范形状({type,version,source,elements,appState,files}),
        // 且自带 appState 裁剪(去掉 collaborators/选中态等瞬时字段)—— 别自己拼,拼不全也裁不干净。
        // 顺带一提:裁剪把 scrollX/zoom 也剪掉了,所以视口纠偏不会额外触发写盘。
        // ⚠️ onChange **只在场景(元素)变化时**来,平移/缩放一律不触发 —— 视口的活儿必须挂
        //    onScrollChange,否则一整趟平移里画布重画几十次而我们的层纹丝不动,内容就从纸和网格
        //    底下滑走(实测:25 次重画 / 0 次层更新)。这里保留一份是给 scrollToContent 之类
        //    「场景变了顺带动视口」的路径兜底,重复调用是幂等的。
        // 素材库面板(外壳 B + D)读的是这一份:每块画布一份,不落盘
        onLibraryChange={feed.set as never}
        onScrollChange={(scrollX, scrollY, zoom) => {
          if (touches.current.size) swipe.current.moved({ scrollX, scrollY, zoom: zoom.value }, performance.now())
          const v = clampView({ scrollX, scrollY, zoom })
          layout(v)
          if (!stripPress.current && fitState.current === 'done' && hostRef.current?.isConnected && hostRef.current.offsetWidth) onViewportChange?.({ x: v.scrollX, y: v.scrollY, z: v.zoom.value, ...(settings.paper ? { fit: 1 } : {}) })
        }}
        onChange={(elements, appState, files) => {
          // 引擎自己的帮助框(? 键 / 欢迎页提示)一律改开应用画的快捷键表(7.4);它那份带上游外链,CSS 也藏着(excalidrawTheme.css)。
          if (appState.openDialog?.name === 'help') {
            api?.updateScene({ appState: { openDialog: null }, captureUpdate: CaptureUpdateAction.NEVER })
            setKeysOpen(true)
          }
          syncRange(elements)
          followUndo(elements)
          setPaperBg(appState.viewBackgroundColor === PAPER_BACKGROUND)
          const v = clampView(appState)
          pendingPaperBounds.current = null
          layout(v, appState.newElement?.type === 'freedraw' ? appState.newElement.id : undefined)
          if (!stripPress.current && fitState.current === 'done' && hostRef.current?.isConnected && hostRef.current.offsetWidth) onViewportChange?.({ x: v.scrollX, y: v.scrollY, z: v.zoom.value, ...(settings.paper ? { fit: 1 } : {}) })
          // 自建工具栏/面板是 portal 出去的,拿不到引擎的 React 数据流 —— 这里回捞那一小片。
          // 只比对三个字段,画一笔的过程中不会有一次重渲(理由见 boardUi.ts)。
          const so = appState.currentStrokeOptions
          grid.onAppState(appState)
          const next: BoardUi = {
            tool: appState.activeTool.type,
            locked: !!appState.activeTool.locked,
            snapshot: (appState.resetCustomPen as ObsidianResetCustomPenState | null) ?? null,
            capRound: so ? !!so.options?.start?.cap : null,
            grid: appState.gridModeEnabled,
            gridSize: appState.gridSize,
            gridStep: appState.gridStep,
            snap: appState.objectsSnapModeEnabled,
            view: appState.viewModeEnabled,
            zen: appState.zenModeEnabled,
            pen: appState.penMode,
            penDetected: appState.penDetected,
            idle: appState.activeTool.type === 'selection' && !appState.selectionElement && !appState.editingTextElement
              && !appState.croppingElementId && !appState.searchMatches?.matches.length
              && !Object.values(appState.selectedElementIds).some(Boolean),
          }
          setUi((cur) => (sameBoardUi(cur, next) ? cur : next))
          if (!viewMode) {
            // 按住侧键时手里的工具是临时的,不替这份文件记下
            const nextTools = penButtonHeld() && previousTools.current ? previousTools.current : captureFileTools(appState, penState.current, groupState.current)
            if (previousTools.current) {
              const tools = changedFileTools(previousTools.current, nextTools)
              if (Object.keys(tools).length) onSettings({ tools })
            }
            previousTools.current = nextTools
            const inProgress = appState.cursorButton === 'down' || appState.newElement?.type === 'freedraw'
            // Apart from the elements the file keeps some canvas settings and the images. No gesture changes those, and the
            // lift compares them.
            const rest = (): string => serializeAsJSON([], appState, {}, 'local') + Object.values(files).map(f => `${f.id}:${f.version ?? 0}`).join()
            sceneEmitter.change(elementsSignature(elements), rest, inProgress,
              busy => onSceneChange(() => { sceneRead(); return serializeAsJSON(elements, appState, files, 'local') }, busy))
          }
        }}
      >
        {/* 自带菜单从 0.18.1 的 DefaultMainMenu 删减:去掉 Socials 与帮助(上游外链);打开 / 保存到 / 重置画布也去掉 ——
            白板就是库里的一个文件,打开 / 另存 / 删除走 Forsion 的文件管理(走查续七 7.6;「保存到…」就是 Export 那项)。
            末尾接上本 App 的纸张/网格面板 —— 用户要它跟「画布背景」在同一处。 */}
        <MainMenu>
          <MainMenu.DefaultItems.SaveAsImage />
          {/* 外壳菜单(宿主头行「⋯」开的):加「复制为 PNG」(引擎 copyAsPng,底色同导出,见 paper.ts) */}
          {shellUi && (
            <MainMenu.Item icon={<ClipboardCopy size={16} />} onSelect={() => api && runAfterMenuCloses(api, 'copyAsPng', () => alive.current)} data-board-copypng>
              {t('excalicanvas.copyPng')}
            </MainMenu.Item>
          )}
          <MainMenu.DefaultItems.SearchMenu />
          {!phone && (
            <MainMenu.Item icon={<Keyboard size={16} />} shortcut="?" onSelect={() => setKeysOpen(true)} data-board-keys>
              {t('boardkeys.title')}
            </MainMenu.Item>
          )}
          {menuRows?.map(({ id, label, icon: Icon, on, run }) => (
            <MainMenu.Item key={id} icon={Icon && <Icon size={16} />} selected={on} onSelect={() => run()} data-host-row={id}>{label}</MainMenu.Item>
          ))}
          <MainMenu.Separator />
          {/* 主题由 App 统一下发(theme prop),这里只要那颗切换按钮,不开 fork 的「跟随系统」档 */}
          {/* 手机档没有底部视图岛的位置(引擎的手机工具栏占着),三个开关进这里;禅模式引擎本就不给手机 */}
          {phone && !viewMode && (
            <>
              <MainMenu.Item icon={<Grid3x3 size={16} />} selected={grid.model.on} onSelect={() => grid.set({ on: !grid.model.on })}>
                {t('boardview.grid')}
              </MainMenu.Item>
              <MainMenu.Item icon={<Magnet size={16} />} selected={ui.snap} onSelect={() => toggleView('snap')}>
                {t('boardview.snap')}
              </MainMenu.Item>
              <MainMenu.Item icon={<Eye size={16} />} selected={ui.view} onSelect={() => toggleView('view')}>
                {t('boardview.view')}
              </MainMenu.Item>
              <MainMenu.Separator />
            </>
          )}
          {/* 外壳下主题由 App 统一下发,不给切换钮 */}
          {!shellUi && <MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />}
          {/* 「画布背景」前面一项「跟纸面」(transparent,见 paper.ts);选了别的颜色就不勾 */}
          {shellUi && (
            <MainMenu.Item
              icon={<Layers size={16} />}
              selected={paperBg}
              data-board-paperbg
              onSelect={() => api?.updateScene({ appState: { viewBackgroundColor: PAPER_BACKGROUND }, captureUpdate: CaptureUpdateAction.IMMEDIATELY })}
            >
              {t('excalicanvas.paperBg')}
            </MainMenu.Item>
          )}
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          {/* 外壳下,属性面板密度在插件设置页(main.js)里调 */}
          <BoardPanel inMenu settings={settings} book={paged} onSettings={changePaper} uiMode={uiMode} onUiMode={setBoardUiMode} showUiMode={!shellUi} grid={ui.view ? null : grid} penButtons={!ui.view && penButtonSeen()} />
        </MainMenu>
        {/* 「画布与纸张」抽屉(页面「⋯」那一行开)。放在 <Excalidraw> 里面再 portal 出去:引擎的画布背景取色器要它的 context
            (同汉堡菜单里那一项,能输色值、开调色板;查看模式下它自己不出)。「跟纸面」一项在它前面,查看模式下同样不给改。 */}
        {shellKind === 'page' && root &&
          createPortal(
            <Sheet open={canvasSheet} onClose={() => setCanvasSheet(false)} label={t(canvasLabel(paged || !!settings.paper))} testId="board-phone-canvas">
              {!ui.view && (
                <div className="amx-drawer-row">
                  <button type="button" className="amx-drawer-chip" data-on={paperBg || undefined} aria-pressed={paperBg} data-board-paperbg
                    onClick={() => {
                      if (!api || api.getAppState().viewModeEnabled) return
                      api.updateScene({ appState: { viewBackgroundColor: PAPER_BACKGROUND }, captureUpdate: CaptureUpdateAction.IMMEDIATELY })
                    }}>
                    <Layers size={16} />
                    <span>{t('excalicanvas.paperBg')}</span>
                  </button>
                </div>
              )}
              <div className="amx-sheet-engine">
                <MainMenu.DefaultItems.ChangeCanvasBackground />
              </div>
              <BoardPanel settings={settings} book={paged} onSettings={changePaper} uiMode={uiMode} onUiMode={setBoardUiMode} showUiMode={false} showReset={false} grid={ui.view ? null : grid} penButtons={!ui.view && penButtonSeen()} />
            </Sheet>,
            root,
          )}
        {!viewMode && !phone && !embed && (
          <Footer>
            <ViewIsland
              ui={ui}
              grid={grid}
              onToggle={toggleView}
              full={full}
              onFull={toggleFull}
            />
          </Footer>
        )}
      </Excalidraw>
      {keysOpen && <ShortcutsDialog onClose={() => setKeysOpen(false)} />}
      {/* 两颗胶囊的宽(宽 = 左、高 = 右)量成一个看不见的盒子,给下面 fit 的 ResizeObserver 盯:胶囊一变就重算(Codex 评审 P2) */}
      <i ref={capProbeRef} aria-hidden style={CAP_PROBE} />
      {/* 挂进引擎的 .excalidraw 根:胶囊的底色 / 外圈 / 投影都是引擎 token,只在那棵子树里有值 */}
      {pill}
      {full && fullHint && root &&
        createPortal(
          <button type="button" className="amx-fullhint" style={{ left: fullHint.x, top: fullHint.y }} onClick={toggleFull} onAnimationEnd={() => setFullHint(null)}>
            {t('boardview.exitFull')} <span className="amx-fullhint-kbd">Esc</span>
          </button>,
          root,
        )}
      {/* 自建工具胶囊。塞进引擎那张已经定好位的 Island(`.App-toolbar`)里,它自己的按钮用 CSS 藏掉 ——
          定位/圆角/投影/HintViewer 全部白捡。引擎的工具栏为什么不能直接改:见 BoardToolbar.tsx。 */}
      {toolbarAnchor && !embed && !phoneUi && createPortal(<BoardToolbar api={api} ui={ui} refs={toolRefs} hostRef={hostRef} measureTrailing={!!zoomButton} trailing={zoomButton && <><span className="amx-toolbar-sep" aria-hidden />{zoomButton}</>} />, toolbarAnchor)}
      {/* 手机档:底部 8 格工具岛(方案手机 B) */}
      {toolbarAnchor && phoneUi &&
        createPortal(<PhoneToolbar api={api} ui={ui} refs={toolRefs} open={phoneMore} onToggle={setPhoneMore} onPen={togglePen} extra={zoomButton} />, toolbarAnchor)}
      {/* 手机档:选中后贴底的属性抽屉、笔模式的侧边笔盒、页面「⋯」开的「画布与纸张」抽屉 */}
      {phoneUi && api && root && hostRef.current && shellEngine(api) && (
        <PhoneDrawer api={api} root={root as HTMLElement} host={hostRef.current} dark={theme === 'dark'} onSlot={setDrawerSlot} />
      )}
      {penBox && api && root && <PenBox api={api} root={root as HTMLElement} ui={ui} refs={toolRefs} dark={theme === 'dark'} onPenOff={togglePen} extra={zoomButton} />}

      {toolbarAnchor && embed &&
        createPortal(<EmbedToolbar api={api} ui={ui} refs={toolRefs} open={embedMore} onToggle={() => setEmbedMore((v) => !v)} />, toolbarAnchor)}
      {showInk && api && root && !phoneMore && createPortal(<InkBar key={ui.tool + penState.current.active} api={api} ink={ink} nib={penState.current.active} tool={ui.tool} dark={theme === 'dark'} phone={phone} />, root)}
      {/* 形状 / 线的切换 —— 收在左侧属性面板里(用户口径的「二级菜单」)。 */}
      {panelAnchor && createPortal(<PanelExtras api={api} ui={ui} group={groupState} />, panelAnchor)}
      {propsAnchor && createPortal(<PanelExtras api={api} ui={ui} group={groupState} />, propsAnchor)}
      {/* 右栏属性的空态:没选中、选择工具时引擎不画面板(显隐门不动),容器是空的 → 这句话(CSS 按 :empty 显隐) */}
      {propsRoot && createPortal(<p className="amx-props-empty">{t('excalicanvas.propsEmpty')}</p>, propsRoot)}
      {/* 右栏「素材库」标签:宿主给的挂载点,从画布这棵树 portal 进去(吃得到宿主的界面语言,见 useBoardShell) */}
      {api && libs.map((l) => createPortal(<LibraryPanel api={api} feed={feed} dark={theme === 'dark'} view={ui.view} />, l.el, l.key))}
      {/* 选区浮条与四边「+」(外壳 B + D) */}
      {floatBar && api && root && hostRef.current && (
        <FloatBar
          api={api}
          root={root as HTMLElement}
          host={hostRef.current}
          parts={propsRoot ? [propsRoot, ...libs.map((l) => l.el)] : libs.map((l) => l.el)}
          dark={theme === 'dark'}
          // 全屏时白板盖住了宿主右栏:「⋯」改走画布左侧面板的开关(同没给 onRequestProps),出全屏恢复
          onMore={(!full && onRequestProps) || (() => hostRef.current?.toggleAttribute('data-leftprops'))}
        />
      )}
      {shellUi && api && root && shellEngine(api) && createPortal(<PlusHandles api={api} root={root as HTMLElement} />, root)}
      {inkLayer}
      {layerHost &&
        createPortal(
          <>
            {/* 遮罩比画布大两圈,套一层裁掉:露在外面就是可滚区域,浏览器把谁滚进视野时会连整块画布一起滚走 */}
            <div className="amx-mattebox">
              <div className="amx-matte" data-strip-move="" ref={matteRef} onWheel={forwardWheel}
                onPointerDown={(e) => forwardTouch(e.nativeEvent, interactiveCanvas(e.currentTarget))} />
            </div>
            {/* 一页一层。⚠️ 绝不能拿个带 z-index 的容器把它们包起来 —— mix-blend-mode 会被隔离。 */}
            {pages.map((idx, i) => (
              <div
                key={idx}
                className="amx-grid"
                data-strip-move=""
                data-page={idx}
                ref={(el) => {
                  gridRefs.current[i] = el
                }}
              />
            ))}
            {faces}
            {zoomOn && <div className="amx-zw-region" data-strip-move="" ref={(el) => { zoomFrame.current = el; if (el && api) placeZoomFrame(api.getAppState()) }} />}
            {/* 页带两端的「新建页面」。放在页外那圈余量里 —— 遮罩吃指针事件,所以它必须画在遮罩之后。 */}
            {canAdd && (
              <>
                <div className="amx-pageadd" data-end="before" data-flow={settings.flow} ref={addBeforeRef}>
                  <button onClick={() => addPage('before')}>{t('excalicanvas.addPage')}</button>
                  {settings.pageFirst < floor.min && (
                    <button className="amx-pageadd-del" title={t('excalicanvas.delBlankPage')} onClick={() => onSettings({ pageFirst: settings.pageFirst + 1 })}>
                      −
                    </button>
                  )}
                </div>
                <div className="amx-pageadd" data-end="after" data-flow={settings.flow} data-pull={pullHint ?? undefined} ref={addAfterRef}>
                  <button onClick={() => addPage('after')}>{t(pullHint === 'release' ? 'excalicanvas.addPageRelease' : pullHint ? 'excalicanvas.addPagePull' : 'excalicanvas.addPage')}</button>
                  {settings.pageLast > floor.max && (
                    <button className="amx-pageadd-del" title={t('excalicanvas.delBlankPage')} onClick={() => onSettings({ pageLast: settings.pageLast - 1 })}>
                      −
                    </button>
                  )}
                </div>
              </>
            )}
          </>,
          layerHost,
        )}
      {zoomOn && api && (
        <ZoomWriter
          api={api} settings={settings} theme={theme} langCode={langCode} narrow={phoneUi}
          tool={ui.tool === 'eraser' ? 'eraser' : 'freedraw'} start={zoomWrite.from} putInk={putInk}
          onRegion={onRegion} reveal={reveal} onNextPage={nextPage} onTurn={turnFromPad} onClose={closeZoom} busy={turningNow} writing={padWriting} hand={zoomHand}
        />
      )}
    </div>
  )
}

/** 离开的那一页的图迟迟不来,也不再等。 */
const STALE_MS = 2000

const interactiveCanvas = (el: Element): Element | null | undefined => el.closest('.excalidraw')?.querySelector('canvas.excalidraw__canvas.interactive')

/** 遮罩要吃掉指针事件才能「越界不可画」,但滚轮和手指的移动、缩放不该跟着死 —— 转投给交互画布(手指见 penInput 的 forwardTouch)。
 *  ponytail: 在遮罩上起手的中键/空格平移仍会被吞。 */
function forwardWheel(e: React.WheelEvent<HTMLDivElement>): void {
  const canvas = interactiveCanvas(e.currentTarget)
  if (!canvas) return
  e.preventDefault()
  canvas.dispatchEvent(
    new WheelEvent('wheel', {
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      deltaMode: e.deltaMode,
      clientX: e.clientX,
      clientY: e.clientY,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
      bubbles: true,
      cancelable: true,
    }),
  )
}

/** ⚠️ 存的是 i18n **键**不是文案:模块级常量在加载时就定死了,写死字面量会让切语言之后这两颗 chip
 *  永远停在旧语言上(hook 不能在模块作用域调,只能在渲染时 t(labelKey) 求值)。 */
const UI_MODES: { id: BoardUiMode; labelKey: string }[] = [
  { id: 'full', labelKey: 'excalicanvas.modeFull' },
  { id: 'compact', labelKey: 'excalicanvas.modeCompact' },
]

function BoardPanel({
  settings,
  onSettings,
  uiMode,
  onUiMode,
  showUiMode,
  showReset = true,
  book = false,
  grid,
  penButtons,
  inMenu = false,
}: {
  settings: BoardSettings
  /** 网格密度;null = 查看模式,不给改。 */
  grid: BoardGrid | null
  /** 这台设备的笔按过侧键。 */
  penButtons: boolean
  /** 笔记本里的一页:不出「无限」和页面排布,多一排纸样。 */
  book?: boolean
  onSettings: (patch: Partial<BoardSettings>) => void
  uiMode: BoardUiMode
  onUiMode: (v: BoardUiMode) => void
  showUiMode: boolean
  /** 工具栏「恢复默认顺序」:手机的工具岛不看全局顺序,「画布与纸张」抽屉里不出 */
  showReset?: boolean
  /** 主菜单里的那一份:自带上面的分隔线,没有内容时连分隔线一起不出 */
  inMenu?: boolean
}): React.JSX.Element | null {
  const { t } = useI18n()
  const patch = onSettings
  const customOrder = !isDefaultLayout(useSyncExternalStore(subscribeToolbarLayout, getToolbarLayout, getToolbarLayout))
  // 无限画布不出纸张。在这里点了「无限」的,这一段留到面板关上:宿主存 paper: null 时会把方向、排布、纸样和加过的页一起删掉,
  // 所以先记下来,再选尺寸时一并还回去。
  const [taken, setTaken] = useState<{ was: Partial<BoardSettings>; back: boolean } | null>(null)
  const paper = book || !!settings.paper || !!taken
  const pickInfinite = (): void => {
    if (settings.paper && (!taken || taken.back)) {
      const { pattern, landscape, flow, pageFirst, pageLast } = settings
      setTaken({ was: { pattern, landscape, flow, pageFirst, pageLast }, back: false })
    }
    patch({ paper: null })
  }
  const pickSize = (p: (typeof PAPER_IDS)[number]): void => {
    patch(taken && !taken.back ? { ...taken.was, paper: p } : { paper: p })
    if (taken) setTaken({ ...taken, back: true })
  }
  if (!paper && !grid && !penButtons && !showUiMode && !(showReset && customOrder)) return null
  const body = (
    <div className="amx-bs">
      {paper && <><div className="amx-bs-h">{t('excalicanvas.paper')}</div>
      <div className="amx-bs-row">
        {!book && (
          <button className="amx-bs-chip" data-on={!settings.paper || undefined} onClick={pickInfinite}>
            {t('excalicanvas.paperNone')}
          </button>
        )}
        {PAPER_IDS.map((p) => (
          <button key={p} className="amx-bs-chip" data-on={settings.paper === p || undefined} onClick={() => pickSize(p)}>
            {p}
          </button>
        ))}
      </div></>}
      {settings.paper && (
        <>
          <div className="amx-bs-row">
            <button className="amx-bs-chip" data-on={!settings.landscape || undefined} onClick={() => patch({ landscape: false })}>
              {t('excalicanvas.portrait')}
            </button>
            <button className="amx-bs-chip" data-on={settings.landscape || undefined} onClick={() => patch({ landscape: true })}>
              {t('excalicanvas.landscape')}
            </button>
          </div>
          {book && (
            <>
              <div className="amx-bs-h">{t('xuanbook.paper')}</div>
              <div className="amx-bs-row">
                {PAPER_KINDS.map((k) => (
                  <button key={k} className="amx-bs-chip" data-on={paperKind(settings) === k || undefined} onClick={() => patch(PAPERS[k])}>
                    {t(`xuanbook.${k}`)}
                  </button>
                ))}
              </div>
            </>
          )}
          {!book && <div className="amx-bs-h">{t('excalicanvas.flow')}</div>}
          {!book && <div className="amx-bs-row">
            <button className="amx-bs-chip" data-on={settings.flow === 'v' || undefined} onClick={() => patch({ flow: 'v' })}>
              {t('excalicanvas.flowV')}
            </button>
            <button className="amx-bs-chip" data-on={settings.flow === 'h' || undefined} onClick={() => patch({ flow: 'h' })}>
              {t('excalicanvas.flowH')}
            </button>
          </div>}
        </>
      )}
      {/* 开关、方向、淡浓在底部视图岛的网格浮层;密度在这里,手机没有那颗岛 */}
      {grid && <GridDensity grid={grid} />}
      {penButtons && <PenButtonRows />}
      {showUiMode && (
        <>
          <div className="amx-bs-h">{t('excalicanvas.uiMode')} <span className="amx-bs-note">{t('excalicanvas.allBoards')}</span></div>
          <div className="amx-bs-row">
            {UI_MODES.map((m) => (
              <button key={m.id} className="amx-bs-chip" data-on={uiMode === m.id || undefined} onClick={() => onUiMode(m.id)}>
                {t(m.labelKey)}
              </button>
            ))}
          </div>
        </>
      )}
      {showReset && <ToolbarResetRow />}
    </div>
  )
  return inMenu ? <><MainMenu.Separator /><MainMenu.ItemCustom>{body}</MainMenu.ItemCustom></> : body
}

/** 工具栏顺序是拖出来的,总得有条路回去。默认顺序时不显示 —— 没得可恢复就别占一行。 */
function ToolbarResetRow(): React.JSX.Element | null {
  const { t } = useI18n()
  const layout = useSyncExternalStore(subscribeToolbarLayout, getToolbarLayout, getToolbarLayout)
  if (isDefaultLayout(layout)) return null
  return (
    <>
      <div className="amx-bs-h">{t('excalicanvas.toolbar')} <span className="amx-bs-note">{t('excalicanvas.allBoards')}</span></div>
      <div className="amx-bs-row">
        <button className="amx-bs-chip" onClick={() => resetToolbarLayout()}>
          {t('excalicanvas.resetOrder')}
        </button>
      </div>
    </>
  )
}
