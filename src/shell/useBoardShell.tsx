/** 宿主外壳的句柄(外壳 B + D):registerShell 给了,画布注册一个 BoardShell —— 菜单、右栏属性、素材库。
 *
 *  菜单:保留引擎的 <MainMenu>(内容照旧在画布里声明),只藏触发钮;toggleMenu 切 `appState.openMenu`('canvas' / null)。
 *  触发钮 display:none 之后 Radix 锚在零矩形上,下拉落在左上角 —— 每帧把它的右上角对到 anchor 右下 +4px
 *  (CSS 独立属性 `translate`,不碰 Radix 写的 transform 和进场的 scale)。帧循环只在菜单开着时跑。
 *  「⋯」与引擎的外部点击:点「⋯」时引擎先在 pointerdown 里把菜单关了,click 再来 toggle 就又开了。
 *  这里在 document 捕获阶段记下每次按下时菜单开没开,toggle 认那一次按下(键盘没有按下,看当前状态)。
 *
 *  右栏属性:setPropsHost(el) 在 el 里建 `.excalidraw.amx-board-portal.amx-props-host`(吃引擎 CSS 与主题桥,
 *  深色加 theme--dark,同一份反向 zoom),里面的 `.amx-props-slot` 登记给引擎补丁;画布重渲一次让 LayerUI 重画。
 *
 *  素材库:mountLibrary(el) 只把 el 记进 state,由画布自己的 React 树 createPortal 画进去(返回的 libs)——
 *  不另起 React 根:独立根里没有宿主的界面语言上下文,英文窗口里会显示中文(Codex 评审 P3)。 */
import { useEffect, useRef, useState } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { BoardMenuItem, BoardShell } from '../canvasTypes'
import { CaptureUpdateAction } from '../forkRuntime'
import { setPropsSlot, shellEngine } from './engine'

/** 下拉离 anchor 下沿多远(视口 px)。 */
const MENU_GAP = 4
const MENU_MARGIN = 8

/** 开着的那张主菜单(引擎的 DropdownMenu.Content;退场替身不算)。几块白板同时开着时,同一时刻只有一张开着的。 */
function openMainMenu(): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>('[data-radix-popper-content-wrapper]:not([data-amx-exit]) > .dropdown-menu.main-menu')
  return all.length ? all[all.length - 1] : null
}

/** 把下拉的右上角对到 anchor 右下。量 Radix 的定位包装层(不受我们写的 translate 与进场 scale 影响),
 *  换算系数 = 局部 px / 视口 px(包装层在 body 的界面缩放里,反补偿不一定落在它身上)。 */
export function placeMenu(menu: HTMLElement, anchor: HTMLElement): void {
  const wrap = menu.parentElement
  if (!wrap) return
  const wr = wrap.getBoundingClientRect()
  const ar = anchor.getBoundingClientRect()
  if (!wr.width || (!ar.width && !ar.height)) return
  const k = wrap.offsetWidth / wr.width || 1
  const left = Math.max(MENU_MARGIN, Math.min(ar.right - wr.width, window.innerWidth - MENU_MARGIN - wr.width))
  const top = ar.bottom + MENU_GAP
  const dx = Math.round((left - wr.left) * k * 100) / 100
  const dy = Math.round((top - wr.top) * k * 100) / 100
  const v = `${dx}px ${dy}px`
  if (menu.style.translate !== v) menu.style.translate = v
  // 放不下才限高、自己滚(一直开着 overflow 会把岛的投影裁掉)。scrollHeight 不受 max-height 影响,不会来回翻
  const room = Math.floor((window.innerHeight - top - MENU_MARGIN) * k)
  const tall = menu.scrollHeight > room
  const maxH = tall ? `${Math.max(160, room)}px` : ''
  if (menu.style.maxHeight !== maxH) menu.style.maxHeight = maxH
  const ov = tall ? 'auto' : ''
  if (menu.style.overflowY !== ov) menu.style.overflowY = ov
  if (menu.style.transformOrigin !== 'top right') menu.style.transformOrigin = 'top right'
  menu.setAttribute('data-amx-shell', '')
}

