/** The CSS zoom an element is drawn at: its own times every ancestor's.
 *
 *  `currentCSSZoom` arrived in Chrome 128. An Android System WebView that is not updated can be older, and taking its
 *  absence for "no zoom" leaves the canvas uncorrected: ink lands away from the finger by the page's zoom. */
export function cssZoomOf(el: Element | null): number {
  if (!el) return 1
  const current = (el as Element & { currentCSSZoom?: number }).currentCSSZoom
  if (current !== undefined) return current || 1
  let zoom = 1
  for (let e: Element | null = el; e; e = e.parentElement) zoom *= Number.parseFloat(getComputedStyle(e).zoom) || 1
  return zoom
}
