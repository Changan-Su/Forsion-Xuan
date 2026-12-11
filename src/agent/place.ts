/** Relative placement ("right_of r1, gap 40") and finding a free slot. Pure. */
import type { BoardPlacement } from './types'
import { boxesOverlap, type Box } from './geom'

export const DEFAULT_GAP = 60
export type Dir = 'right' | 'left' | 'down' | 'up'
const KEYS = [['right_of', 'right'], ['left_of', 'left'], ['below', 'down'], ['above', 'up']] as const

/** Placement keys present in `at`, in a fixed order. */
export function placementRefs(at: BoardPlacement | undefined): Array<{ key: (typeof KEYS)[number][0]; dir: Dir; ref: string }> {
  if (!at) return []
  const out: Array<{ key: (typeof KEYS)[number][0]; dir: Dir; ref: string }> = []
  for (const [key, dir] of KEYS) {
    const ref = at[key]
    if (typeof ref === 'string' && ref) out.push({ key, dir, ref })
  }
  return out
}

/** Top-left of a `w`×`h` box placed by `at`. `boxOf` returns the bounds of a (resolved) reference.
 *  A horizontal key (right_of / left_of) fixes x, a vertical key (below / above) fixes y; an axis without a key
 *  is centred on the reference of the other axis. Returns the primary direction (for collision nudging). */
export function placeRelative(
  at: BoardPlacement,
  w: number,
  h: number,
  boxOf: (ref: string) => Box,
): { x: number; y: number; dir: Dir } | null {
  const refs = placementRefs(at)
  if (!refs.length) return null
  const gap = typeof at.gap === 'number' && Number.isFinite(at.gap) ? at.gap : DEFAULT_GAP
  const horiz = refs.find((r) => r.dir === 'right' || r.dir === 'left')
  const vert = refs.find((r) => r.dir === 'down' || r.dir === 'up')
  let x: number | null = null
  let y: number | null = null
  if (horiz) {
    const b = boxOf(horiz.ref)
    x = horiz.dir === 'right' ? b.maxX + gap : b.minX - gap - w
    if (!vert) y = (b.minY + b.maxY) / 2 - h / 2
  }
  if (vert) {
    const b = boxOf(vert.ref)
    y = vert.dir === 'down' ? b.maxY + gap : b.minY - gap - h
    if (!horiz) x = (b.minX + b.maxX) / 2 - w / 2
  }
  return { x: x ?? 0, y: y ?? 0, dir: (horiz ?? vert)!.dir }
}

/** Move the box along `dir` until it no longer overlaps any obstacle (keeps `margin` clearance). */
export function nudgeFree(x: number, y: number, w: number, h: number, dir: Dir, obstacles: readonly Box[], margin = 24): { x: number; y: number } {
  for (let i = 0; i < 200; i++) {
    const box = { minX: x, minY: y, maxX: x + w, maxY: y + h }
    const hit = obstacles.find((o) => boxesOverlap(box, o, margin))
    if (!hit) break
    if (dir === 'right') x = hit.maxX + margin
    else if (dir === 'left') x = hit.minX - margin - w
    else if (dir === 'down') y = hit.maxY + margin
    else y = hit.minY - margin - h
  }
  return { x, y }
}
