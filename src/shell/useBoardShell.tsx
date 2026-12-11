/** 宿主外壳的句柄(外壳 B + D):registerShell 给了,画布注册一个 BoardShell —— 菜单、右栏属性、素材库。
 *
 *  菜单:保留引擎的 <MainMenu>(内容照旧在画布里声明),只藏触发钮;toggleMenu 切 `appState.openMenu`('canvas' / null)。
 *  触发钮 display:none 之后 Radix 锚在零矩形上,下拉落在左上角 —— 每帧把它的右上角对到 anchor 右下 +4px
 *  (CSS 独立属性 `translate`,不碰 Radix 写的 transform 和进场的 scale)。帧循环只在菜单开着时跑。
 *  「⋯」与引擎的外部点击:点「⋯」时引擎先在 pointerdown 里把菜单关了,click 再来 toggle 就又开了。
 *  这里在 document 捕获阶段记下每次按下时菜单开没开,toggle 认那一次按下(键盘没有按下,看当前状态)。
 *
 *  右栏属性:setPropsHost(el) 在 el 里建 `.excalidraw.amx-board-portal.amx-props-host`(吃引擎 CSS 与主题桥,
 *  深色加 theme--dark,同一份反向 zoom),里面的 `.amx-props-slot` 登记给引擎补丁;画布重渲一次让 LayerUI 重画。 */
import { useEffect, useRef, useState } from 'react'
import { mountHostReact } from '@xuan/host'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { BoardShell } from '../canvasTypes'
import { CaptureUpdateAction } from '../forkRuntime'
import { setPropsSlot, shellEngine } from './engine'
import LibraryPanel, { type LibraryFeed } from './LibraryPanel'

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

export function useBoardShell({ api, enabled, registerShell, dark, hostZoom, feed }: {
  api: ExcalidrawImperativeAPI | null
  /** 总开关 shellUi(registerShell 给了、不是手机 / preview / 只读) */
  enabled: boolean
  registerShell?: (shell: BoardShell) => () => void
  dark: boolean
  hostZoom: string
  feed: LibraryFeed
}): { propsRoot: HTMLElement | null; propsSlot: HTMLElement | null } {
  const [props, setProps] = useState<{ root: HTMLElement; slot: HTMLElement } | null>(null)
  const register = useRef(registerShell)
  register.current = registerShell
  const live = useRef({ dark, hostZoom })
  live.current = { dark, hostZoom }
  const libMounts = useRef(new Set<{ render(): void; dispose(): void }>())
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
        if (!anchor?.isConnected) return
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
      propsRoot?.remove()
      propsRoot = null
      if (!engine) return
      if (!el) {
        setPropsSlot(engine.key, null)
        setProps(null)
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
        if (open) follow()
      },
      setPropsHost,
      mountLibrary(el) {
        const node = (): React.ReactNode => <LibraryPanel api={api} feed={feed} dark={live.current.dark} />
        const h = mountHostReact(el, node())
        let gone = false
        const entry = {
          render: () => h.render(node()),
          dispose: () => {
            if (gone) return
            gone = true
            libMounts.current.delete(entry)
            h.dispose()
          },
        }
        libMounts.current.add(entry)
        return entry.dispose
      },
    }
    const off = register.current(shell)
    const mounts = libMounts.current
    return () => {
      off()
      document.removeEventListener('pointerdown', onDown, true)
      cancelAnimationFrame(frame)
      setPropsHost(null)
      for (const m of [...mounts]) m.dispose()
    }
  }, [enabled, api, feed])

  // 深浅 / 界面缩放变了:右栏容器与素材库跟着变
  useEffect(() => {
    if (!props) return
    props.root.classList.toggle('theme--dark', dark)
    if (props.root.style.zoom !== hostZoom) props.root.style.zoom = hostZoom
  }, [props, dark, hostZoom])
  useEffect(() => {
    for (const m of libMounts.current) m.render()
  }, [dark])

  return { propsRoot: props?.root ?? null, propsSlot: props?.slot ?? null }
}
