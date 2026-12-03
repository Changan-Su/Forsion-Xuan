export type PluginBoardTool = 'selection' | 'freedraw' | 'eraser' | 'text' | 'rectangle' | 'ellipse' | 'arrow' | 'line'
/** The whiteboard's seven pen presets, by the ids its own pen row uses. Only meaningful with `tool: 'freedraw'`. */
export type PluginBoardPen = 'default' | 'finetip' | 'fountain' | 'marker' | 'highlighter' | 'thick-thin' | 'thin-thick-thin'
/** Whiteboard content. `elements` are the engine's own element objects: store them verbatim (JSON) and
 *  hand them back unchanged — the same objects paste into a `.excalidraw.md` board and back. */
export interface PluginBoardScene {
  elements: readonly unknown[]
  files?: Record<string, unknown>
}
/** Where the scene sits under the layer: a scene point lands at `(point + scroll) * zoom` CSS pixels
 *  from the top-left corner of `el`. */
export interface PluginBoardViewport {
  scrollX: number
  scrollY: number
  zoom: number
}
export interface PluginBoardOptions {
  /** Initial content. Later external changes go through `handle.update({ scene })`. */
  scene: PluginBoardScene
  /** The layer never pans or zooms by itself — you own the viewport and push it in (here and through
   *  `handle.update({ viewport })`), typically from your own scroll container and zoom control. */
  viewport: PluginBoardViewport
  /** Defaults to 'freedraw'. The layer has no toolbar: switch tools through `handle.update({ tool })`. */
  tool?: PluginBoardTool
  /** Defaults to the board's 'default' pen. */
  pen?: PluginBoardPen
  /** Overrides the pen's own colour / width (the engine's stroke width, e.g. 0.5, 1, 2, 4). */
  strokeColor?: string
  strokeWidth?: number
  /** Geometry for newly created shapes only. Omit to preserve the engine default; existing scene elements are unchanged. */
  roundness?: 'sharp' | 'round'
  /** Which theme the strokes are drawn for. Defaults to the host's current mode; pass 'light' when the
   *  surface underneath stays light in dark mode (a PDF page), or the engine recolours the ink. */
  theme?: 'light' | 'dark'
  /** Elements changed (a stroke finished, something erased, an undo). Not called for viewport changes
   *  or for what you pushed in yourself. Debounce your own saving. */
  onChange?(scene: PluginBoardScene): void
  /** The layer takes pointer input but leaves the wheel to you: every wheel / pinch event over it is
   *  handed here untouched (scroll your container, apply your zoom). Without it they are dropped. */
  onWheel?(event: WheelEvent): void
  /** The engine finished loading and the layer accepts input. */
  onReady?(): void
}
export interface PluginBoardHandle {
  /** `scene` replaces the content without going through undo (a reload from disk); the rest are live settings. */
  update(patch: Partial<Pick<PluginBoardOptions, 'scene' | 'viewport' | 'tool' | 'pen' | 'strokeColor' | 'strokeWidth' | 'roundness' | 'theme'>>): void
  /** The current content (deleted elements left out). Before the engine is ready: what you last passed in. */
  getScene(): PluginBoardScene
  undo(): void
  redo(): void
  dispose(): void
}
export interface PluginBoardSvg {
  svg: SVGSVGElement
  x: number
  y: number
  width: number
  height: number
}
