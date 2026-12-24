/** When the board hands its scene to the host.
 *
 *  The engine reports every state change, and a pan or a pinch is one per frame. Reading the scene serializes the whole
 *  board, so doing it per frame stalls a phone and the stroke in progress loses samples.
 *  - A scene that differs from the last one sent goes out at once. While a contact is down the host gets a reader and
 *    serializes once, when it saves.
 *  - An unchanged scene goes out once the changes stop. The host compares it with the file, which is how ink that an
 *    outside write dropped gets saved again. */

type Send = (inProgress: boolean) => void

export function createSceneEmitter(delay = 400): {
  change(signature: string, inProgress: boolean, send: Send): void
  dispose(): void
} {
  let last: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    change(signature, inProgress, send) {
      clearTimeout(timer)
      // The lift is a change of its own: it replaces the reader with a finished scene.
      const key = `${inProgress}|${signature}`
      if (key === last) {
        timer = setTimeout(() => send(inProgress), delay)
        return
      }
      last = key
      send(inProgress)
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
