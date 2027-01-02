/** When the board hands its scene to the host.
 *
 *  The engine reports every state change, and a pan or a pinch is one per frame. Reading the scene serializes the whole
 *  board, so doing it per frame stalls a phone and the stroke in progress loses samples.
 *  - A scene that differs from the last one sent goes out at once. While a contact is down the host gets a reader and
 *    serializes once, when it saves.
 *  - A contact that changes nothing (a pan, a tap) sends nothing, neither while it is down nor when it lifts: reading
 *    the whole board at the lift is a stall at the end of every swipe.
 *  - An unchanged scene goes out once the changes stop. The host compares it with the file, which is how ink that an
 *    outside write dropped gets saved again. */

type Send = (inProgress: boolean) => void

export function createSceneEmitter(delay = 400): {
  /** `rest` = what the file keeps apart from the elements. Only read when no contact is down: no gesture changes it. */
  change(elements: string, rest: () => string, inProgress: boolean, send: Send): void
  dispose(): void
} {
  let sentElements: string | null = null
  let sentRest: string | null = null
  /** The host holds a reader of an unfinished gesture: the lift replaces it with a finished scene. */
  let open = false
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    change(elements, rest, inProgress, send) {
      clearTimeout(timer)
      if (inProgress) {
        if (elements === sentElements) return
        sentElements = elements
        open = true
        send(true)
        return
      }
      const now = rest()
      if (!open && elements === sentElements && now === sentRest) {
        timer = setTimeout(() => send(false), delay)
        return
      }
      sentElements = elements
      sentRest = now
      open = false
      send(false)
    },
    dispose: () => clearTimeout(timer),
  }
}

/** Order, version and nonce of every element. The engine renews the nonce on each edit, including the points a stroke
 *  gains while it is drawn. */
export function elementsSignature(elements: readonly { version: number; versionNonce: number; isDeleted?: boolean }[]): string {
  let hash = 5381
  for (const e of elements) {
    hash = (Math.imul(hash, 33) + e.versionNonce) | 0
    hash = (Math.imul(hash, 33) + e.version * 2 + (e.isDeleted ? 1 : 0)) | 0
  }
  return `${elements.length}:${hash}`
}
