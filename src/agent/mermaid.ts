/** Offline Mermaid → graph. The bundled Excalidraw fork takes its Mermaid parser from the Obsidian host
 *  (`getMermaid()`), which Xuan does not ship, so the common subsets are parsed here and laid out like `graph`:
 *  - `flowchart` / `graph` (TD / TB / LR / RL / BT): node shapes, chains, `&`, edge labels, dotted / thick edges,
 *    `---` lines, `<-->`, `style id fill:…,stroke:…,color:…`; subgraph / class / click lines are ignored.
 *  - `stateDiagram` / `stateDiagram-v2`: `A --> B : label`, `[*]` start / end, `state "Name" as A`.
 *  Anything else → an error that tells the model to use `graph` instead. Pure. */
import type { BoardStyle } from './types'

export interface ParsedNode {
  id: string
  label: string
  shape: 'rectangle' | 'ellipse' | 'diamond'
  style?: BoardStyle
  /** Start / end pseudo-state: drawn as a small filled dot. */
  terminal?: 'start' | 'end'
}
export interface ParsedEdge {
  from: string
  to: string
  label?: string
  kind: 'arrow' | 'line'
  both?: boolean
  style?: BoardStyle
}
export interface ParsedGraph {
  direction: 'LR' | 'TB'
  nodes: ParsedNode[]
  edges: ParsedEdge[]
}

interface Line {
  n: number
  t: string
}
type Parsed = { graph: ParsedGraph; errors: string[] }

const clip = (s: string) => (s.length > 40 ? s.slice(0, 40) + '…' : s)

/** Statements it cannot read are errors (naming the line), never silently dropped. */
export function parseMermaid(src: string): { graph?: ParsedGraph; error?: string } {
  const lines: Line[] = src
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l, i) => ({ n: i + 1, t: l.replace(/%%.*$/, '').trim() }))
    .filter((l) => l.t)
  const head = lines[0]?.t ?? ''
  const kind = /^(\w[\w-]*)/.exec(head)?.[1] ?? ''
  let parsed: Parsed | null = null
  if (kind === 'flowchart' || kind === 'graph') parsed = parseFlowchart(head, lines.slice(1))
  else if (kind === 'stateDiagram' || kind === 'stateDiagram-v2') parsed = parseState(lines.slice(1))
  if (parsed) {
    if (parsed.errors.length) return { error: parsed.errors.slice(0, 3).join('; ') + (parsed.errors.length > 3 ? `; and ${parsed.errors.length - 3} more` : '') }
    return { graph: parsed.graph }
  }
  return {
    error: `mermaid "${kind || head.slice(0, 20)}" is not supported offline (flowchart / graph and stateDiagram are); draw it with "graph" (nodes + edges) or ops instead`,
  }
}

const unquote = (s: string): string => {
  const t = s.trim()
  return (t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t).replace(/<br\s*\/?>/gi, '\n').replace(/\\n/g, '\n').trim()
}

// Longest delimiters first so `((` wins over `(`.
const SHAPES: Array<[string, string, ParsedNode['shape']]> = [
  ['(((', ')))', 'ellipse'],
  ['((', '))', 'ellipse'],
  ['([', '])', 'rectangle'],
  ['[[', ']]', 'rectangle'],
  ['[(', ')]', 'rectangle'],
  ['{{', '}}', 'diamond'],
  ['[/', '/]', 'rectangle'],
  ['[\\', '\\]', 'rectangle'],
  ['[/', '\\]', 'rectangle'],
  ['[\\', '/]', 'rectangle'],
  ['[', ']', 'rectangle'],
  ['(', ')', 'rectangle'],
  ['{', '}', 'diamond'],
  ['>', ']', 'rectangle'],
]

