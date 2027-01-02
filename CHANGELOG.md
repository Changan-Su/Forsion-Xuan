# Changelog

## 0.2.10

- Moving the board keeps what is already painted and draws only the strip that comes into view, and the eraser repaints only the strokes it marks. Paper boards and endless boards glide on after a swipe.
- A pan or a tap no longer hands the scene to the host. `onSceneChange` is called when elements, background or files change, and once more after the board has been still.
- Stylus buttons on Android: the side button is the eraser (press to switch, press again to go back, hold to use it for a moment) and a second button undoes. Both can be changed under Settings or, once a button has been pressed, in the board menu. A host passes presses on with a `forsion:penbutton` event; without one the pen's own pointer events are used.
- Grid density can be set from the board menu and the phone's canvas settings, for endless boards, paper and notebook pages.
- Infinite canvases offer no paper sizes. To write page by page, create a notebook. On a board that has paper, you can change the size, orientation and page layout as before. After you choose "Infinite", picking a size again brings back the orientation, layout and added pages until the menu or drawer is closed.
- On phones, the row for canvas settings is "Canvas background" on an infinite canvas. View mode hides it there.
- Swiping right after choosing the hand tool pans the board instead of switching back to selection. On paper boards, swiping again while the last page is still springing back counts toward adding a page.
- Writing no longer lays out the paper again for every pen sample, and paper and ink stay together when a sidebar changes the board's width.
- 移动画布时保留已经画好的部分，只补画新露出来的那一条；橡皮只重画它标记的笔画。纸张白板和无限白板松手后会继续滑一段。
- 平移和轻点不再把场景交给宿主。`onSceneChange` 只在元素、背景或图片有变化时调用，白板静下来后再补一次。
- 安卓手写笔的键可以映射：侧键默认是橡皮（按一下切换，再按一下切回，按住时临时使用），第二个键默认是撤销。在设置里改；按过一次侧键以后，白板菜单里也能改。宿主用 `forsion:penbutton` 事件把按下和松开交进来，没有宿主时读笔自己的指针事件。
- 白板菜单和手机的画布设置里可以调网格密度，无限画布、纸张和笔记本页都能用。
- 无限画布的菜单里没有纸张。要一页一页地写，就新建笔记本。带纸张的白板可以照常改尺寸、方向和页面排布。点了「无限」后，菜单或抽屉关上之前再选一个尺寸，方向、排布和加过的页都会回来。
- 手机上，无限画布的画布设置那一行叫「画布背景」，查看模式下不列。
- 选了抓手马上上滑，也会移动画布，不再跳回选择工具。纸张白板在末页回弹途中接着上滑，也能加页。
- 写字时不再为每个笔尖采样重新排版纸张；侧栏改变白板宽度时，纸张和笔迹一起移动。

## 0.2.9

- Notebook pages can scroll up and down as one strip instead of turning sideways. The page in charge is a canvas, the others are their pictures; the pen writes on any page on screen, a stroke belongs to the page it was started on, and each page keeps its own undo history. Pull past the last page to add one.
- `Canvas` accepts `book.strip` for this, with `book.asleep` and `book.view` for canvases kept for their undo history. Check the renderer's `pages?.vertical === 1` first; without `book.strip` pages turn sideways as before.
- With `book.strip`, ink drawn on a picture page can still be waiting in memory. Before reading, closing or removing page files, the host calls the function registered through `BookStrip.registerFlush` to pass that ink to `onInk`.
- 笔记本的页可以连成一条上下滚动，不再只能左右翻。当前页是画布，其余页是整页图；屏上看得见的页都能直接写，一笔归起笔的那一页，每一页的撤销各算各的。拉过末页可以加一页。
- 为此 `Canvas` 接受 `book.strip`，以及给「只为留住撤销而挂着」的画布用的 `book.asleep` 和 `book.view`。先看渲染器的 `pages?.vertical === 1`；不传 `book.strip` 就照旧左右翻。
- 用 `book.strip` 时，写在整页图上的笔迹可能还留在内存里。宿主在读取、关闭或删除页面文件前，先调用通过 `BookStrip.registerFlush` 注册的函数，把这些笔迹交给 `onInk`。

## 0.2.8

- Page pictures from `pages.image` no longer shift when a frame is the topmost thing on the page, or when something sticks out of a frame at the top or left.
- 框在页面最上方，或框里的东西伸出框的上边、左边时，`pages.image` 出的整页图不再整体偏移。
- Desktop whiteboards keep every toolbar button inside a narrow host. Overflow tools are available from "More tools", while the active tool and "Zoom writing" stay visible.
- 窄窗口的桌面白板会把工具条中放不下的工具收进「更多工具」，当前工具和「放大书写」仍留在外面。

## 0.2.7

- Notebook pages have zoom writing: a large pad at the bottom where you write a small part of the page. It moves on as you reach the right, "New line" goes down one ruled line, and a full page continues on the next. On a computer the button appears once a pen has been used.
- In narrow windows the notebook's page pill no longer covers the buttons in the bottom left.
- Hosts can add their own rows to the whiteboard's main menu (`menuRows`).
- 笔记本新增「放大书写」：底部一个大格子，把页上的一小块放大来写。写到右边自动往前，「换行」往下走一行，写满一页接着写下一页。电脑上用过手写笔以后才出现这个按钮。
- 窗口较窄时，笔记本的页码不再盖住左下角的按钮。
- 宿主可以往白板的主菜单里加自己的行（`menuRows`）。

