import { z } from 'zod'

export const hex = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i)
  .transform((c) => c.toLowerCase())
export const channels = ['pen', 'highlight', 'line', 'shape', 'fill'] as const
export type Channel = (typeof channels)[number]
export function channelFor(tool: string, highlight: boolean): Channel | undefined {
  if (tool === 'freedraw') return highlight ? 'highlight' : 'pen'
  if (['rectangle', 'ellipse', 'diamond'].includes(tool)) return 'shape'
  if (['line', 'arrow'].includes(tool)) return 'line'
}
const colors = z.array(hex)
const palette = z
  .object({
    pool: colors,
    slots: z.partialRecord(z.enum(channels), z.array(hex.nullable()).length(5)),
    recent: z.partialRecord(z.enum(channels), colors),
  })
  .strict()
export type Palette = z.infer<typeof palette>
export const paletteKey = 'amx.inkPalette.v1'
export const emptyPalette = (): Palette => ({ pool: [], slots: {}, recent: {} })
export function readPalette(): Palette | null {
  try {
    const raw = localStorage.getItem(paletteKey)
    return raw === null ? emptyPalette() : palette.parse(JSON.parse(raw))
  } catch {
    return null
  }
}
export function slotsFor(p: Palette, id: Channel, pinned?: readonly string[] | null) {
  const defaults =
    id === 'highlight'
      ? ['#ffd43b', '#ffa96e', '#f898b6', '#9edb88', '#82cdf1']
      : ['#1e1e1e', '#1971c2', '#e03131', '#2f9e44', '#9860ce']
  return p.slots[id] ?? defaults.map((c, i) => hex.safeParse(pinned?.[i]).data ?? c)
}
export function savePalette(change: (p: Palette) => void) {
  const current = readPalette()
  if (!current) return false
  change(current)
  try {
    localStorage.setItem(paletteKey, JSON.stringify(palette.parse(current)))
    window.dispatchEvent(new Event(paletteKey))
    return true
  } catch {
    return false
  }
}
