/** 这台设备有没有用过手写笔。电脑上「放大书写」只给用过笔的人(手机、平板一直有)。只记在本机。 */
import { useSyncExternalStore } from 'react'
import { readPenPref } from './phone/penMemory'

const KEY = 'amx.penSeen'
let seen: boolean | undefined
const waiting = new Set<() => void>()

function read(): boolean {
  if (seen !== undefined) return seen
  try {
    seen = localStorage.getItem(KEY) === '1' || readPenPref() !== null
  } catch {
    seen = false
  }
  return seen
}

export function notePen(): void {
  if (read()) return
  seen = true
  try {
    localStorage.setItem(KEY, '1')
  } catch {
    /* 存不下:本次会话内照样记着 */
  }
  for (const f of waiting) f()
}

export const usePenSeen = (): boolean => useSyncExternalStore((f) => { waiting.add(f); return () => waiting.delete(f) }, read, read)
