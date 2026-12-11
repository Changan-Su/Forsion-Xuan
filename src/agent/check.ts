/** Layout issues the agent should look at: label overflow, overlapping shapes, arrows through shapes. Pure. */
import type { BoardLayoutIssue, El, SceneLike } from './types'
import {
  BOUND_TEXT_PADDING,
  LINEAR,
  absPoints,
  bbox,
  boxArea,
  boxContains,
  insetPolygon,
  polygon,
  polygonOverlap,
  polylineCrossesPolygon,
  type Box,
} from './geom'

/** Shapes that take part in overlap / crossing checks. Frames, linear elements, freedraw and bound text do not. */
const SOLID = new Set(['rectangle', 'ellipse', 'diamond', 'text', 'image', 'embeddable', 'iframe'])
const TOL = 2

/** Inner box Excalidraw lays bound text into (getBoundTextMaxWidth / MaxHeight). */
export function labelRoom(container: El): { w: number; h: number } {
  const p = BOUND_TEXT_PADDING * 2
  if (container.type === 'ellipse') return { w: Math.round((container.width / 2) * Math.SQRT2) - p, h: Math.round((container.height / 2) * Math.SQRT2) - p }
  if (container.type === 'diamond') return { w: Math.round(container.width / 2) - p, h: Math.round(container.height / 2) - p }
  return { w: container.width - p, h: container.height - p }
}

const r = (n: number) => Math.round(n)
const solidOf = (el: El): boolean => SOLID.has(el.type) && !(el.type === 'text' && el.containerId)

export function checkScene(scene: SceneLike, onlyIds?: readonly string[]): BoardLayoutIssue[] {
  const live = (scene.elements ?? []).filter((e) => e && !e.isDeleted)
  const byId = new Map(live.map((e) => [e.id, e]))
  const only = onlyIds?.length ? new Set(onlyIds) : null
  const involves = (...ids: string[]) => !only || ids.some((id) => only.has(id))
  const issues: BoardLayoutIssue[] = []

  // overflow: bound text larger than the room its container gives it; for a connector, a label longer than the
  // connector itself (it then hides the line and its arrowhead).
  for (const t of live) {
    if (t.type !== 'text' || !t.containerId) continue
    const c = byId.get(t.containerId)
    if (!c || !involves(c.id, t.id)) continue
    if (LINEAR.has(c.type)) {
      const pts = absPoints(c)
      let len = 0
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
      const dx = pts[pts.length - 1][0] - pts[0][0]
      const dy = pts[pts.length - 1][1] - pts[0][1]
      const d = Math.hypot(dx, dy) || 1
      const along = (Math.abs(dx) / d) * t.width + (Math.abs(dy) / d) * t.height
      if (along + 16 > len) {
        issues.push({ kind: 'overflow', ids: [c.id], note: `label of ${c.type} ${c.id} (${r(along)} px along it) is longer than the ${c.type} (${r(len)} px); move the connected shapes apart or shorten the label` })
      }
      continue
    }
    const room = labelRoom(c)
    if (t.width > room.w + TOL || t.height > room.h + TOL) {
      issues.push({
        kind: 'overflow',
        ids: [c.id],
        note: `label of ${c.id} needs ${r(t.width)}×${r(t.height)} but its ${c.type} (${r(c.width)}×${r(c.height)}) only fits ${Math.max(0, r(room.w))}×${Math.max(0, r(room.h))}; enlarge it or shorten the label`,
      })
    }
  }

  // overlap: two solid shapes intersecting. A shape fully inside a much larger one is a deliberate zone / backdrop,
  // members of one group are composed on purpose.
  const solids = live.filter(solidOf).map((e) => ({ e, box: bbox(e), poly: insetPolygon(polygon(e), 1) }))
  const sameGroup = (a: El, b: El) => (a.groupIds ?? []).some((g) => (b.groupIds ?? []).includes(g))
  const isZone = (outer: { box: Box }, inner: { box: Box }) => boxContains(outer.box, inner.box) && boxArea(outer.box) >= 1.5 * boxArea(inner.box)
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i]
      const b = solids[j]
      if (!involves(a.e.id, b.e.id) || sameGroup(a.e, b.e)) continue
      if (a.box.maxX <= b.box.minX || b.box.maxX <= a.box.minX || a.box.maxY <= b.box.minY || b.box.maxY <= a.box.minY) continue
      if (isZone(a, b) || isZone(b, a)) continue
      const depth = polygonOverlap(a.poly, b.poly)
      if (depth > TOL) issues.push({ kind: 'overlap', ids: [a.e.id, b.e.id], note: `${a.e.id} (${a.e.type}) and ${b.e.id} (${b.e.type}) overlap by ~${r(depth)} px` })
    }
  }

  // arrow_crosses: a connector passing through a shape that is not one of its bound ends (nor a zone around them).
  for (const a of live) {
    if (!LINEAR.has(a.type)) continue
    const ends = [a.startBinding?.elementId, a.endBinding?.elementId].filter((x): x is string => !!x)
    const endBoxes = ends.map((id) => byId.get(id)).filter((x): x is El => !!x).map(bbox)
    const line = absPoints(a)
    for (const s of solids) {
      if (ends.includes(s.e.id) || s.e.id === a.id || !involves(a.id, s.e.id)) continue
      if (s.e.containerId === a.id) continue
      if (endBoxes.some((b) => boxContains(s.box, b))) continue
      if (polylineCrossesPolygon(line, insetPolygon(polygon(s.e), 3))) {
        issues.push({ kind: 'arrow_crosses', ids: [a.id, s.e.id], note: `${a.type} ${a.id} passes through ${s.e.type} ${s.e.id}; move one of them or route around it` })
      }
    }
  }
  return issues
}
