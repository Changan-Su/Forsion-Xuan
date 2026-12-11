/** 画布底色「跟纸面」(12-11 方案 A)。
 *
 *  存盘值:`viewBackgroundColor: "transparent"`。画布不画底,透出容器的纸面色(--bg:亮 #f8f7f6 / 暗 #2a292b,
 *  随配色与背景色轴走),明暗两档都成立;别的应用(Obsidian)打开时也是透明底,落回它自己的底色。
 *  - 新建白板写这个值(宿主模板)。只认明写的 transparent:文件里没写底色的照旧是引擎缺省白 ——
 *    改成跟纸面的话,打开后第一次自动存盘就会把 transparent 写进文件(Codex 评审),等于改了用户数据。
 *  - 老白板文件里写了颜色的(包括以前模板写死的 #ffffff)原样保留 —— 分不出是模板写的还是用户选的,一律不动。
 *  - 用户在「画布背景」里选了颜色就是写死的颜色,和以前一样。
 *
 *  导出:引擎的导出 / 复制为 PNG / SVG 都走同一个函数(eE),拷副本时在它开头插了钩子(build/engine.cjs 的
 *  PAPER_PATCHES)。底色是 transparent、勾了「背景」、导出 PNG / 复制为 PNG 时,换成导出那一刻用户看到的纸面色。
 *  SVG 不换:SVG 会把这个底色连同场景一起嵌进文件(勾了「嵌入场景」时),换了就把「跟纸面」写死成一个颜色。
 *  ponytail: 导出对话框里的预览走引擎自己的画布导出,不经过 eE,透明底白板的预览仍是棋盘格。 */
import { isDarkMode, preInvert, resolveCssColor, rgbHex } from './signal'

export const PAPER_BACKGROUND = 'transparent'

/** 导出时的底色。引擎深色导出会给整张图套一层反相滤镜(和画布同一层),所以:
 *  - 导出明暗 = 界面明暗:填当前纸面色(深色导出先过逆滤镜,出来正好是深色纸面)。
 *  - 深色界面里导出浅色图:填白(深色纸面配深色笔画会看不见)。
 *  - 浅色界面里导出深色图:填浅色纸面,滤镜把它压成深底。 */
export function exportPaperBackground(bg: string, appState?: { exportWithDarkMode?: boolean }, type?: string, withBackground?: boolean): string | undefined {
  if (bg !== PAPER_BACKGROUND || !withBackground || (type !== 'png' && type !== 'clipboard') || typeof document === 'undefined') return undefined
  const paper = resolveCssColor('--bg')
  if (!paper) return undefined
  const dark = !!appState?.exportWithDarkMode
  const appDark = isDarkMode()
  if (dark === appDark) return rgbHex(dark ? preInvert(paper) : paper)
  return appDark ? '#ffffff' : rgbHex(paper)
}

declare global {
  // eslint-disable-next-line no-var
  var __forsionBoardPaper: { exportBackground(bg: string, appState?: { exportWithDarkMode?: boolean }, type?: string, withBackground?: boolean): string | undefined } | undefined
}

globalThis.__forsionBoardPaper = { exportBackground: exportPaperBackground }
