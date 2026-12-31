# Errata to `facts.md`, pinned at `@figma/plugin-typings` 1.143.0

Authored 2026-10-20. `facts.md` is a pinned file and is never edited (the tree's README, "Never
edit a pinned file"); a correction to it lands here, beside it, with its own manifest row. The
typings themselves did not change, so this is not a new version folder.

Both corrections were found by the Sovrium Figma plugin's own typecheck, which holds a structural
port of the Plugin API against these typings (`figma-plugin/src/figma-port.ts`).

| Fact in `facts.md` | Correction | Verdict | Where |
| --- | --- | --- | --- |
| `primaryAxisAlignItems` is listed among the auto-layout properties without its values | It takes `'MIN' \| 'MAX' \| 'CENTER' \| 'SPACE_BETWEEN' \| 'SPACE_EVENLY' \| 'SPACE_AROUND'`. The page contract carries only the first four, so the plugin reports a layer using `SPACE_EVENLY` or `SPACE_AROUND` and leaves the value out of the document | VERIFIED | `reference/plugin-api.d.ts.txt` lines 8150–8151 |
| "Plugin code runs in a sandbox with no browser APIs (no DOM, `fetch`, `XMLHttpRequest`, `setTimeout`)" | The package's global declarations give the sandbox its own `console`, `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval` and a `fetch` of Figma's own shape, which is why they cannot share a program with the DOM library. Whether Figma's docs or the typings are right about `setTimeout` at run time is not settled here. The plugin needs neither | PARTIAL | the package's `index.d.ts` lines 10–27, which this folder does NOT pin (only `plugin-api.d.ts` is pinned) |
| (not stated) | A bundle that reaches Effect's `encoding/Base64` module constructs a `TextEncoder` at load time; a context holding only `figma`, `__html__` and `console` throws on it. The plugin provides a minimal UTF-8 `TextEncoder` when the host has none | VERIFIED (in a bare `node:vm` context, not in Figma) | `figma-plugin/src/bundle.test.ts`, `figma-plugin/src/sandbox-globals.ts` |
