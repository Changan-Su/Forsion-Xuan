# Forsion-Xuan

Forsion-Xuan is the whiteboard core plugin shipped with Forsion. It owns the Excalidraw renderer, offline fonts, pen presets, tool settings schema, and the transparent annotation surface used by Better PDF. The host owns file recognition, storage, and synchronization.

The core plugin switch controls the file editor. Installed consumers such as Better PDF can still render, edit, and export their own annotations through the shared engine.

The npm package is `@forsion/xuan`. Both a drawing and a PDF annotation request the same lazily loaded renderer in each window. Desktop and Android can stage compatible package updates for the next launch. Web ships the version pinned by its build.

## Development and release

Use Node 22 or later and run `npm ci`, `npm run typecheck`, `npm run build`, and `npm test`. The build pins the upstream fork, checks every engine patch, and generates the renderer and offline assets. The npm archive carries prebuilt assets. Keep the package and manifest versions in sync. Run `npm pack` and then `npm run release:archive -- <archive>.tgz` to publish the tested archive and verify both registry downloads. Directory publishes run the mirror check automatically. If only verification fails, retry `npm run sync:mirror -- <version> <archive>`.

After building, run `npm run smoke:phone-drawer` to check lower and upper selections and reopening the drawer in headless Chromium.

Run `npm run smoke:ink-frames` after building to check pen samples, live ink paints and resize observer registrations on infinite and A4 boards.

Run `npm run smoke:paper` to check page layout and touch gestures. The desktop case checks that the paper and its contents stay centered on the first frame after the sidebar changes the drawing area.

The renderer contract is version 1. A change requiring a newer Forsion host also needs a corresponding `minAppVersion` in the manifest.