## 0.2.6

- In pen mode, two fingers can now zoom the board as well as move it, and the board stays under your fingers.
- Ink lands where you touch on a board that slid into place.
- Paper boards open at page width on phones, with the page below the toolbar. Zooming out stops at one whole page; with two fingers you can go further and the page comes back when you let go.
- Adding a page is always one tap, one page, and the view moves to the new page. On touch screens you can also pull past the last page and let go. The button is no longer hidden by the bottom bar or by "Scroll back to content".
- Changing the paper size, orientation or page layout keeps everything on its own page. If a page no longer fits, that page's content is scaled down together; while the board stays open, changing back or undoing restores both the paper and the content.
- Notebook pages come on five papers: lined, grid, dotted, Cornell and blank. Boards that are not notebook pages keep their grid settings.
- `Canvas` accepts `book`, which shows one page of a notebook. Swipe, scroll past the edge of the page, use the arrow or Page Up / Page Down keys, or tap the page pill to turn. On the last page, pull it sideways or tap the pill to add one. The host keeps one canvas per page file and mounts the next one in `onTurn` / `onAdd`. `pages.image(scene, settings, { width, lines })` draws one page as a WebP picture. Check the renderer's `pages?.version === 1` before using either.
- 笔模式下，双指除了移动白板，也能缩放，白板跟着手指走。
- 滑进来的白板，落笔处就是墨迹出现的地方。
- 纸张白板在手机上按页宽打开，页头在工具栏下面。缩小到看得见一整页为止；双指可以捏得更小，松手会回来。
- 点一次加一页，画面跟着到新页。触屏上也可以把最后一页继续往上拉，松手就加一页。按钮不再被底部工具栏或「滚动回到内容」盖住。
- 换纸张大小、横竖方向或页面排布时，每页的内容留在自己那一页。新页放不下时，那一页的内容整体缩小；白板没关之前，换回来或撤销，纸张和内容都恢复原样。
- 笔记本的页有五种纸：横线、方格、点阵、康奈尔、空白。不是笔记本的白板，网格设置和原来一样。
- `Canvas` 新增 `book` 属性，显示笔记本里的一页。横划、滚过页边、按方向键或 Page Up / Page Down、点页码都能翻页。在最后一页往旁边拉，或点页码旁的加号，就加一页。宿主一个页文件挂一块画布，在 `onTurn` / `onAdd` 里挂上下一块。`pages.image(scene, settings, { width, lines })` 把一页画成 WebP 图。用之前先看渲染器的 `pages?.version === 1`。

## 0.2.5

- Finger writing on phones is unbroken and stays under the finger, including on older Android WebViews. Resting a palm while you write no longer ends the stroke, and a pinch no longer leaves a mark on the board.
- Writing, panning and zooming are lighter on boards with many strokes.
- 在手机上用手指书写不再断笔，墨迹跟着手指走，旧版 Android WebView 上也一样。书写途中手掌碰到屏幕不会中断笔画，双指缩放也不会在白板上留下痕迹。
- 笔画很多的白板，书写、平移和缩放更流畅。

## 0.2.4

- On phones, reopening a board restores the saved pen tool after the drawing scene loads. Selection controls stay visible above the drawer.
- 在手机上重新打开白板时，画布加载后会恢复上次使用的画笔工具。选区的操作控件会保持在底部抽屉上方。

## 0.2.3

- Choose colors and widths next to the drawing tools. Select the active pen again to change brushes, or the highlighter to change its tip. On phones the shortcuts sit above the bottom controls.
- Keep separate colors for pens, highlighters, lines, shape strokes and fills. Save custom colors in a shared local palette and reorder each tool's shortcuts independently.
- Restore handwriting and highlighter settings when reopening a board, including highlighters saved while another tool was active.

## 0.2.2

- When the agent starts drawing in an empty view, the whiteboard keeps the whole drawing in view as it grows. Pan or zoom to take control for the rest of the turn.

## 0.2.1

