/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a capture file is called, and which of them belong to a scheme.
 *
 * ## Why this is its own module
 *
 * The name shape is the contract BETWEEN the two scripts beside it:
 * `capture-console.ts` authors the names and `compare-captures.ts` reads them
 * back, and `capture.json` is only a source of truth if both agree on which
 * files it is allowed to speak for. It was defined twice — a `fileNameFor`
 * here, a `partN` regex there — which is a drift waiting to happen: the day one
 * of them learns a new shape, the other silently stops seeing those files, and
 * "the manifest names every PNG" becomes false without either file changing.
 *
 * Neither script could own it without dragging its own dependencies into the
 * other. `capture-console.ts` imports `@playwright/test`; `compare-captures.ts`
 * imports `pixelmatch` and `pngjs`. Importing either from the other pulls a
 * browser or an image decoder into a process that has no use for it, so the
 * shared half moved here, where it needs nothing at all.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 * @see scripts/harness/console-capture/compare-captures.ts
 */

/** `light.png`, or `light.part3.png` when the page was split. */
export const fileNameFor = (scheme: string, part?: number): string =>
  part === undefined ? `${scheme}.png` : `${scheme}.part${String(part)}.png`

/**
 * Every file name in a folder that CLAIMS to belong to `scheme`.
 *
 * Name-derived, and deliberately so: a name is a claim, and both callers exist
 * to check that claim against the manifest rather than believe it. The comparer
 * refuses a claim the manifest does not confirm; the capture deletes it.
 *
 * Matched on the two shapes {@link fileNameFor} can produce and nothing else, so
 * `light.partA.png` and `light.part1.jpg` are not capture files and are left
 * alone — this function's answer authorises a DELETE downstream, and the blast
 * radius of a loose pattern here is somebody else's file.
 */
export const schemePngsIn = (files: readonly string[], scheme: string): readonly string[] =>
  files.filter((f) => f === `${scheme}.png` || new RegExp(`^${scheme}\\.part\\d+\\.png$`).test(f))

/**
 * The files a freshly written manifest ORPHANS: this scheme's PNGs that the new
 * manifest does not name.
 *
 * A page's part count changes whenever its height crosses a band boundary — a
 * section is added, a capture band is pinned, a font round re-flows the page —
 * and the previous run's files do not go anywhere. A three-part capture that
 * becomes two leaves `part3` behind; a split page that becomes a single image
 * leaves every `partN` behind; a single image that starts splitting leaves the
 * bare `<scheme>.png`.
 *
 * Each of those is a file the manifest-first comparer then refuses to score
 * around, correctly and loudly. The capture already knows exactly which files it
 * just wrote, so it is the one thing in the pipeline that can
 * tell an orphan from a deliberate file without guessing.
 *
 * SCOPED TO ONE SCHEME, and that is the safety property. `light` and `dark` are
 * captured in separate passes and a run may legitimately do only one of them
 * (`--scheme light`), so a sweep that looked at the folder rather than at the
 * scheme would delete a perfectly good `dark.png` every time light was
 * recaptured alone.
 */
export const orphanedCaptureFiles = (
  present: readonly string[],
  scheme: string,
  named: readonly string[]
): readonly string[] => {
  const keep = new Set(named)
  return schemePngsIn(present, scheme).filter((f) => !keep.has(f))
}

/**
 * One path SEGMENT, kebab-cased: lower case, `[a-z0-9-]` only, no leading,
 * trailing or doubled dash. `''` for an input with nothing left to keep.
 *
 * The behaviour runner builds folder names out of scenario ids, state names and
 * page routes, all of them authored; a route is the one with structure in it
 * (`/blog/:slug` → `blog-slug`). Living here, beside the other name rules, is
 * what keeps the two capture modes from growing two sanitisers that disagree on
 * where a dash goes.
 */
export const kebabSegment = (raw: string): string =>
  raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
