/** Layered ("Sugiyama-lite") layout for node + edge graphs. Pure: node sizes come in, top-left positions go out.
 *  Steps: break cycles → longest-path ranks (sources pulled next to their first successor) → barycenter ordering
 *  → coordinates with neighbour alignment. LR puts ranks in columns, TB in rows. */

export interface LayoutNode {
  key: string
  w: number
  h: number
}
export interface LayoutEdge {
  from: string
  to: string
}
export interface LayoutOptions {
  direction?: 'LR' | 'TB'
  /** Gap between ranks (columns for LR). */
  rankGap?: number
  /** Gap between nodes of the same rank. */
  nodeGap?: number
}
export interface LayoutResult {
  pos: Map<string, { x: number; y: number }>
  width: number
  height: number
  rank: Map<string, number>
}

export function layeredLayout(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], opts: LayoutOptions = {}): LayoutResult {
  const dir = opts.direction === 'TB' ? 'TB' : 'LR'
  const rankGap = opts.rankGap ?? (dir === 'LR' ? 110 : 90)
  const nodeGap = opts.nodeGap ?? (dir === 'LR' ? 50 : 70)
  const keys = nodes.map((n) => n.key)
  const known = new Set(keys)
  const size = new Map(nodes.map((n) => [n.key, n]))
  const es = edges.filter((e) => known.has(e.from) && known.has(e.to) && e.from !== e.to)

  // 1. Break cycles: DFS in input order, edges to a node on the stack are reversed for ranking.
  const out = new Map<string, string[]>(keys.map((k) => [k, []]))
  for (const e of es) out.get(e.from)!.push(e.to)
  const state = new Map<string, 1 | 2>()
  const dag: LayoutEdge[] = []
  const seen = new Set<string>()
  const visit = (k: string) => {
    state.set(k, 1)
    for (const t of out.get(k)!) {
      const key = k + '\u0000' + t
      if (state.get(t) === 1) {
        if (!seen.has(t + '\u0000' + k)) dag.push({ from: t, to: k })
      } else {
        if (!seen.has(key)) dag.push({ from: k, to: t })
        if (!state.has(t)) visit(t)
      }
      seen.add(key)
    }
    state.set(k, 2)
  }
  for (const k of keys) if (!state.has(k)) visit(k)

  // 2. Longest-path ranks.
  const preds = new Map<string, string[]>(keys.map((k) => [k, []]))
  const succs = new Map<string, string[]>(keys.map((k) => [k, []]))
  for (const e of dag) {
    if (!succs.get(e.from)!.includes(e.to)) succs.get(e.from)!.push(e.to)
    if (!preds.get(e.to)!.includes(e.from)) preds.get(e.to)!.push(e.from)
  }
  const rank = new Map<string, number>()
  const rankOf = (k: string, guard = 0): number => {
    const r = rank.get(k)
    if (r !== undefined) return r
    const ps = preds.get(k)!
    const v = ps.length && guard < keys.length ? Math.max(...ps.map((p) => rankOf(p, guard + 1) + 1)) : 0
    rank.set(k, v)
    return v
  }
  for (const k of keys) rankOf(k)
  // Sources sit right before their nearest successor instead of all crowding rank 0.
  for (const k of keys) {
    const ss = succs.get(k)!
    if (!preds.get(k)!.length && ss.length) rank.set(k, Math.max(0, Math.min(...ss.map((s) => rank.get(s)!)) - 1))
  }

  // 3. Order within ranks: input order, then barycenter sweeps.
  const maxRank = Math.max(0, ...rank.values())
  const layers: string[][] = Array.from({ length: maxRank + 1 }, () => [])
  for (const k of keys) layers[rank.get(k)!].push(k)
  const posIn = new Map<string, number>()
  const reindex = () => layers.forEach((l) => l.forEach((k, i) => posIn.set(k, i)))
  reindex()
  // Sweeping down orders a rank by its predecessors' positions, sweeping up by its successors'.
  const neighbours = (k: string, down: boolean) => (down ? preds : succs).get(k)!
  for (let sweep = 0; sweep < 6; sweep++) {
    const down = sweep % 2 === 0
    const order = down ? layers.slice(1) : layers.slice(0, -1).reverse()
    for (const layer of order) {
      const bary = new Map<string, number>()
      for (const k of layer) {
        const ns = neighbours(k, down)
        bary.set(k, ns.length ? ns.reduce((s, n) => s + posIn.get(n)!, 0) / ns.length : posIn.get(k)!)
      }
      layer.sort((a, b) => bary.get(a)! - bary.get(b)! || posIn.get(a)! - posIn.get(b)!)
      layer.forEach((k, i) => posIn.set(k, i))
    }
  }

  // 4. Coordinates. "main" = along the rank axis, "cross" = within a rank.
  const mainSize = (k: string) => (dir === 'LR' ? size.get(k)!.w : size.get(k)!.h)
  const crossSize = (k: string) => (dir === 'LR' ? size.get(k)!.h : size.get(k)!.w)
  const layerMain: number[] = []
  let cursor = 0
  for (const layer of layers) {
    layerMain.push(cursor)
    cursor += Math.max(0, ...layer.map(mainSize)) + rankGap
  }
  // Cross axis: centres; start stacked and centred, then pull towards neighbours while keeping order + gaps.
  const cross = new Map<string, number>()
  for (const layer of layers) {
    const total = layer.reduce((s, k) => s + crossSize(k), 0) + nodeGap * Math.max(0, layer.length - 1)
    let c = -total / 2
    for (const k of layer) {
      cross.set(k, c + crossSize(k) / 2)
      c += crossSize(k) + nodeGap
    }
  }
  const pack = (layer: string[], want: Map<string, number>) => {
    // Keep order, enforce min separation, stay as close to `want` as a forward + backward pass allows.
    const c = layer.map((k) => want.get(k)!)
    for (let i = 1; i < layer.length; i++) {
      const min = c[i - 1] + (crossSize(layer[i - 1]) + crossSize(layer[i])) / 2 + nodeGap
      if (c[i] < min) c[i] = min
    }
    for (let i = layer.length - 2; i >= 0; i--) {
      const max = c[i + 1] - (crossSize(layer[i + 1]) + crossSize(layer[i])) / 2 - nodeGap
      if (c[i] > max) c[i] = max
    }
    // The backward pass may have broken a gap at the front: shift the whole layer so the mean matches `want`.
    for (let i = 1; i < layer.length; i++) {
      const min = c[i - 1] + (crossSize(layer[i - 1]) + crossSize(layer[i])) / 2 + nodeGap
      if (c[i] < min) c[i] = min
    }
    layer.forEach((k, i) => cross.set(k, c[i]))
  }
  for (let iter = 0; iter < 4; iter++) {
    for (const [li, layer] of layers.entries()) {
      if (iter % 2 === 1 && li === 0) continue
      const want = new Map<string, number>()
      for (const k of layer) {
        const ns = [...preds.get(k)!, ...succs.get(k)!]
        want.set(k, ns.length ? ns.reduce((s, n) => s + cross.get(n)!, 0) / ns.length : cross.get(k)!)
      }
      pack(layer, want)
    }
  }

  const pos = new Map<string, { x: number; y: number }>()
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [li, layer] of layers.entries()) {
    const colMain = Math.max(0, ...layer.map(mainSize))
    for (const k of layer) {
      const n = size.get(k)!
      const m = layerMain[li] + (colMain - mainSize(k)) / 2
      const c = cross.get(k)! - crossSize(k) / 2
      const x = dir === 'LR' ? m : c
      const y = dir === 'LR' ? c : m
      pos.set(k, { x, y })
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x + n.w)
      maxY = Math.max(maxY, y + n.h)
    }
  }
  if (!pos.size) return { pos, width: 0, height: 0, rank }
  for (const p of pos.values()) {
    p.x = Math.round(p.x - minX)
    p.y = Math.round(p.y - minY)
  }
  return { pos, width: Math.round(maxX - minX), height: Math.round(maxY - minY), rank }
}
