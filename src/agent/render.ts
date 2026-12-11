/** board_look: PNG of the whole scene, one frame, or some elements. */
import type { AgentEngine, RenderOptions, RenderResult, SceneLike } from './types'
import type { AgentLib } from './engine'
import { selectForRender } from './select'

/** The client result channel takes a data URL of at most 2.5 MiB; stay under it. */
const MAX_DATA_URL = 2.4 * 1024 * 1024

export const clampMaxSize = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(2400, Math.max(64, Math.round(v))) : 1600)

/** Scale so the longest side is ≤ maxSize; small scenes are drawn at up to 2× so text stays legible. */
export const exportScale = (w: number, h: number, maxSize: number): number => Math.min(2, maxSize / Math.max(w, h, 1))

export async function renderScene(lib: AgentLib, engine: AgentEngine, scene: SceneLike, opts: RenderOptions = {}): Promise<RenderResult | null> {
  const { elements, frame } = selectForRender(scene.elements ?? [], opts)
  if (!elements.length) return null
  await engine.ensureFonts(
    elements.filter((e) => e.type === 'text').map((e) => ({ text: String(e.originalText ?? e.text ?? ''), fontSize: e.fontSize ?? 20, fontFamily: e.fontFamily })),
  )
  const dark = opts.theme === 'dark'
  let maxSize = clampMaxSize(opts.maxSize)
  for (;;) {
    const canvas = await lib.exportToCanvas({
      elements,
      files: scene.files ?? null,
      exportPadding: 24,
      exportingFrame: frame,
      appState: {
        exportBackground: true,
        // Dark export inverts colours itself: give it the light background, it comes out dark.
        viewBackgroundColor: '#ffffff',
        exportWithDarkMode: dark,
        frameRendering: { enabled: true, name: true, outline: true, clip: true },
      },
      getDimensions: (w: number, h: number) => {
        const scale = exportScale(w, h, maxSize)
        return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale }
      },
    })
    const dataUrl = canvas.toDataURL('image/png')
    if (dataUrl.length <= MAX_DATA_URL || maxSize <= 400) return { dataUrl, width: canvas.width, height: canvas.height }
    maxSize = Math.round(maxSize * 0.7)
  }
}
