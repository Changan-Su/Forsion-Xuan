/** Right-click "Send to Tangu" (canvas prop onSendToAgent).
 *
 *  The fork's <Excalidraw> takes `onContextMenu(elements, appState, onClose)` and renders what it returns at the top
 *  of its own `ul.context-menu` (before the action items, on both the element and the canvas menu), so the item is
 *  plain React inside the engine's menu: no DOM search, no observer. Markup and classes copy the engine's items
 *  (`li > button.context-menu-item > .context-menu-item__label + kbd`), so the menu theme styles it like the rest.
 *
 *  Shown only while something is selected (right-click on an element selects it first; right-click on blank canvas
 *  keeps the current selection, so the canvas menu offers it for that selection). No selection = no item.
 *  Clicking closes the menu first, then hands the host the selection (boardSelectionRef).
 *
 *  Finding the menu by DOM (tests): skip `[data-amx-exit]` — the skin's exit animation (menuMotion.ts) leaves a cloned
 *  `.context-menu-popover` with that attribute, item included, while it fades out. */
import type { ExcalidrawProps } from '@excalidraw/excalidraw/types'
import { registerMessages, translate } from '@xuan/host'
import type { BoardSelectionRef } from './canvasTypes'
import { boardSelectionRef, hasSelection, type SelectableElement } from './boardSelection'

registerMessages({
  'boardagent.send': { zh: '发给 Tangu', en: 'Send to Tangu' },
})

/** The `onContextMenu` prop for <Excalidraw>, or undefined (engine default) when the host gave no onSendToAgent. */
export function agentContextMenu(send: ((ref: BoardSelectionRef) => void) | undefined): ExcalidrawProps['onContextMenu'] {
  if (!send) return undefined
  return (elements, appState, onClose) => {
    const els = elements as unknown as readonly SelectableElement[]
    const ids = appState.selectedElementIds
    if (!hasSelection(els, ids)) return null
    // Built on click, not on every menu render: the menu is static while open, so this is the same selection.
    const pick = (): void => {
      const ref = boardSelectionRef(els, ids)
      if (ref) send(ref)
    }
    return (
      <>
        <li data-testid="sendToAgent" onClick={() => onClose(pick)}>
          <button type="button" className="context-menu-item">
            <div className="context-menu-item__label">{translate('boardagent.send')}</div>
            <kbd className="context-menu-item__shortcut" />
          </button>
        </li>
        <hr className="context-menu-item-separator" />
      </>
    )
  }
}
