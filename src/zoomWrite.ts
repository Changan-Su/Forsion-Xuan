/** 放大书写的算法:页上那一小块在哪、写到右边往哪挪、换行落在哪。不碰引擎和 DOM。
 *  数值按 A4 定(页宽 794):窄屏一次看 340 宽、宽屏 420,从左边 92、上边 104 开始;别的纸按短边等比。 */
import { CORNELL, paperSize, type BoardSettings } from './geometry'

/** 那一小块的左上角(页内坐标)。 */
export interface ZoomSpot { x: number; y: number }
export interface ZoomRegion extends ZoomSpot { w: number; h: number }
interface Pad { width: number; height: number }

const A4 = 794
/** 笔尖过了这一小块的这个比例,停笔后就往前挪。 */
export const ADVANCE_AT = 0.74
/** 停笔多久才挪(毫秒)。 */
export const ADVANCE_WAIT = 420
const LINE = 32
/** 往前挪时最多伸出纸的右边这么远。 */
const TAIL = 60

const pageOf = (s: BoardSettings): { w: number; h: number } => paperSize(s) ?? { w: A4, h: 1123 }
const unit = (s: BoardSettings): number => { const p = pageOf(s); return Math.min(p.w, p.h) / A4 }

/** 换一行往下走多远:照这张纸的行距;格子和点阵取最接近一行字高的整数倍。 */
export function lineStep(s: BoardSettings): number {
  const line = LINE * unit(s)
  return s.gridH ? s.gridH * Math.max(1, Math.round(line / s.gridH)) : line
}

/** 那一小块有多大:形状跟书写格一致,够看到两行;再大不超过一页宽。 */
export function regionSize(s: BoardSettings, pad: Pad, narrow: boolean): { w: number; h: number } {
  const p = pageOf(s)
  const shape = pad.width / Math.max(1, pad.height)
  const w = Math.min(p.w, Math.max((narrow ? 340 : 420) * unit(s), 2 * lineStep(s) * shape))
  return { w, h: w / shape }
}

/** 一行的开头和一页的开头。康奈尔纸从线索栏右边写起。 */
export function homeSpot(s: BoardSettings): ZoomSpot {
  const p = pageOf(s)
  const k = unit(s)
  return { x: s.pattern === 'cornell' ? CORNELL.cue * p.w + 12 * k : 92 * k, y: 104 * k }
}

/** 打开时放在哪:空白页从页头写起,写过的接在最下面那行字后面;放不下就贴着页尾。 */
export function openingSpot(s: BoardSettings, size: { h: number }, inkBottom: number | null): ZoomSpot {
  const home = homeSpot(s)
  const p = pageOf(s)
  const step = lineStep(s)
  if (inkBottom === null) return home
  const rows = Math.max(0, Math.ceil((inkBottom - home.y) / step))
  return { x: home.x, y: Math.max(0, Math.min(home.y + rows * step, p.h - size.h - 20 * unit(s))) }
}

/** 位置收进这张纸里:换了纸、转了向、翻到小一号的页,原来的位置可能在页外。 */
export function keepOnPage(s: BoardSettings, size: { w: number; h: number }, at: ZoomSpot): ZoomSpot {
  const p = pageOf(s)
  const x = Math.max(homeSpot(s).x, p.w + TAIL * unit(s) - size.w)
  return { x: Math.max(0, Math.min(at.x, x)), y: Math.max(0, Math.min(at.y, p.h - size.h)) }
}

/** 换行。null = 这一页写满了,去下一页的开头。 */
export function newLine(s: BoardSettings, at: ZoomRegion): ZoomSpot | null {
  const y = at.y + lineStep(s)
  return y + at.h > pageOf(s).h ? null : { x: homeSpot(s).x, y }
}

/** 一笔停在 `endX`:不用挪 → 'stay';往前半格;到行尾 → 换行;写满 → null。 */
export function advance(s: BoardSettings, at: ZoomRegion, endX: number): ZoomSpot | 'stay' | null {
  if (endX < at.x + at.w * ADVANCE_AT) return 'stay'
  const x = at.x + at.w / 2
  return x + at.w > pageOf(s).w + TAIL * unit(s) ? newLine(s, at) : { x, y: at.y }
}
