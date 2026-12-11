/** Pure geometry for the agent core: boxes, outlines, intersections. No engine, no DOM. */
import type { El } from './types'

export type Pt = [number, number]
export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export const LINEAR = new Set(['arrow', 'line'])
export const CONTAINERS = new Set(['rectangle', 'ellipse', 'diamond'])
/** Bound text sits this far inside its container (Excalidraw BOUND_TEXT_PADDING). */
export const BOUND_TEXT_PADDING = 5
/** Gap between an orbit-bound arrow end and the shape outline (Excalidraw BASE_BINDING_GAP + strokeWidth / 2). */
export const bindingGap = (el: El): number => 5 + (el.strokeWidth ?? 2) / 2

const rotate = ([x, y]: Pt, [cx, cy]: Pt, angle: number): Pt => {
  if (!angle) return [x, y]
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]
}

export const center = (el: El): Pt => [el.x + el.width / 2, el.y + el.height / 2]

/** Absolute polyline of an arrow / line. */
export function absPoints(el: El): Pt[] {
  const pts = el.points?.length ? el.points : [[0, 0], [el.width, el.height]]
  const c = center(el)
  return pts.map(([px, py]) => rotate([el.x + px, el.y + py], c, el.angle ?? 0))
}

/** Outline polygon (convex) of a closed shape; ellipses are approximated with 24 sides. */
export function polygon(el: El): Pt[] {
  const { x, y, width: w, height: h } = el
  const c = center(el)
  let pts: Pt[]
  if (el.type === 'diamond') pts = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]]
  else if (el.type === 'ellipse') {
    pts = []
    for (let i = 0; i < 24; i++) {
      const t = (i / 24) * Math.PI * 2
      pts.push([c[0] + (w / 2) * Math.cos(t), c[1] + (h / 2) * Math.sin(t)])
    }
  } else pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
  return pts.map((p) => rotate(p, c, el.angle ?? 0))
}

export function boxOfPoints(pts: readonly Pt[]): Box {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [px, py] of pts) {
    if (px < minX) minX = px
    if (py < minY) minY = py
    if (px > maxX) maxX = px
    if (py > maxY) maxY = py
  }
  return { minX, minY, maxX, maxY }
}

export function bbox(el: El): Box {
  if (LINEAR.has(el.type) || el.type === 'freedraw') return boxOfPoints(absPoints(el))
  if (!el.angle) return { minX: el.x, minY: el.y, maxX: el.x + el.width, maxY: el.y + el.height }
  return boxOfPoints(polygon({ ...el, type: 'rectangle' }))
}

export function unionBox(boxes: Iterable<Box>): Box | null {
  let out: Box | null = null
  for (const b of boxes) {
    out = out
      ? { minX: Math.min(out.minX, b.minX), minY: Math.min(out.minY, b.minY), maxX: Math.max(out.maxX, b.maxX), maxY: Math.max(out.maxY, b.maxY) }
      : { ...b }
  }
  return out
}

export const boxesOverlap = (a: Box, b: Box, pad = 0): boolean =>
  a.minX < b.maxX + pad && b.minX < a.maxX + pad && a.minY < b.maxY + pad && b.minY < a.maxY + pad

export const boxContains = (outer: Box, inner: Box, tol = 0.5): boolean =>
  inner.minX >= outer.minX - tol && inner.minY >= outer.minY - tol && inner.maxX <= outer.maxX + tol && inner.maxY <= outer.maxY + tol

export const boxArea = (b: Box): number => Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY)

/** Shrink (negative grows) a convex polygon towards its centroid by `d` px. */
export function insetPolygon(poly: readonly Pt[], d: number): Pt[] {
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length
  const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length
  return poly.map(([px, py]) => {
    const dx = px - cx
    const dy = py - cy
    const len = Math.hypot(dx, dy) || 1
    const k = Math.max(0, len - d) / len
    return [cx + dx * k, cy + dy * k]
  })
}

/** Separating-axis test for two convex polygons; returns the smallest penetration depth (0 = no overlap). */
export function polygonOverlap(a: readonly Pt[], b: readonly Pt[]): number {
  let min = Infinity
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i]
      const [x2, y2] = poly[(i + 1) % poly.length]
      const nx = y2 - y1
      const ny = x1 - x2
      const len = Math.hypot(nx, ny)
      if (!len) continue
      let aMin = Infinity
      let aMax = -Infinity
      let bMin = Infinity
      let bMax = -Infinity
      for (const [px, py] of a) {
        const v = (px * nx + py * ny) / len
        aMin = Math.min(aMin, v)
        aMax = Math.max(aMax, v)
      }
      for (const [px, py] of b) {
        const v = (px * nx + py * ny) / len
        bMin = Math.min(bMin, v)
        bMax = Math.max(bMax, v)
      }
      const depth = Math.min(aMax, bMax) - Math.max(aMin, bMin)
      if (depth <= 0) return 0
      min = Math.min(min, depth)
    }
  }
  return min === Infinity ? 0 : min
}

