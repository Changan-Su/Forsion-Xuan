/** What the stylus buttons do, in the board menu and the phone's canvas sheet. Only where a pen's button has been pressed
 *  once; the plugin's settings page has the same choice for everyone on Android. */
import { registerMessages, useI18n } from '@xuan/host'
import { PEN_ACTIONS, setPenButton, usePenButtons, type PenButtonId } from './penButtonPrefs'

registerMessages({
  'penbutton.primary': { zh: '手写笔侧键', en: 'Pen button' },
  'penbutton.secondary': { zh: '手写笔第二个键', en: 'Second pen button' },
  'penbutton.hint': { zh: '按一下切换，再按一下切回；按住时临时使用', en: 'Press to switch, press again to go back. Hold to use it for a moment.' },
  'penbutton.undo': { zh: '撤销', en: 'Undo' },
  'penbutton.none': { zh: '不处理', en: 'Do nothing' },
})
const LABEL: Record<string, string> = {
  eraser: 'boardtoolbar.toolEraser', selection: 'boardtoolbar.toolSelection', hand: 'boardtoolbar.toolHand',
  highlighter: 'boardtoolbar.toolHighlighter', undo: 'penbutton.undo', none: 'penbutton.none',
}

export function PenButtonRows(): React.JSX.Element {
  const { t } = useI18n()
  const now = usePenButtons()
  const row = (id: PenButtonId): React.JSX.Element => (
    <>
      <div className="amx-bs-h">{t(`penbutton.${id}`)}</div>
      <div className="amx-bs-row" data-pen-button={id}>
        {PEN_ACTIONS.map((a) => (
          <button key={a} type="button" className="amx-bs-chip" data-on={now[id] === a || undefined} aria-pressed={now[id] === a} onClick={() => setPenButton(id, a)}>{t(LABEL[a])}</button>
        ))}
      </div>
    </>
  )
  return (
    <>
      {row('primary')}
      {row('secondary')}
      <div className="amx-bs-note">{t('penbutton.hint')}</div>
    </>
  )
}
