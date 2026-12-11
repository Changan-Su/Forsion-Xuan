/** 手机选中抽屉读的那几样(纯函数,test/ 里直接打包来测)。 */
import type { St, WidthKey } from '../shell/selection'

/** 常用页的快选色:浮条色板(FloatBar 的 STROKE_PICKS / FILL_PICKS)第一行那五支,也是引擎自己的快选色。 */
export const DRAWER_STROKES = ['#1e1e1e', '#e03131', '#2f9e44', '#1971c2', '#f08c00'] as const
export const DRAWER_FILLS = ['transparent', '#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99'] as const
/** 常用页的线宽三档(细 / 粗 / 极粗,同引擎面板那三颗);其余两档在「更多」页。 */
export const DRAWER_WIDTHS: readonly WidthKey[] = ['thin', 'bold', 'extraBold']

/** 抽屉此刻不该升起:选区之外的事正在进行(同浮条的 busy),但引擎面板里的取色 / 字体弹层(openPopup)和链接编辑框不算 ——
 *  它们就开在抽屉的「更多」页里,算进来的话一点取色器抽屉就收了、弹层跟着没了锚点。
 *  held = 真的有主指针按着(pointerHeld.ts):引擎的 cursorButton 用过右键菜单后会卡在 'down',两边都说按着才算。 */
export function drawerBusy(st: St, held = true): boolean {
  return (
    (st.cursorButton === 'down' && held) ||
    !!st.selectionElement ||
    !!st.newElement ||
    !!st.multiElement ||
    !!st.resizingElement ||
    !!st.isResizing ||
    !!st.isRotating ||
    !!st.selectedElementsAreBeingDragged ||
    !!st.selectedLinearElement?.isEditing ||
    !!st.editingLinearElement ||
    !!st.croppingElementId ||
    !!st.contextMenu ||
    !!st.openMenu ||
    !!st.openDialog ||
    !!st.viewModeEnabled
  )
}
