# Figma Plugin API facts for the Sovrium pages plugin, pinned at `@figma/plugin-typings` 1.143.0

Authored 2026-10-19; re-pinned to 1.143.0 on 2026-11-24, every line number re-mapped and every
fact re-read (none changed). Line numbers point into `reference/plugin-api.d.ts.txt`, which is the
package's `plugin-api.d.ts` byte for byte, renamed with a `.txt` suffix so that `tsconfig.json`
(`include: ["scripts"]`) never loads it: it declares the global `figma` and would leak into the
repository's typecheck. `VERIFIED` means the typing states it; `PARTIAL` means only part of it is
established; `UNVERIFIED` means it was searched for and not found in a primary source.

## Building frames with auto layout

| Fact | Verdict | Where |
| --- | --- | --- |
| `figma.createFrame(): FrameNode`, `figma.createText(): TextNode`; text needs `await figma.loadFontAsync(fontName)` before `characters` is set | VERIFIED | lines 1067, 1086, 1698 |
| `layoutMode: 'NONE' \| 'HORIZONTAL' \| 'VERTICAL' \| 'GRID'` | VERIFIED | line 7928 |
| `itemSpacing: number`, `counterAxisSpacing: number \| null`, `paddingLeft/Right/Top/Bottom: number` | VERIFIED | lines 7932 on, 8296, 8344 |
| `layoutWrap: 'NO_WRAP' \| 'WRAP'`; `primaryAxisAlignItems`; `counterAxisAlignItems: 'MIN' \| 'MAX' \| 'CENTER' \| 'BASELINE'`; `primaryAxisSizingMode: 'FIXED' \| 'AUTO'` | VERIFIED | lines 8063, 8150, 8233, 7965 |
| `layoutSizingHorizontal` / `layoutSizingVertical: 'FIXED' \| 'HUG' \| 'FILL'`; `HUG` only on auto-layout frames and text, `FILL` only on auto-layout children, otherwise it THROWS | VERIFIED | lines 7670–7678 and the remark above 7678 — set it after the child is appended to its auto-layout parent |
| Child flags: `layoutAlign`, `layoutGrow`, `layoutPositioning: 'AUTO' \| 'ABSOLUTE'` | VERIFIED | lines 8720, 8730, 8764 |

## Components, variants, instances

| Fact | Verdict | Where |
| --- | --- | --- |
| `figma.createComponent()`, `figma.createComponentFromNode(node)` | VERIFIED | lines 1102, 1120 |
| There is no `createComponentSet()`: a set is made with `figma.combineAsVariants(components, parent, index?)`, subject to reparenting restrictions | VERIFIED | lines 1840–1857 |
| `ComponentSetNode.defaultVariant`; `ComponentNode.createInstance(): InstanceNode`; `InstanceNode.setProperties({ name: string \| boolean \| VariableAlias })`; `variantProperties` | VERIFIED | lines 11379–11483, 9905 |
| Variant property names come from the component names (`Prop=Value, …`) | UNVERIFIED | not stated in the typings read; check https://help.figma.com before relying on it |

## Variables

| Fact | Verdict | Where |
| --- | --- | --- |
| Resolved types: `BOOLEAN`, `COLOR`, `EASING`, `FLOAT`, `STRING`, `TIMING` | VERIFIED | line 11932 |
| `figma.variables.getLocalVariablesAsync(type?)`, `getLocalVariableCollectionsAsync()`, `getVariableByIdAsync(id)`, `importVariableByKeyAsync(key)` (library variables), `createVariableCollection(name)`, `createVariable(name, collection, type)` | VERIFIED | lines 2154–2298 |
| Modes: `collection.addMode(name): string`; a frame picks one per collection with `setExplicitVariableModeForCollection(collection, modeId)` | VERIFIED | lines 12259, 10821 |
| `node.setBoundVariable(field, variable \| null)` binds a node FIELD; the passing-an-id overload is deprecated and throws under `documentAccess: "dynamic-page"` | VERIFIED | lines 6719–6745 |
| Bindable node fields include `width`, `height`, `itemSpacing`, `counterAxisSpacing`, the four paddings, the four corner radii and `cornerRadius`, min/max width and height, stroke weights, `opacity`, `visible`, `characters`, `gridRowGap`, `gridColumnGap`; text fields `fontFamily`, `fontSize`, `fontStyle`, `fontWeight`, … | VERIFIED | `VariableBindableNodeField` line 6968, `VariableBindableTextField` below it |
| Colours are NOT a node field: a fill binds through `figma.variables.setBoundVariableForPaint(paint, 'color', variable)`, which RETURNS a new paint to assign back to `node.fills` | VERIFIED | lines 2257–2267 |
| Binding "by name" means resolving the name to a `Variable` first (`getLocalVariablesAsync` and match `name`); there is no by-name bind call | VERIFIED (by absence) | no `setBoundVariable` overload takes a name |

## Plugin data

| Fact | Verdict | Where |
| --- | --- | --- |
| `setPluginData(key, value)` / `getPluginData(key)` / `getPluginDataKeys()` on every node and style; private to the plugin ID; value is a string (JSON-encode anything else); `""` deletes; entry ≤ 100 kB | VERIFIED | `PluginDataMixin`, lines 6524–6550 |
| Changing the plugin ID makes earlier private data unreadable | VERIFIED | same block ("Data will become inaccessible if your plugin ID changes") |
| `setSharedPluginData(namespace, key, value)` is readable by every plugin; namespace ≥ 3 alphanumeric characters | VERIFIED | lines 6554–6572 |
| The data is stored for stability, not security: a user can decode it from a `.fig` | VERIFIED | caution in the same block |

## Getting the JSON out (and back in)

| Fact | Verdict | Where |
| --- | --- | --- |
| Plugin code runs in a sandbox with no browser APIs (no DOM, `fetch`, `XMLHttpRequest`, `setTimeout`); browser APIs live in the UI iframe made by `figma.showUI(html, options)` | VERIFIED | https://developers.figma.com/docs/plugins/how-plugins-run/ (read 2026-10-19); `showUI` line 383 |
| Code ↔ UI talk by `figma.ui.postMessage(msg)` / `parent.postMessage({ pluginMessage }, '*')`; `Blob`, `ArrayBuffer` and typed arrays other than `Uint8Array` cannot be sent | VERIFIED | https://developers.figma.com/docs/plugins/creating-ui/ (read 2026-10-19); `postMessage` line 2857 |
| The UI iframe is a null-origin iframe unless navigated to a URL | VERIFIED | creating-ui page, same date |
| A plugin cannot write to disk; the file leaves through the UI iframe, by building a `Blob` there and clicking an `<a download>` on an object URL | PARTIAL | the "no disk" half follows from the sandbox model above; the download pattern is community practice (Figma forum thread "proper way to save exports on the computer", the Penpot exporter plugin), NOT stated by Figma's docs, and whether Figma's iframe sandbox carries `allow-downloads` is UNVERIFIED |
| Reading a JSON back in: an `<input type="file">` in the UI iframe, then `postMessage` of its text to the code | UNVERIFIED | standard browser behaviour in an iframe; no Figma page read states it |
| Clipboard as a transport (`navigator.clipboard` in the UI iframe) | UNVERIFIED | not covered by either docs page |
| `node.exportAsync(settings)` returns image/SVG bytes (`Uint8Array` / string) — for rasters, not for the JSON | VERIFIED | lines 9311–9315 |