function parseFlowchart(head: string, body: Line[]): Parsed {
  const d = /\b(TD|TB|LR|RL|BT)\b/.exec(head)?.[1] ?? 'TB'
  const g: ParsedGraph = { direction: d === 'LR' || d === 'RL' ? 'LR' : 'TB', nodes: [], edges: [] }
  const errors: string[] = []
  const byId = new Map<string, ParsedNode>()
  const node = (id: string, label?: string, shape?: ParsedNode['shape']): string => {
    let n = byId.get(id)
    if (!n) {
      n = { id, label: label ?? id, shape: shape ?? 'rectangle' }
      byId.set(id, n)
      g.nodes.push(n)
    } else if (label !== undefined) {
      n.label = label
      if (shape) n.shape = shape
    }
    return id
  }
  /** One node reference with an optional shape: `A`, `A[text]`, `A((text))`, `A{"text"}`. Returns rest of string. */
  const readNode = (s: string): { id: string; rest: string } | null => {
    // No `-` / `.` in ids: `A-->B` must not read as node "A--".
    const m = /^([\p{L}\p{N}_]+)/u.exec(s)
    if (!m) return null
    const id = m[1]
    let rest = s.slice(id.length)
    for (const [open, close, shape] of SHAPES) {
      if (!rest.startsWith(open)) continue
      const end = rest.indexOf(close, open.length)
      if (end < 0) continue
      node(id, unquote(rest.slice(open.length, end)), shape)
      return { id, rest: rest.slice(end + close.length).trim() }
    }
    node(id)
    return { id, rest: rest.trim() }
  }
  const readGroup = (s: string): { ids: string[]; rest: string } | null => {
    const ids: string[] = []
    let rest = s
    for (;;) {
      const r = readNode(rest)
      if (!r) return ids.length ? { ids, rest } : null
      ids.push(r.id)
      rest = r.rest
      if (!rest.startsWith('&')) return { ids, rest }
      rest = rest.slice(1).trim()
    }
  }
  // Edge operator, optionally with inline text (`-- text -->`, `-. text .->`, `== text ==>`) or `|text|` after it.
  const EDGE = /^(<)?(-{2,}|={2,}|-\.+-?|-\.-)(>|o|x|-)?\s*/
  const INLINE = /^(<)?(--|==|-\.)\s+(.+?)\s+(-{2,}>|={2,}>|\.-+>|-{3,}|={3,}|\.-+)\s*/
  const readEdge = (s: string): { edge: Omit<ParsedEdge, 'from' | 'to'>; rest: string } | null => {
    let label: string | undefined
    let op: string
    let rest: string
    let both = false
    const inline = INLINE.exec(s)
    if (inline) {
      both = !!inline[1]
      label = unquote(inline[3])
      op = inline[2] + inline[4]
      rest = s.slice(inline[0].length)
    } else {
      const m = EDGE.exec(s)
      if (!m) return null
      both = !!m[1]
      op = m[2] + (m[3] ?? '')
      rest = s.slice(m[0].length)
      const pipe = /^\|([^|]*)\|\s*/.exec(rest)
      if (pipe) {
        label = unquote(pipe[1])
        rest = rest.slice(pipe[0].length)
      }
    }
    const arrow = /[>ox]$/.test(op)
    const style: BoardStyle = {}
    if (op.includes('.')) style.strokeStyle = 'dashed'
    if (op.startsWith('=')) style.strokeWidth = 4
    return { edge: { label: label || undefined, kind: arrow ? 'arrow' : 'line', both: both && arrow, style: Object.keys(style).length ? style : undefined }, rest }
  }
  const statements = body.flatMap(({ n, t }) => t.split(';').map((raw) => ({ n, raw: raw.trim() })).filter((x) => x.raw))
  for (const { n, raw } of statements) {
    if (/^(subgraph|end$|direction\b|classDef\b|class\b|click\b|linkStyle\b|accTitle|accDescr)/.test(raw)) continue
    const st = /^style\s+(\S+)\s+(.+)$/.exec(raw)
    if (st) {
      const n = byId.get(st[1]) ?? byId.get(node(st[1]))!
      const style: BoardStyle = { ...n.style }
      for (const part of st[2].split(',')) {
        const [k, v] = part.split(':').map((x) => x.trim())
        if (!v) continue
        if (k === 'fill') style.backgroundColor = v
        else if (k === 'stroke') style.strokeColor = v
        else if (k === 'stroke-width') style.strokeWidth = parseFloat(v) || undefined
        else if (k === 'stroke-dasharray') style.strokeStyle = 'dashed'
      }
      n.style = style
      continue
    }
    let cur = readGroup(raw)
    if (!cur) {
      errors.push(`line ${n}: cannot read "${clip(raw)}"`)
      continue
    }
    for (;;) {
      const e = readEdge(cur.rest)
      if (!e) break
      const next = readGroup(e.rest)
      if (!next) break
      for (const from of cur.ids) for (const to of next.ids) g.edges.push({ from, to, ...e.edge })
      cur = next
    }
    if (cur.rest.trim()) {
      errors.push(`line ${n}: cannot read "${clip(cur.rest.trim())}" (node ids are letters, digits and _; edges are -->, ---, -.->, ==> with an optional |label|)`)
    }
  }
  return { graph: g, errors }
}

