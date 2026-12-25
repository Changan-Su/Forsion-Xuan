/** 纸上印的线、点和康奈尔分栏:画布里是叠在笔迹上的一层 CSS 背景,整页图里直接画进去,两边出来要一样。 */
import { CORNELL, paperSize, type BoardSettings } from './geometry'

/** 线距小于这个屏幕像素就不画:再密就是一片糊(excalidraw 自带网格同款下限)。 */
export const MIN_VISIBLE_PX = 4
const LINE = 'var(--amx-grid-line)'
const RULE = 'var(--amx-rule-line, var(--amx-grid-line))'
const V_GRAD = `linear-gradient(90deg, ${LINE} 0 1px, transparent 1px)`
const H_GRAD = `linear-gradient(180deg, ${LINE} 0 1px, transparent 1px)`

export interface PaperInk { image: string; size: string; position: string; repeat: string }

/** z = 屏幕像素 / 场景像素;ox、oy = 无限画布按滚动取模的偏移(纸张模式每页从 0 起铺)。 */
export function paperInk(s: BoardSettings, z: number, ox = 0, oy = 0): PaperInk {
  const v = s.gridV * z
  const h = s.gridH * z
  const rows: [string, string, string, string][] = []
  const page = paperSize(s)
  if (page && s.pattern === 'cornell') {
    const [w, t] = [page.w * z, page.h * z]
    const [cue, head, foot] = [w * CORNELL.cue, t * CORNELL.head, t * CORNELL.foot]
    const across = (y: number): void => void rows.push([`linear-gradient(${RULE} 0 0)`, `${w}px 1.5px`, `0px ${y}px`, 'no-repeat'])
    across(head)
    across(foot)
    rows.push([`linear-gradient(${RULE} 0 0)`, `1.5px ${foot - head}px`, `${cue}px ${head}px`, 'no-repeat'])
    if (h >= MIN_VISIBLE_PX) rows.push([`repeating-linear-gradient(180deg, ${LINE} 0 1px, transparent 1px ${h}px)`, `${w - cue}px ${foot - head}px`, `${cue}px ${head}px`, 'no-repeat'])
  } else if (page && s.pattern === 'dots' && v && h) {
    if (Math.min(v, h) >= MIN_VISIBLE_PX * 1.5) {
      const r = dotRadius(z)
      rows.push([`radial-gradient(circle, var(--amx-dot, ${LINE}) 0 ${r}px, transparent ${r + 0.5}px)`, `${v}px ${h}px`, `${v / 2}px ${h / 2}px`, 'repeat'])
    }
  } else {
    if (v >= MIN_VISIBLE_PX) rows.push([V_GRAD, `${v}px 100%`, `${ox}px 0px`, 'repeat'])
    if (h >= MIN_VISIBLE_PX) rows.push([H_GRAD, `100% ${h}px`, `0px ${oy}px`, 'repeat'])
  }
  const col = (i: number): string => rows.map((r) => r[i]).join(', ')
  return { image: col(0), size: col(1), position: col(2), repeat: col(3) }
}

const dotRadius = (z: number): number => Math.min(1.6, Math.max(0.7, 1.1 * z))

/** 同一套纸样画进 2D 画布(缩略图)。ctx 已经按 z 缩放到屏幕像素,坐标原点 = 页的左上角。 */
export function drawPaper(ctx: CanvasRenderingContext2D, s: BoardSettings, z: number, color = '#d3d3d9', rule = '#b9b9c4', dot = '#b4b4be'): void {
  const page = paperSize(s)
  if (!page) return
  const [w, t] = [page.w * z, page.h * z]
  const [v, h] = [s.gridV * z, s.gridH * z]
  const line = (x: number, y: number, lw: number, lh: number, c: string): void => {
    ctx.fillStyle = c
    ctx.fillRect(x, y, lw, lh)
  }
  const thin = Math.max(0.5, Math.min(1, z * 1.6))
  ctx.save()
  ctx.globalAlpha = Math.min(1, s.gridOpacity / 100)
  if (s.pattern === 'cornell') {
    const [cue, head, foot] = [w * CORNELL.cue, t * CORNELL.head, t * CORNELL.foot]
    if (h >= 2) for (let y = head + h; y < foot; y += h) line(cue, y, w - cue, thin, color)
    line(0, head, w, thin * 1.5, rule)
    line(0, foot, w, thin * 1.5, rule)
    line(cue, head, thin * 1.5, foot - head, rule)
  } else if (s.pattern === 'dots' && v && h) {
    ctx.fillStyle = dot
    const r = Math.max(0.5, dotRadius(z) * Math.min(1, z * 2))
    if (Math.min(v, h) >= 3) for (let y = h; y < t; y += h) for (let x = v; x < w; x += v) ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
  } else {
    if (v >= 2) for (let x = v; x < w; x += v) line(x, 0, thin, t, color)
    if (h >= 2) for (let y = h; y < t; y += h) line(0, y, w, thin, color)
  }
  ctx.restore()
}
