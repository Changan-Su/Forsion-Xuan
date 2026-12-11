/** 选框 / 控制点 / 画框与绑定高亮的颜色(12-11 方案 A):用 DESIGN 的指示色 `--signal`
 *  (经典 / 墨色下是柔蓝,其余配色跟主题色,用户在设置里另选的强调色优先),不用引擎蓝,也不用近黑。
 *
 *  出口是引擎现成的宿主回调:fork 画这些东西时调 `tl(背景色, 透明度)` → `host.getHighlightColor(...)`,
 *  返回 undefined 才落回引擎的 rgba(0,118,255)(见 prepare.ts)。不用改预编译包。
 *
 *  ⚠️ 深色档的交互画布有一层 CSS 滤镜 `invert(93%) hue-rotate(180deg)`(引擎的 --theme-filter,别动它),
 *     直接给 --signal 会被反成另一种颜色。所以深色时先过一遍这层滤镜的逆运算,画出来正好是 --signal。
 *  ⚠️ 这个回调是全局的(引擎只认一个宿主),同一窗口里的 Better PDF 批注面也走它。深浅只由白板视图报
 *     (setBoardSignalTheme = 应用的明暗):批注面常年是浅色,让它报会把已开着的深色白板的选框带偏(Codex 评审)。
 *     批注面在深色应用里拿到的是补偿过的颜色,画在不反相的浅色面上是一支偏深的同色系蓝,能接受。 */

export type Rgb = [number, number, number]

let dark = false
let cache: { key: string; rgb: Rgb | null } | null = null
let probe: HTMLElement | null = null

export function setBoardSignalTheme(theme: 'light' | 'dark' | string | undefined): void {
  dark = theme === 'dark'
}

/** 主题色 / 配色 / 明暗换了才重读:看根节点的几个属性(宿主把自定义强调色内联在根的 style 上)。 */
function rootKey(): string {
  const r = document.documentElement
  return `${r.getAttribute('data-mode')}|${r.getAttribute('data-skin')}|${r.getAttribute('data-theme')}|${r.getAttribute('style') ?? ''}`
}

function parseRgb(s: string): Rgb | null {
  const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** canvas 不认 var(),拿一个看不见的探针把 token 算成具体颜色。token 不存在(老宿主)就返回 null。 */
export function resolveCssColor(token: string): Rgb | null {
  if (!probe || !probe.isConnected) {
    probe = document.createElement('span')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none'
    document.body.appendChild(probe)
  }
  probe.style.color = `var(${token}, transparent)`
  const c = getComputedStyle(probe).color
  return /rgba?\([^)]*,\s*0\)$/.test(c) || c === 'transparent' ? null : parseRgb(c)
}

/** 每帧都会调,按根节点属性缓存。 */
function signalRgb(): Rgb | null {
  const key = rootKey()
  if (cache?.key === key) return cache.rgb
  const rgb = resolveCssColor('--signal')
  cache = { key, rgb }
  return rgb
}

export const isDarkMode = (): boolean => document.documentElement.getAttribute('data-mode') === 'dark'
export const rgbHex = ([r, g, b]: Rgb): string => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')

// 引擎深色滤镜 = invert(93%) 之后 hue-rotate(180deg),都按 sRGB 通道算(CSS 滤镜函数的口径)。
const INVERT = 0.93
const HUE180 = [
  [0.213 - 0.787, 0.715 + 0.715, 0.072 + 0.072],
  [0.213 + 0.213, 0.715 - 0.285, 0.072 + 0.072],
  [0.213 + 0.213, 0.715 + 0.715, 0.072 - 0.928],
]

function inverse3(m: number[][]): number[][] {
  const [[a, b, c], [d, e, f], [g, h, i]] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ]
}
const HUE180_INV = inverse3(HUE180)
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** 给出一个颜色 x,使得引擎深色滤镜作用后 ≈ target。逐通道:滤镜 = M·(0.93 − 0.86x),逆过来 x = (0.93 − M⁻¹·target) / 0.86。
 *  算出来越界就夹住(极饱和的颜色反不回去,只能近似)。导出给测试。 */
export function preInvert(target: Rgb): Rgb {
  const t = target.map((v) => v / 255)
  const y = HUE180_INV.map((row) => row[0] * t[0] + row[1] * t[1] + row[2] * t[2])
  return y.map((v) => Math.round(clamp01((INVERT - v) / (2 * INVERT - 1)) * 255)) as Rgb
}

/** 滤镜正向(给测试核对逆运算)。 */
export function darkFilter(x: Rgb): Rgb {
  const y = x.map((v) => INVERT - (2 * INVERT - 1) * (v / 255))
  return HUE180.map((row) => Math.round(clamp01(row[0] * y[0] + row[1] * y[1] + row[2] * y[2]) * 255)) as Rgb
}

/** 引擎的 getHighlightColor(背景色, 透明度)。宿主没有 --signal 时返回 undefined,引擎用它自己的蓝。 */
export function boardHighlightColor(_bg: string, alpha = 1): string | undefined {
  if (typeof document === 'undefined') return undefined
  const rgb = signalRgb()
  if (!rgb) return undefined
  const [r, g, b] = dark ? preInvert(rgb) : rgb
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
