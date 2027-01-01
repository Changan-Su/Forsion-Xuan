/** 手机单列壳页面「⋯」里白板的那几行(shellMode 'page',BoardShell.menuItems)。
 *  今天手机汉堡菜单里的每一项在这里都有去处(PR 里逐条列):
 *   - 导出图片 / 查找 → 同名行(引擎的导出对话框、查找侧栏);复制为 PNG、素材库是新加的行(素材库开画布自己那份侧栏);
 *   - 网格 / 吸附 / 查看模式 → 三个开关行(带勾);
 *   - 画布背景、纸张 / 方向 / 排布 → 「画布与纸张」一行(无限画布没有纸张,叫「画布背景」),开画布里的底部抽屉(原生半屏只能画图标、文字和勾,画不了色板和选项片);
 *   - 主题切换 → 去掉:外壳下主题由 App 统一下发(同桌面外壳);快捷键表手机本来就没有;
 *     属性面板密度、工具栏恢复默认顺序 → 手机不用(手机档的面板和工具岛都不看它们),在桌面插件设置 / 桌面菜单里照旧。
 *  纯函数:只排行,动作由画布传进来(test/ 里直接打包来测)。 */
import type { BoardMenuItem } from '../canvasTypes'

export type MenuId = 'export' | 'copy-png' | 'find' | 'library' | 'grid' | 'snap' | 'view' | 'canvas'

export const MENU_LABELS: Record<MenuId, string> = {
  export: 'phoneboard.export',
  'copy-png': 'excalicanvas.copyPng',
  find: 'phoneboard.find',
  library: 'phoneboard.library',
  grid: 'boardview.grid',
  snap: 'boardview.snap',
  view: 'boardview.view',
  canvas: 'phoneboard.canvas',
}
/** 无限画布的抽屉里没有纸张,那一行和抽屉只叫「画布背景」。 */
export const canvasLabel = (paper: boolean): string => (paper ? MENU_LABELS.canvas : 'phoneboard.background')

/** 每行在哪一节:动作一节、开关一节、画布设置一节。 */
const SECTION: Record<MenuId, number> = { export: 0, 'copy-png': 0, find: 0, library: 0, grid: 1, snap: 1, view: 1, canvas: 2 }
const ORDER: readonly MenuId[] = ['export', 'copy-png', 'find', 'library', 'grid', 'snap', 'view', 'canvas']

export interface MenuState {
  grid: boolean
  snap: boolean
  view: boolean
  /** 这块白板有纸张 */
  paper: boolean
  /** 引擎打了外壳补丁(复制为 PNG / 查找要按名字跑引擎动作) */
  engine: boolean
}

export function phoneMenuItems(
  st: MenuState,
  t: (key: string) => string,
  icons: Partial<Record<MenuId, BoardMenuItem['icon']>>,
  run: (id: MenuId) => void,
): BoardMenuItem[] {
  const on: Partial<Record<MenuId, boolean>> = { grid: st.grid, snap: st.snap, view: st.view }
  // 查看模式下抽屉里不出画布背景,无限画布又没有纸张:抽屉是空的,那一行不列
  const shown = (id: MenuId): boolean => id === 'canvas' ? st.paper || !st.view : st.engine || (id !== 'copy-png' && id !== 'find')
  return ORDER.filter(shown).map((id) => ({
    id,
    label: t(id === 'canvas' ? canvasLabel(st.paper) : MENU_LABELS[id]),
    ...(icons[id] ? { icon: icons[id] } : {}),
    ...(id in on ? { on: !!on[id] } : {}),
    section: SECTION[id],
    run: () => run(id),
  }))
}

/** 宿主外壳的形态(见 CanvasProps.shellMode)。'head' = 桌面主区方案 B + D;'page' = 手机单列壳的页面「⋯」只接菜单;null = 画布自带外壳。
 *  手机档只认 'page'(宿主没说它的页面「⋯」会列出菜单行,汉堡钮就不能藏);'page' 也只在手机档认 —— 宿主的单列壳在竖屏平板上
 *  也算手机形态,可平板画的是平板工具栏,菜单里还有手机那批行没有的项(恢复工具栏顺序、快捷键),不登记句柄,宿主就不列行。
 *  不变量:藏了汉堡 ⇔ 宿主有入口开同一批项。 */
export function shellKindOf(o: { registered: boolean; fullChrome: boolean; mode?: 'head' | 'page'; phone: boolean }): 'head' | 'page' | null {
  if (!o.registered || !o.fullChrome) return null
  if (o.mode === 'page') return o.phone ? 'page' : null
  return o.phone ? null : 'head'
}
