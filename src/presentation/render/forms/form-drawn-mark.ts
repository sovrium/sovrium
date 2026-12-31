/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The hidden field a drawn form says which page it was sent from with, in an
 * app serving several customer organisations: the mark the page was drawn
 * under (`api/middleware/session-mark.ts`). A browser running the page's
 * script says it in a header instead (`render/scripts/drawn-page-script.ts`);
 * this field is what a browser running none posts. Never stored, never written
 * to the table, never passed to an automation: the server judges it, then
 * takes it out of the answers (`api/forms/drawn-page-post.ts`).
 */
export const DRAWN_FOR_FIELD = '_drawn_for'

/** The opening tag of a form this app draws: the one naming its form (`form-attributes.ts`). */
const DRAWN_FORM = /<form\b[^>]*\sdata-form-name="[^>]*>/g

/**
 * `html` with each form it draws naming `mark`, the mark of the page this
 * answer is; as it was without a mark, and where it draws no form. Written per
 * answer, on the way out: a page kept by a cache holds nobody's mark.
 */
export const withDrawnMark = (html: string, mark: string | undefined): string =>
  mark === undefined || !html.includes(' data-form-name="')
    ? html
    : html.replace(
        DRAWN_FORM,
        (tag) => `${tag}<input type="hidden" name="${DRAWN_FOR_FIELD}" value="${mark}"/>`
      )
