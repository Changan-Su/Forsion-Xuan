/** Font readiness: text is measured and rendered only after its glyphs are loaded. Without this a Chinese label is
 *  measured in a system fallback font and the box comes out the wrong size once Xiaolai arrives. The engine's Fonts
 *  registry knows the self-hosted faces (window.EXCALIDRAW_ASSET_PATH + fonts/…) and their unicode-range subsets;
 *  `loadElementsFonts` loads exactly the subsets the given characters need. */
import type { AgentLib } from './engine'
import type { TextSpec } from './types'

const TIMEOUT_MS = 10_000

export async function ensureFonts(lib: AgentLib, texts: readonly TextSpec[]): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return
  const els = texts
    .filter((t) => t.text)
    .map((t) => ({ type: 'text', fontFamily: t.fontFamily, fontSize: t.fontSize, text: t.text, originalText: t.text }))
  const load = (async () => {
    if (els.length) await lib.Fonts.loadElementsFonts(els)
    await document.fonts.ready
  })()
  // A face that cannot load must not hang the edit: measuring falls back like the editor itself would.
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([load.catch(() => {}), new Promise<void>((resolve) => (timer = setTimeout(resolve, TIMEOUT_MS)))])
  clearTimeout(timer)
}