/** Parameter t on p→q where it crosses a→b, or null. */
export function segmentHit(p: Pt, q: Pt, a: Pt, b: Pt): number | null {
  const rx = q[0] - p[0]
  const ry = q[1] - p[1]
  const sx = b[0] - a[0]
  const sy = b[1] - a[1]
  const den = rx * sy - ry * sx
  if (Math.abs(den) < 1e-9) return null
  const t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / den
  const u = ((a[0] - p[0]) * ry - (a[1] - p[1]) * rx) / den
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null
}

/** Does the polyline cross the polygon's outline? */
export function polylineCrossesPolygon(line: readonly Pt[], poly: readonly Pt[]): boolean {
  for (let i = 0; i + 1 < line.length; i++) {
    for (let j = 0; j < poly.length; j++) {
      if (segmentHit(line[i], line[i + 1], poly[j], poly[(j + 1) % poly.length]) !== null) return true
    }
  }
  return false
}

export function pointInPolygon([x, y]: Pt, poly: readonly Pt[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Where the segment focus→toward leaves `el`'s outline grown by `gap` (the exit point nearest `toward`).
 *  Falls back to `focus` when the segment never leaves the shape. */
export function outlineExit(el: El, focus: Pt, toward: Pt, gap: number): Pt {
  const c = center(el)
  const angle = el.angle ?? 0
  const f = rotate(focus, c, -angle)
  const t = rotate(toward, c, -angle)
  let best: number | null = null
  if (el.type === 'ellipse') {
    const rx = el.width / 2 + gap
    const ry = el.height / 2 + gap
    const dx = t[0] - f[0]
    const dy = t[1] - f[1]
    const ox = f[0] - c[0]
    const oy = f[1] - c[1]
    const A = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry)
    const B = 2 * ((ox * dx) / (rx * rx) + (oy * dy) / (ry * ry))
    const C = (ox * ox) / (rx * rx) + (oy * oy) / (ry * ry) - 1
    const disc = B * B - 4 * A * C
    if (A > 0 && disc >= 0) {
      for (const s of [(-B + Math.sqrt(disc)) / (2 * A), (-B - Math.sqrt(disc)) / (2 * A)]) {
        if (s >= 0 && s <= 1 && (best === null || s > best)) best = s
      }
    }
  } else {
    const local = { ...el, angle: 0 }
    const poly =
      el.type === 'diamond'
        ? grownDiamond(local, gap)
        : polygon({ ...local, type: 'rectangle', x: el.x - gap, y: el.y - gap, width: el.width + 2 * gap, height: el.height + 2 * gap })
    for (let i = 0; i < poly.length; i++) {
      const s = segmentHit(f, t, poly[i], poly[(i + 1) % poly.length])
      if (s !== null && (best === null || s > best)) best = s
    }
  }
  if (best === null) return focus
  return rotate([f[0] + (t[0] - f[0]) * best, f[1] + (t[1] - f[1]) * best], c, angle)
}

/** A diamond whose edges sit `gap` px outside the original edges. */
function grownDiamond(el: El, gap: number): Pt[] {
  const hw = el.width / 2
  const hh = el.height / 2
  // Moving each edge outward by `gap` scales the half-diagonals by (1 + gap * edgeLen / (hw * hh)).
  const k = hw && hh ? 1 + (gap * Math.hypot(hw, hh)) / (hw * hh) : 1
  const [cx, cy] = center(el)
  return [[cx, cy - hh * k], [cx + hw * k, cy], [cx, cy + hh * k], [cx - hw * k, cy]]
}

/** Midpoint of a polyline by Excalidraw's rule for arrow labels: the middle point for an odd count,
 *  the middle of the middle segment otherwise. */
export function labelAnchor(pts: readonly Pt[]): Pt {
  if (pts.length === 0) return [0, 0]
  if (pts.length % 2 === 1) return pts[(pts.length - 1) >> 1]
  const a = pts[pts.length / 2 - 1]
  const b = pts[pts.length / 2]
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
}