function parseState(body: Line[]): Parsed {
  const g: ParsedGraph = { direction: 'TB', nodes: [], edges: [] }
  const errors: string[] = []
  let inNote = false
  const byId = new Map<string, ParsedNode>()
  const node = (id: string, side: 'from' | 'to'): string => {
    if (id === '[*]') {
      // One start and one end pseudo-state per diagram, like Mermaid's top-level scope.
      const key = side === 'from' ? '__start' : '__end'
      if (!byId.has(key)) {
        const n: ParsedNode = { id: key, label: '', shape: 'ellipse', terminal: side === 'from' ? 'start' : 'end' }
        byId.set(key, n)
        g.nodes.push(n)
      }
      return key
    }
    if (!byId.has(id)) {
      const n: ParsedNode = { id, label: id, shape: 'rectangle' }
      byId.set(id, n)
      g.nodes.push(n)
    }
    return id
  }
  for (const { n, t: raw } of body) {
    if (inNote) {
      if (/^end\s+note$/.test(raw)) inNote = false
      continue
    }
    if (/^note\b/.test(raw)) {
      inNote = !raw.includes(':')
      continue
    }
    if (/^direction\s+(LR|RL)/.test(raw)) g.direction = 'LR'
    if (/^(direction\b|classDef\b|class\b|hide\b|accTitle|accDescr|--$)/.test(raw)) continue
    if (/^state\b.*\{\s*$/.test(raw) || raw === '}') {
      errors.push(`line ${n}: composite states ("state X { … }") are not supported offline; flatten them`)
      continue
    }
    const decl = /^state\s+([\p{L}\p{N}_]+)\s*(?:<<(\w+)>>)?$/u.exec(raw)
    if (decl) {
      const node0 = byId.get(node(decl[1], 'to'))!
      if (decl[2] === 'choice') {
        node0.shape = 'diamond'
        node0.label = ''
      }
      continue
    }
    const alias = /^state\s+"([^"]+)"\s+as\s+(\S+)/.exec(raw)
    if (alias) {
      byId.get(node(alias[2], 'to'))!.label = alias[1]
      continue
    }
    const tr = /^(\[\*\]|[\p{L}\p{N}_]+)\s*-->\s*(\[\*\]|[\p{L}\p{N}_]+)\s*(?::\s*(.+))?$/u.exec(raw)
    if (tr) {
      g.edges.push({ from: node(tr[1], 'from'), to: node(tr[2], 'to'), label: tr[3] ? unquote(tr[3]) : undefined, kind: 'arrow' })
      continue
    }
    const desc = /^([\p{L}\p{N}_]+)\s*:\s*(.+)$/u.exec(raw)
    if (desc) {
      const s = byId.get(node(desc[1], 'to'))!
      s.label = s.label === desc[1] ? `${desc[1]}\n${unquote(desc[2])}` : `${s.label}\n${unquote(desc[2])}`
      continue
    }
    errors.push(`line ${n}: cannot read "${clip(raw)}"`)
  }
  return { graph: g, errors }
}