/** 把容器里引擎滑杆(透明度等)的数值气泡按引擎同一个公式重新摆一遍。引擎只在滑杆挂上 / 改值时量一次输入框宽:
 *  右栏是展开动画里从宽 0 长出来的,面板在宽 0 时挂上,气泡就停在 left:-8px(12-11 真窗口,右栏收着时 5 次 5 次)。 */
export function placeRangeBubbles(root: HTMLElement): void {
  for (const input of root.querySelectorAll<HTMLInputElement>('.range-wrapper > .range-input')) {
    const bubble = input.parentElement?.querySelector<HTMLElement>('.value-bubble')
    const w = input.offsetWidth
    if (!bubble || !w) continue
    const min = Number(input.min) || 0
    const max = input.max === '' ? 100 : Number(input.max)
    const thumb = parseFloat(getComputedStyle(input).getPropertyValue('--slider-thumb-size')) || 16
    const pct = ((Number(input.value) - min) / (max - min || 1)) * 100
    const left = `${(pct / 100) * (w - thumb) + thumb / 2}px`
    if (bubble.style.left !== left) bubble.style.left = left
  }
}

/** 宿主给的素材库挂载点(右栏标签里)。key 给 createPortal。 */
export type LibrarySlot = { el: HTMLElement; key: string }

let libSeq = 0