- On a phone-size board the bottom bar is one island of eight cells: Selection, Hand, Shape, Line, Draw, Text, Eraser and More. More holds the rarer tools (keep tool selected, highlighter, frame, laser pointer) and, once a pen has been used on the device, the pen mode switch. The Selection cell also stands for the lasso, which the engine uses by default on phones. Undo and redo sit at the left above the island.
- Selecting something on a phone raises a half-height drawer from the bottom once you let go: stroke, fill and stroke width, duplicate, delete, and More for the engine's full property panel. It covers the tool island until you swipe it down or tap its handle. Tap the selection again to bring it back. If the drawer would cover the selection, the canvas moves up so it stays in view. The drawer needs the engine shell patch, and older engine copies keep the engine's own row.
- The first time a pen touches a phone board, pen mode turns on and a pen box appears at the left: pen, highlighter, eraser, lasso and three colors. Fingers then move the canvas. Tap "Finger pans" to turn pen mode off and go back to the tool island. The choice is remembered on the device, not in the file, so other boards open the same way. Finger-only phones never see the pen box, and tablets are unchanged.
- `Canvas` accepts `shellMode` (`'head' | 'page'`, default `'head'`) next to `registerShell`. With `'page'` the host shows the board's menu in its own page menu, as on the Forsion phone layout: the canvas hides its top buttons (menu, library, pen mode) and adds `menuItems()` to the shell handle. Each row has an id, label, icon, on state and section: export image, copy as PNG, find, library, grid, snap, view mode, and "Canvas and paper", which opens a drawer with the canvas color and the paper settings. The floating bar, side "+" handles and right panel stay off in this mode. A phone with `registerShell` but no `'page'` keeps its own menu button, and `'page'` counts only on phones: a tablet keeps its own menu.

## 0.2.0

- The top toolbar sits in the same rounded island as the bottom bars. The host's note-header strip no longer paints a square block over it.
- Number badges are gone from the tools. Each tooltip shows the name, letter key and number key, for example "Rectangle R · 2".
- The selected tool's background slides between tools, matching the segmented controls elsewhere in Forsion.
- The canvas hint appears once, the first time a whiteboard opens, and fades out after three seconds. Phones never show it.
- The context menu, main menu, color picker and property popovers use the Forsion menu geometry, with a short enter and exit animation.
- In zen mode the top and bottom bars slide off the edges together.
- Selection boxes, handles and binding highlights use the theme's signal color instead of the engine blue. Dark mode compensates for the canvas filter.
- A drawing whose background is `transparent` follows the paper color in light and dark mode. PNG exports with a background fill it with the paper color. Drawings with a stored color, or none, keep the previous behavior.
- `Canvas` accepts an optional `chrome` prop (`'full' | 'embed'`, default `'full'`, which keeps the current behaviour). `'embed'` is a slim shell for editing a board in place inside a note card: the host gets `data-chrome="embed"`, and the tool island shows only Selection, Shape, Line, Draw, Text and Eraser plus a "More tools" button. That button expands the strip into the full three-segment layout and lights up when the current tool is not one of the six. The main menu, hint line, zoom island, view island (including full screen) and library button are hidden, while undo and redo stay. The board fits all content once on mount, with the same margins as `preview`, and does not refit when its size or content changes.
- A host can now draw the whiteboard's outer shell (`registerShell` and `onRequestProps` on the canvas props, both optional). With it, the canvas hides its own menu and library buttons and hands the host a handle: open the main menu under the host's More button, show the full property panel in a host container such as a right panel, and mount the board's library elsewhere. Embedded boards, phones, previews and shared read-only boards keep the old in-canvas shell.
- Selecting something shows a floating bar once the pointer is released: stroke and fill color, stroke width and style, font, link, duplicate, delete and More. With several elements selected it offers only what all of them support, and differing values show as mixed. While editing text it switches to font size, alignment and color. Escape clears the selection, or finishes the text you are editing. The bar needs the host's `SelectionBar` and `OverlayAt`; without them the left property panel appears as before.
- A single rectangle, diamond or ellipse gets a "+" on each side. Click it to add the same shape with an arrow and start typing in it; one undo removes both. Press and drag it to draw an arrow from that side.
- The library panel lists the board's own library with thumbnails. Click an item to insert it at the canvas center, drag it onto the canvas, or remove it. Each whiteboard has its own library, and it is not saved: it lasts until the board closes, as before.
- The property panel density moved to the plugin's settings page (Settings › Plugin settings). Changing it reshapes open whiteboards in the same window at once. Boards without the host shell (phones, older hosts) still show the choice in their menu. The offline web build has no such page.
- In the host-drawn shell the menu adds "Copy as PNG" and a "Canvas matches paper" option before the canvas background, and drops the theme switch. The ⌥/ properties panel stays inside the whiteboard instead of the window corner.
- Closing the link editor no longer crashes the whiteboard.
- The renderer's `open()` also returns `agent` (version 1), the engine-side half of Tangu's whiteboard tools: it completes elements from short edit operations, lays out `graph` input, parses Mermaid flowcharts and state diagrams offline, checks the layout for overflow, overlap and crossed arrows, and renders a PNG. Hosts feature-detect it; older hosts never look.
- Agent writes (`registerApplier` with `agentTurn`) join the open board's undo history, one step per write.
- With the optional `onSendToAgent` prop, the right-click menu offers "Send to Tangu" when something is selected, passing the selected elements and their bounds. Without the prop nothing changes.
- The package ships `skills/forsion-board`, the model-facing guide for the whiteboard tools.
- Agent writes (`registerApplier` with `agentTurn`) bring what they added into view when the open board showed no content: below the floating toolbar, zoomed out to fit, never past 100%. The camera does not move while the user is looking at existing content, nor mid-stroke or while typing.

## 0.1.0

Initial extraction from Forsion Genesis. Includes per-file drawing tools, the tablet pen input patches, the board editor, and the shared PDF annotation and SVG export surface.
