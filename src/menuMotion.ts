/** 引擎弹层的退场(12-11 方案 A:菜单 80ms 缩到 0.99 + 淡出)。
 *  引擎关菜单是 React 直接卸载,没有退场这一拍。这里盯着弹层的父容器:被摘掉的弹层原样克隆一份、
 *  插回原位(行内定位跟着克隆走,所以落在同一处),打上 data-amx-exit 播退场,播完删掉。
 *  - 替身 inert + 不接指针:它只是一张会淡掉的图,点不到、Tab 不进去,不挡下面刚开的东西。
 *  - 属性名不用宿主的 data-lcl-exit:宿主有条 `[data-lcl-exit]:not(名单) { animation: none !important }`,会把这里的退场吃掉。
 *  - 减少动态效果时不留替身,直接消失。
 *  盯哪三处:画布根的直接孩子(右键菜单 .context-menu-popover)、body 下的弹层根(取色器这类只摘 Radix 定位包装层的)、
 *  body 本身(主菜单这类关掉时连整个弹层根 div.excalidraw.amx-board-portal 一起摘的 —— 实测)。 */
import { reducedMotion } from '@xuan/host'

const EXIT_MS = 80

/** 被摘掉的节点里哪些要留替身。 */
export type ExitMatch = (el: HTMLElement) => boolean

export const isContextMenu: ExitMatch = (el) => el.classList.contains('context-menu-popover')
export const isRadixPopper: ExitMatch = (el) => el.hasAttribute('data-radix-popper-content-wrapper')

function exitMs(): number {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--menu-exit-duration'))
  return Number.isFinite(v) && v > 0 ? v : EXIT_MS
}

/** 整个弹层根被摘掉、里面装着 Radix 弹层的。 */
const isPortalWithPopper: ExitMatch = (el) =>
  el.classList.contains('amx-board-portal') && !!el.querySelector('[data-radix-popper-content-wrapper]')

/** 同一次摘除只留一个替身:几块白板同时开着时,每块都在盯同一个弹层根。 */
const ghosted = new WeakSet<Node>()

/** 盯 `parent` 的直接孩子;被摘掉、且 `match` 认的,原位留一个退场替身。返回停止盯梢的函数。 */
export function ghostOnRemove(parent: HTMLElement, match: ExitMatch): () => void {
  const mo = new MutationObserver((recs) => {
    if (reducedMotion()) return
    for (const r of recs) {
      for (const n of r.removedNodes) {
        if (!(n instanceof HTMLElement) || n.hasAttribute('data-amx-exit') || !match(n)) continue
        if (!parent.isConnected || ghosted.has(n)) continue
        ghosted.add(n)
        const ghost = n.cloneNode(true) as HTMLElement
        ghost.setAttribute('data-amx-exit', '')
        // 整个弹层根当替身时,真正播退场的是里面的 Radix 包装层(CSS 认的是它)
        for (const w of ghost.querySelectorAll('[data-radix-popper-content-wrapper]')) w.setAttribute('data-amx-exit', '')
        ghost.setAttribute('aria-hidden', 'true')
        ghost.inert = true
        const next = r.nextSibling && r.nextSibling.parentNode === parent ? r.nextSibling : null
        parent.insertBefore(ghost, next)
        window.setTimeout(() => ghost.remove(), exitMs() + 40)
      }
    }
  })
  mo.observe(parent, { childList: true })
  return () => mo.disconnect()
}

/** body 那一处全窗口只盯一份(同时开着几块白板也只留一个替身)。引用计数,最后一块白板卸载时停。 */
let bodyUsers = 0
let offBody: (() => void) | null = null
export function retainBodyGhosts(): () => void {
  if (bodyUsers++ === 0) offBody = ghostOnRemove(document.body, isPortalWithPopper)
  let released = false
  return () => {
    if (released) return
    released = true
    if (--bodyUsers === 0) {
      offBody?.()
      offBody = null
    }
  }
}
