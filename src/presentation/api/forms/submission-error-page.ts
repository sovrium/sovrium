/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import type { Context } from 'hono'

/*
 * The error page a native form post is answered with, and the validation 400
 * every field refusal of a submission shares: the building blocks of the
 * submission responses (`submission-responses.ts`) and of their upload
 * refusals (`submission-upload-responses.ts`).
 */

/**
 * Render a minimal HTML error page when a native browser form submission
 * fails. The user agent navigates to the API endpoint when the form posts
 * via `<form action="/api/forms/.../submissions">`, so a JSON body would
 * surface as raw text in the address bar; an HTML page with a clear error
 * message is far friendlier and lets the test assertions key on visible
 * text (`getByText(/parent.*does not exist|422/i)`).
 *
 * The status code is exposed via `data-status` and the page title; the
 * single visible element is a `<p>` carrying the error message itself.
 * Keeping the visible text to one element avoids strict-mode locator
 * collisions when assertions match multiple substrings (e.g. `/422|parent
 * does not exist/i` would otherwise resolve to both an `<h1>` and a `<p>`).
 *
 * Kept inline (no template engine) because the foundation tier renders
 * simple, untranslated text. A follow-up tier can route this through the
 * theme and i18n systems once an inline-create error UX needs more polish.
 */
export function renderSubmissionErrorHtml(message: string, statusLabel: string): string {
  const safe = escapeHtmlAttribute(message)
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${statusLabel}</title></head><body><main class="form-error" data-status="${statusLabel}"><p>${safe}</p></main></body></html>`
}

/**
 * Render a validation 400 (form-level required, column-level required, or
 * other field-rule rejection). All three shapes share the same response
 * envelope so client-side UIs can consume one path.
 *
 * A `sentence` reason already names the field by its label, so the top-level
 * message is the reason itself: the column name never reaches the page.
 */
export function respondValidation400(
  c: Context,
  isJsonClient: boolean,
  fieldName: string,
  reason:
    | string
    | {
        readonly sentence: string
        /** Other fields refused with it, each with its own reason, listed after it. */
        readonly alsoRefused?: ReadonlyArray<{ readonly name: string; readonly message: string }>
      }
): Response {
  const message = typeof reason === 'string' ? reason : reason.sentence
  const fullMessage =
    fieldName && typeof reason === 'string' ? `${fieldName} ${message}`.trim() : message
  const others = typeof reason === 'string' ? [] : (reason.alsoRefused ?? [])
  const fieldErrors = fieldName ? [{ name: fieldName, message }, ...others] : []
  if (isJsonClient) {
    return c.json({ error: 'validation_failed', message: fullMessage, fieldErrors }, 400)
  }
  return c.html(renderSubmissionErrorHtml(message, '400 — validation failed'), 400)
}
