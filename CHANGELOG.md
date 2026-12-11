# Changelog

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
