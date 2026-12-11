/** Agent core types. The Board* types are a structural copy of the wire contract
 *  (Genesis tangu-agent/src/contracts/board.ts); Xuan cannot import Genesis, so keep both in step. */

export const BOARD_SHAPES = ['rectangle', 'ellipse', 'diamond', 'text', 'arrow', 'line', 'frame'] as const
export type BoardShape = (typeof BOARD_SHAPES)[number]

export interface BoardStyle {
  strokeColor?: string
  backgroundColor?: string
  fillStyle?: 'solid' | 'hachure' | 'cross-hatch' | 'zigzag'
  strokeWidth?: number
  strokeStyle?: 'solid' | 'dashed' | 'dotted'
  roughness?: number
  opacity?: number
  fontSize?: number
  textAlign?: 'left' | 'center' | 'right'
}

/** Relative placement. Ids may be real element ids or tempIds created earlier in the same batch. Default gap 60. */
export interface BoardPlacement {
  right_of?: string
  left_of?: string
  below?: string
  above?: string
  gap?: number
}

export type BoardOp =
  | {
      op: 'add'
      tempId?: string
      id?: string
      type: BoardShape
      label?: string
      text?: string
      x?: number
      y?: number
      width?: number
      height?: number
      at?: BoardPlacement
      style?: BoardStyle
      frame?: string
      from?: string
      to?: string
    }
  | {
      op: 'update'
      id: string
      label?: string
      text?: string
      x?: number
      y?: number
      width?: number
      height?: number
      style?: BoardStyle
    }
  | { op: 'delete'; ids: string[] }
  | { op: 'connect'; tempId?: string; from: string; to: string; label?: string; kind?: 'arrow' | 'line'; style?: BoardStyle }
  | { op: 'group'; ids: string[] }
  | { op: 'move'; ids: string[]; dx?: number; dy?: number; at?: BoardPlacement }

export interface BoardGraph {
  direction?: 'LR' | 'TB'
  nodes: Array<{ id: string; label: string; shape?: 'rectangle' | 'ellipse' | 'diamond'; style?: BoardStyle }>
  edges?: Array<{ from: string; to: string; label?: string }>
}

export interface BoardLayoutIssue {
  kind: 'overflow' | 'overlap' | 'arrow_crosses'
  ids: string[]
  note: string
}

export type BoardAt = BoardPlacement & { x?: number; y?: number; frame?: string }

export interface AgentEditRequest {
  ops?: BoardOp[]
  mermaid?: string
  graph?: BoardGraph
  at?: BoardAt
}

/** Excalidraw element, duck-typed: the core only relies on the fields below and copies the rest through. */
export interface El {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  angle?: number
  version: number
  versionNonce: number
  updated?: number
  index?: string | null
  isDeleted?: boolean
  groupIds?: readonly string[]
  frameId?: string | null
  boundElements?: ReadonlyArray<{ id: string; type: string }> | null
  containerId?: string | null
  text?: string
  originalText?: string
  rawText?: string
  fontSize?: number
  fontFamily?: number
  lineHeight?: number
  textAlign?: string
  verticalAlign?: string
  strokeColor?: string
  backgroundColor?: string
  strokeWidth?: number
  points?: ReadonlyArray<readonly [number, number]>
  startBinding?: Binding | null
  endBinding?: Binding | null
  name?: string | null
  [k: string]: unknown
}

export interface Binding {
  elementId: string
  fixedPoint?: [number, number] | null
  mode?: 'inside' | 'orbit' | 'skip'
  [k: string]: unknown
}

export interface SceneLike {
  elements?: El[]
  appState?: Record<string, unknown> | null
  files?: Record<string, unknown> | null
  [k: string]: unknown
}

export interface AgentEditResult {
  scene: SceneLike
  idMap: Record<string, string>
  changed: { added: string[]; updated: string[]; deleted: string[] }
  issues: BoardLayoutIssue[]
  errors: string[]
}

export interface RenderOptions {
  frame?: string
  ids?: string[]
  maxSize?: number
  theme?: 'light' | 'dark'
}

export interface RenderResult {
  dataUrl: string
  width: number
  height: number
}

/** Exposed by the renderer's `open()` as `agent` (host feature-detects `agent?.version === 1`). */
export interface XuanAgentCore {
  version: 1
  edit(scene: SceneLike, req: AgentEditRequest): Promise<AgentEditResult>
  check(scene: SceneLike, onlyIds?: string[]): BoardLayoutIssue[]
  render(scene: SceneLike, opts?: RenderOptions): Promise<RenderResult | null>
}

/** A label / text the engine should measure, with the font it will be drawn in. */
export interface TextSpec {
  text: string
  fontSize: number
  fontFamily?: number
}

/** A bound label: the engine wraps it into its container and centres it. */
export interface LabelSpec {
  id: string
  text: string
  fontSize?: number
  fontFamily?: number
  textAlign?: string
  strokeColor?: string
  opacity?: number
}

/** Shape skeleton handed to the engine. Ids are final (the core resolves them first). */
export interface ShapeSkeleton {
  id: string
  type: 'rectangle' | 'ellipse' | 'diamond' | 'text' | 'frame' | 'arrow' | 'line'
  x: number
  y: number
  width?: number
  height?: number
  /** Bound label (rectangle / ellipse / diamond / arrow). */
  label?: LabelSpec
  /** `text` elements only. */
  text?: string
  fontSize?: number
  fontFamily?: number
  textAlign?: string
  /** `frame` only. */
  name?: string | null
  /** arrow / line: points relative to x / y. */
  points?: Array<[number, number]>
  /** Plain element props (stroke / fill / roundness / arrowheads …). */
  props?: Record<string, unknown>
}

/** What the core needs from the drawing engine. The browser implementation wraps the bundled Excalidraw
 *  fork (src/agent/engine.ts); tests pass a fake with approximate metrics. */
export interface AgentEngine {
  /** Load the fonts the given texts are drawn in (CJK subsets included) so measuring is exact. */
  ensureFonts(texts: TextSpec[]): Promise<void>
  /** Single-line metrics are enough: the engine wraps bound text itself. */
  measure(spec: TextSpec): { width: number; height: number }
  /** Free text with a fixed width (autoResize false): the text wrapped to `maxWidth` the way the editor wraps it, and its
   *  metrics. null / absent = this engine cannot wrap; such text is then re-measured unwrapped. */
  wrap?(spec: TextSpec, maxWidth: number): { text: string; width: number; height: number } | null
  /** Complete elements for one skeleton: [element] or [container, boundText]. Never mutates its input. */
  create(skel: ShapeSkeleton): El[]
  /** A fresh bound text for `container`, wrapped and centred; the container may come back taller to fit it.
   *  Returns new objects (the caller copies identity fields over when it replaces an existing label). */
  layoutLabel(container: El, label: LabelSpec): { container: El; text: El }
  /** Valid fractional indices for the array order. Must not mutate; returns the elements whose index changed. */
  syncIndices(elements: readonly El[]): Map<string, string>
  randomId(): string
  randomNonce(): number
  now(): number
}
