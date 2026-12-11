/** Which elements a render covers. Pure. */
import type { El, RenderOptions } from './types'

/** The whole scene, one frame (frame + its children), or the given ids plus what belongs to them: bound text,
 *  frame children, and connectors whose both bound ends are in the set (with their labels). Scene order is kept. */
export function selectForRender(elements: readonly El[], opts: Pick<RenderOptions, 'frame' | 'ids'> = {}): { elements: El[]; frame: El | null } {
  const live = elements.filter((e) => e && !e.isDeleted)
  if (opts.frame) {
    const frame = live.find((e) => e.id === opts.frame && (e.type === 'frame' || e.type === 'magicframe'))
    if (!frame) return { elements: [], frame: null }
    const inside = new Set([frame.id, ...live.filter((e) => e.frameId === frame.id).map((e) => e.id)])
    for (const e of live) if (e.containerId && inside.has(e.containerId)) inside.add(e.id)
    return { elements: live.filter((e) => inside.has(e.id)), frame }
  }
  if (!opts.ids?.length) return { elements: live, frame: null }
  const byId = new Map(live.map((e) => [e.id, e]))
  const set = new Set<string>()
  for (const id of opts.ids) {
    const e = byId.get(id)
    if (!e) continue
    // A bound label stands for its container.
    set.add(e.containerId && byId.has(e.containerId) ? e.containerId : e.id)
  }
  for (const e of live) if (e.frameId && set.has(e.frameId)) set.add(e.id)
  for (const e of live) {
    if (e.type !== 'arrow' && e.type !== 'line') continue
    const s = e.startBinding?.elementId
    const t = e.endBinding?.elementId
    if (s && t && set.has(s) && set.has(t)) set.add(e.id)
  }
  for (const e of live) if (e.containerId && set.has(e.containerId)) set.add(e.id)
  return { elements: live.filter((e) => set.has(e.id)), frame: null }
}
