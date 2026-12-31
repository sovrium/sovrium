/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a page was drawn in another customer organisation than the one its
 * reader works in now: what the server answers her now is not what such a page
 * shows. The page's region names the mark it was drawn under
 * (`<session>.<organisation>`), and her browser holds the one she has now. The
 * organisation's part is a digest nothing else the browser holds contains, the
 * same in every session: it is looked for as it is, so a session renewed, or
 * opened again in the same organisation, is no other place. A page naming no
 * organisation is never drawn elsewhere.
 */
export function drawnInAnotherOrganization(page = globalThis.document): boolean {
  const drawnIn = page
    ?.querySelector<HTMLElement>('[data-sovrium-mark]')
    ?.dataset['sovriumMark']?.split('.')[1]
  return drawnIn !== undefined && !page.cookie.includes(drawnIn)
}
