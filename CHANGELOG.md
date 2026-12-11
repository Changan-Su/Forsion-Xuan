# Changelog

## Unreleased

- `Canvas` accepts an optional `chrome` prop (`'full' | 'embed'`, default `'full'`, which keeps the current behaviour). `'embed'` is a slim shell for editing a board in place inside a note card: the host gets `data-chrome="embed"`, and the tool island shows only Selection, Shape, Line, Draw, Text and Eraser plus a "More tools" button. That button expands the strip into the full three-segment layout and lights up when the current tool is not one of the six. The main menu, hint line, zoom island, view island (including full screen) and library button are hidden, while undo and redo stay. The board fits all content once on mount, with the same margins as `preview`, and does not refit when its size or content changes.

## 0.1.1

- The top toolbar sits in the same rounded island as the bottom bars. The host's note-header strip no longer paints a square block over it.
- Number badges are gone from the tools. Each tooltip shows the name, letter key and number key, for example "Rectangle R · 2".
- The selected tool's background slides between tools, matching the segmented controls elsewhere in Forsion.
- The canvas hint appears once, the first time a whiteboard opens, and fades out after three seconds. Phones never show it.
- The context menu, main menu, color picker and property popovers use the Forsion menu geometry, with a short enter and exit animation.
- In zen mode the top and bottom bars slide off the edges together.
- Selection boxes, handles and binding highlights use the theme's signal color instead of the engine blue. Dark mode compensates for the canvas filter.
- A drawing whose background is `transparent` follows the paper color in light and dark mode. PNG exports with a background fill it with the paper color. Drawings with a stored color, or none, keep the previous behavior.

## 0.1.0

Initial extraction from Forsion Genesis. Includes per-file drawing tools, the tablet pen input patches, the board editor, and the shared PDF annotation and SVG export surface.
