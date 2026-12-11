// Settings page: the whiteboard property panel density (all whiteboards). Same key and fallback chain as
// src/boardUiMode.ts; after a change the open boards in this window reshape at once (same-window event).
// The offline web build does not run this file, so it has no such page.
const KEY = 'amx.boardUiMode'
const EVENT = 'xuan:board-ui-mode'
const TEXT = {
  zh: { title: '白板', group: '白板', density: '属性面板', densityDesc: '所有白板。常规是一列完整的属性，紧凑把分组收进弹层。', full: '常规', compact: '紧凑' },
  en: { title: 'Whiteboard', group: 'Whiteboard', density: 'Properties panel', densityDesc: 'All whiteboards. Standard shows every property in one column; compact folds the groups into popovers.', full: 'Standard', compact: 'Compact' },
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
ctx.registerSettingsPage?.({
  title: () => text('title'),
  keywords: 'whiteboard board properties panel density compact standard 白板 画板 属性面板 紧凑 常规',
  mount(page) {
    let value = readMode()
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
      }],
    })
    // changed elsewhere (an embedded board's menu): follow it
    const follow = (e) => {
      if (e.detail === 'full' || e.detail === 'compact') value = e.detail
      draw()
    }
    window.addEventListener(EVENT, follow)
    const offLocale = ctx.subscribeLocale?.(draw)
    draw()
    return () => {
      window.removeEventListener(EVENT, follow)
      offLocale?.()
    }
  },
})
// Forsion supplies this registration hook only to its preinstalled Xuan core package.
return ctx.xuan?.activate(1)