export function useBoardShell({ api, enabled, registerShell, dark, hostZoom, full, menuItems }: {
  api: ExcalidrawImperativeAPI | null
  /** 宿主外壳开着(registerShell 给了、不是 preview / 只读 / 嵌入卡;手机档只认 shellMode 'page') */
  enabled: boolean
  registerShell?: (shell: BoardShell) => () => void
  dark: boolean
  hostZoom: string
  /** 白板全屏中:宿主头行被盖住,引擎自己的汉堡钮露出来(shell.css),菜单照引擎原位开,这里不接管摆位 */
  full: boolean
  /** shellMode 'page':页面「⋯」的行(句柄上的 menuItems,宿主每次开菜单现取)。'head' 不给。换了外壳形态句柄重登记一次。 */
  menuItems?: () => BoardMenuItem[]
}): { propsRoot: HTMLElement | null; propsSlot: HTMLElement | null; libs: readonly LibrarySlot[] } {
  const [props, setProps] = useState<{ root: HTMLElement; slot: HTMLElement } | null>(null)
  const [, rerender] = useState(0)
  const [libs, setLibs] = useState<readonly LibrarySlot[]>([])
  const register = useRef(registerShell)
  register.current = registerShell
  const live = useRef({ dark, hostZoom, full })
  live.current = { dark, hostZoom, full }
  const items = useRef(menuItems)
  items.current = menuItems
  const page = !!menuItems
  const press = useRef<{ target: Node | null; wasOpen: boolean; at: number } | null>(null)

  useEffect(() => {
    if (!enabled || !api || !register.current) return
    const engine = shellEngine(api)
    const isOpen = (): boolean => api.getAppState().openMenu === 'canvas'
    // 每次按下(捕获阶段,先于引擎的外部点击)时菜单开没开
    const onDown = (e: PointerEvent): void => {
      press.current = { target: e.target as Node | null, wasOpen: isOpen(), at: performance.now() }
    }
    document.addEventListener('pointerdown', onDown, true)

    let anchor: HTMLElement | null = null
    let frame = 0
    const follow = (): void => {
      cancelAnimationFrame(frame)
      let missing = 0
      let seen = false
      // 开的那一下引擎的 setState 还没落、Radix 也还没摆位:先等它出现(最多一秒),出现后每帧对位,关了就停
      const tick = (): void => {
        frame = 0
        if (!anchor?.isConnected || live.current.full) return
        const menu = isOpen() ? openMainMenu() : null
        if (menu) {
          seen = true
          placeMenu(menu, anchor)
        } else if (seen || ++missing > 60) return
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    }

    let propsRoot: HTMLElement | null = null
    const setPropsHost = (el: HTMLElement | null): void => {
      const had = !!propsRoot
      propsRoot?.remove()
      propsRoot = null
      if (!engine) return
      if (!el) {
        // 只撤自己登记过的:手机抽屉「更多」页也往同一张表里登记(PhoneDrawer),'page' 外壳撤掉时(转横屏)别把它的删了
        if (had) {
          setPropsSlot(engine.key, null)
          setProps(null)
        }
        return
      }
      const root = document.createElement('div')
      root.className = `excalidraw amx-board-portal amx-props-host${live.current.dark ? ' theme--dark' : ''}`
      root.style.zoom = live.current.hostZoom
      const slot = document.createElement('div')
      slot.className = 'amx-props-slot'
      root.appendChild(slot)
      el.appendChild(root)
      propsRoot = root
      setPropsSlot(engine.key, slot)
      setProps({ root, slot }) // 画布重渲 → <Excalidraw> 的 children 换了 → LayerUI 重画,属性面板 portal 过去
    }

    const shell: BoardShell = {
      toggleMenu(a) {
        const p = press.current
        press.current = null
        // 这次切换来自刚才那一下按在「⋯」上:按下时开着就关,关着就开(引擎在 pointerdown 里已经替我们关了一次)
        const fromPress = !!p && !!p.target && a.contains(p.target) && performance.now() - p.at < 2000
        const open = fromPress ? !p.wasOpen : !isOpen()
        anchor = a
        api.updateScene({ appState: { openMenu: open ? 'canvas' : null, openPopup: null, openDialog: null }, captureUpdate: CaptureUpdateAction.NEVER })
        // 全屏里(键盘 Tab 到被盖住的「⋯」):菜单锚在露出来的汉堡钮上,照引擎原位
        if (open && !live.current.full) follow()
      },
      setPropsHost,
      mountLibrary(el) {
        // 画布下一次提交时 portal 进去(不是同步出现);卸载时画布已经没了 / el 已摘下都不碍事
        const slot: LibrarySlot = { el, key: `lib${++libSeq}` }
        setLibs((cur) => [...cur, slot])
        let gone = false
        return () => {
          if (gone) return
          gone = true
          setLibs((cur) => cur.filter((s) => s !== slot))
        }
      },
      ...(page ? { menuItems: () => items.current?.() ?? [] } : {}),
    }
    const off = register.current(shell)
    return () => {
      off()
      document.removeEventListener('pointerdown', onDown, true)
      cancelAnimationFrame(frame)
      setPropsHost(null)
      setLibs([])
    }
  }, [enabled, api, page])

  // 进 / 出全屏:汉堡钮跟着露 / 藏(shell.css),开着的菜单锚点就不对了(出全屏时引擎开的那张会落到左上角)—— 关掉
  useEffect(() => {
    if (enabled && api?.getAppState().openMenu === 'canvas') api.updateScene({ appState: { openMenu: null }, captureUpdate: CaptureUpdateAction.NEVER })
  }, [enabled, api, full])

  // 全屏时右栏被白板盖住:引擎属性面板不往右栏画,回到画布里(浮条「⋯」那时开的是左侧这块);出全屏再回右栏。
  // 换了登记要画布再渲一次,LayerUI 才重新问 __forsionBoardProps
  useEffect(() => {
    const engine = shellEngine(api)
    if (!props || !engine) return
    setPropsSlot(engine.key, full ? null : props.slot)
    rerender((n) => n + 1)
  }, [props, full, api])

  // 右栏容器尺寸一变(展开动画、拖宽右栏),滑杆的数值气泡跟着重摆(见 placeRangeBubbles)
  useEffect(() => {
    if (!props || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => placeRangeBubbles(props.root))
    ro.observe(props.root)
    return () => ro.disconnect()
  }, [props])

  // 深浅 / 界面缩放变了:右栏容器跟着变(素材库是画布树里的 portal,跟着画布重渲)
  useEffect(() => {
    if (!props) return
    props.root.classList.toggle('theme--dark', dark)
    if (props.root.style.zoom !== hostZoom) props.root.style.zoom = hostZoom
  }, [props, dark, hostZoom])

  return { propsRoot: props?.root ?? null, propsSlot: props?.slot ?? null, libs }
}
