/** 引擎工具的字母快捷键(这一版 fork 的真键位,取自引擎帮助框的键表)。
 *  快捷键表(ShortcutsDialog)和工具条的悬停提示共用这一份,别各写一张。
 *  数字键不在这里:它跟着工具条中段的顺序走(toolbarOrder.digitFor,用户能拖)。 */
export const TOOL_LETTERS = {
  selection: 'V',
  hand: 'H',
  rectangle: 'R',
  diamond: 'D',
  ellipse: 'O',
  arrow: 'A',
  line: 'L',
  freedraw: 'P',
  text: 'T',
  eraser: 'E',
  frame: 'F',
  laser: 'K',
  lock: 'Q',
} as const

export type LetterTool = keyof typeof TOOL_LETTERS
