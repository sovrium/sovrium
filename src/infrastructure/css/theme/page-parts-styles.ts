/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The line a page sent in parts shows after the last part received: it stands
 * while nothing follows it and is hidden as soon as the next part arrives, by
 * this rule alone, so no script has to remove it and a reader without
 * JavaScript never keeps it.
 *
 * `:has(~ *)`, not `:not(:last-child)`: while a document is still arriving, a
 * browser does not yet know which child of an open element is its last, so
 * `:last-child` matches nothing there and the line would never show.
 */
const LOADING_REST_RULE = `[data-sovrium-loading-rest]:has(~ *) {
      display: none;
    }`

/** Generate the stylesheet of a page sent in parts. */
export function generatePagePartsStyles(): string {
  return ['/* ── Page sent in parts ── */', LOADING_REST_RULE].join('\n\n    ')
}
