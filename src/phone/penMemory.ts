/** 手机笔模式的设备偏好(方案手机 B / C,「我替你定的细节」第 12 条):三态 ——
 *   - 没见过笔(null):什么都不种,引擎第一次碰到 pointerType=pen 时自己打开笔模式(它每块画布各判一次);
 *   - 'on':见过笔、笔模式开着 → 每块白板一开就是笔模式 + 笔盒;
 *   - 'off':用户关过 → 每块白板一开就是手指画 + 底部工具岛,再碰到笔也不替用户打开(种 penDetected 正是为了这个:
 *     引擎只在 penDetected 为假时自动开笔模式)。
 *  只是设备偏好,不进白板文件(fileTools 不写 penMode)。只在手机档读写:平板照引擎原样。写不进去(隐私模式)就只活在本次会话。 */
const KEY = 'amx.phonePen'

export type PenPref = 'on' | 'off' | null

let memo: PenPref | undefined

export function readPenPref(): PenPref {
  if (memo !== undefined) return memo
  let v: string | null = null
  try {
    v = localStorage.getItem(KEY)
  } catch {
    /* 读不到 = 不知道:当没见过笔,不往下写 */
  }
  memo = v === 'on' || v === 'off' ? v : null
  return memo
}

export function writePenPref(v: 'on' | 'off'): void {
  if (memo === v) return
  memo = v
  try {
    localStorage.setItem(KEY, v)
  } catch {
    /* 存不下:本次会话内照样记着(memo) */
  }
}

/** 引擎此刻的两个字段 → 要记成什么。penDetected 为假(还没见过笔、也没种过)= 不记。 */
export const penPrefOf = (st: { penMode: boolean; penDetected: boolean }): 'on' | 'off' | null =>
  st.penDetected ? (st.penMode ? 'on' : 'off') : null

/** 挂载时要种进引擎的那一小片 appState;没见过笔 = 不种。 */
export const penSeed = (p: PenPref): { penMode: boolean; penDetected: true } | null =>
  p ? { penMode: p === 'on', penDetected: true } : null
