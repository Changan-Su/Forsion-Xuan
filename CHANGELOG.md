# Changelog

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
