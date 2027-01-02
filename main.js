// Settings page: the whiteboard property panel density (all whiteboards) and, on Android, the stylus buttons. Same key and fallback chain as
// src/boardUiMode.ts; after a change the open boards in this window reshape at once (same-window event).
// The offline web build does not run this file, so it has no such page.
const KEY = 'amx.boardUiMode'
const EVENT = 'xuan:board-ui-mode'
const TEXT = {
  zh: { title: '白板', group: '白板', density: '属性面板', densityDesc: '所有白板。常规是一列完整的属性，紧凑把分组收进弹层。', full: '常规', compact: '紧凑',
    pen: '手写笔', primary: '侧键', primaryDesc: '按一下切换，再按一下切回；按住时临时使用，松开切回。', secondary: '第二个键', secondaryDesc: '笔上有两个键时用。',
    eraser: '橡皮', selection: '选择', hand: '抓手', highlighter: '荧光笔', undo: '撤销', none: '不处理' },
  en: { title: 'Whiteboard', group: 'Whiteboard', density: 'Properties panel', densityDesc: 'All whiteboards. Standard shows every property in one column; compact folds the groups into popovers.', full: 'Standard', compact: 'Compact',
    pen: 'Stylus', primary: 'Pen button', primaryDesc: 'Press to switch, press again to go back. Hold to use it until you let go.', secondary: 'Second button', secondaryDesc: 'For pens with two buttons.',
    eraser: 'Eraser', selection: 'Selection', hand: 'Hand', highlighter: 'Highlighter', undo: 'Undo', none: 'Do nothing' },
}
const text = (key) => TEXT[ctx.getLocale?.() === 'en' ? 'en' : 'zh'][key]
const readMode = () => {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'full' || v === 'compact') return v
    if (localStorage.getItem('amx.boardCompact') === '1') return 'compact'
  } catch {
    // unreadable storage: the default below
  }
  return 'compact'
}
// Same key, event and defaults as src/penButtonPrefs.ts. Only the buttons the user set are stored.
const PEN_KEY = 'amx.penButtons'
const PEN_EVENT = 'xuan:pen-buttons'
const PEN_ACTIONS = ['eraser', 'selection', 'hand', 'highlighter', 'undo', 'none']
const PEN_DEFAULTS = { primary: 'eraser', secondary: 'undo' }
const readPen = () => {
  try {
    const v = JSON.parse(localStorage.getItem(PEN_KEY) ?? '{}')
    return Object.fromEntries(Object.keys(PEN_DEFAULTS).filter((id) => PEN_ACTIONS.includes(v?.[id])).map((id) => [id, v[id]]))
  } catch {
    return {}
  }
}
const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
ctx.registerSettingsPage?.({
  title: () => text('title'),
  keywords: 'whiteboard board properties panel density compact standard stylus pen button eraser 白板 画板 属性面板 紧凑 常规 手写笔 侧键 橡皮',
  mount(page) {
    let value = readMode()
    let pen = readPen()
    const penItem = (id) => ({
      id: `pen-${id}`,
      type: 'select',
      title: text(id),
      desc: text(`${id}Desc`),
      value: pen[id] ?? PEN_DEFAULTS[id],
      options: PEN_ACTIONS.map((value) => ({ value, label: text(value) })),
      onChange(next) {
        if (!PEN_ACTIONS.includes(next)) return
        pen = { ...pen, [id]: next }
        try {
          localStorage.setItem(PEN_KEY, JSON.stringify(pen))
        } catch {
          // storage full or blocked: the event still carries the choice for this session
        }
        window.dispatchEvent(new CustomEvent(PEN_EVENT, { detail: pen }))
        draw()
      },
    })
    const draw = () => page.update({
      groups: [{
        id: 'board',
        title: text('group'),
        items: [{
          id: 'density',
          type: 'segmented',
          title: text('density'),
          desc: text('densityDesc'),
          value,
          options: [{ value: 'full', label: text('full') }, { value: 'compact', label: text('compact') }],
          onChange(next) {
            if (next !== 'full' && next !== 'compact') return
            value = next
            try {
              localStorage.setItem(KEY, next)
            } catch {
              // storage full or blocked: the event still carries the value for this session
            }
            window.dispatchEvent(new CustomEvent(EVENT, { detail: next }))
            draw()
          },
        }],
      }, ...(android ? [{ id: 'pen', title: text('pen'), items: [penItem('primary'), penItem('secondary')] }] : [])],
    })
    // changed elsewhere (an embedded board's menu): follow it
    const follow = (e) => {
      if (e.detail === 'full' || e.detail === 'compact') value = e.detail
      draw()
    }
    window.addEventListener(EVENT, follow)
    const followPen = (e) => {
      pen = { ...e.detail }
      draw()
    }
    window.addEventListener(PEN_EVENT, followPen)
    const offLocale = ctx.subscribeLocale?.(draw)
    draw()
    return () => {
      window.removeEventListener(EVENT, follow)
      window.removeEventListener(PEN_EVENT, followPen)
      offLocale?.()
    }
  },
})
// Forsion supplies this registration hook only to its preinstalled Xuan core package.
return ctx.xuan?.activate(1)
