/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SUBMISSION_SURFACE_PARAM } from '@/domain/models/app/forms/submission-ledger-service'
import type { ResolvedFormField } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'

/**
 * A field the browser posts as a file. A form offering one is drawn
 * `multipart/form-data`, so a post made without script carries the bytes
 * picked, not the file's name alone; any other form keeps its URL-encoded post.
 */
const offersFile = (field: Pick<ResolvedFormField, 'inputElement'>): boolean =>
  field.inputElement === 'file' || field.inputElement === 'file-multi'

/** A private link's address, naming the language its page is read in: an answer is refused in it. */
const inLanguage = (action: string, lang: string | undefined): string =>
  lang === undefined
    ? action
    : `${action}${action.includes('?') ? '&' : '?'}lang=${encodeURIComponent(lang)}`

/**
 * Build the `<form>` element attribute set.
 *
 * Comments preserved from the prior inline declaration:
 * When `lockPrefill: true`, the host page tags the form with
 * `data-inline-prefill` so the submission handler can revalidate the
 * parent record on POST. The tag also serves as the source-of-truth
 * flag for the test suite — it distinguishes inline-create submissions
 * from standalone form submits even when the locked column is also
 * present in the body. Cast is necessary because TS narrows conditional
 * spreads to optional keys (`{ 'data-embed'?: string | undefined }`)
 * which doesn't widen to Record<string, string>.
 *
 * The runtime intercepts submit and runs its own constraint-validation
 * pass via `checkValidity()` on each input, so the browser's native
 * pre-submit validation popup must be suppressed (otherwise it fires
 * BEFORE our submit listener and we never see the event). Embedded
 * forms keep native validation on — the host page may not have a
 * runtime mounted, and we still want the popup as a baseline UX.
 */
export function buildFormAttributes(
  form: Readonly<Form>,
  flags: {
    readonly embed: boolean
    readonly embedded: boolean
    readonly lockPrefill: boolean
    /** Where a private link's page posts instead: a resumed draft, an edit. */
    readonly action?: string | undefined
    /** The page's language, in an app that declares languages: a translatable answer is filed under it. */
    readonly lang?: string | undefined
    /** The earlier submission the page starts from (`?from=`): the server reads it again. */
    readonly from?: string | undefined
  },
  fields: ReadonlyArray<Pick<ResolvedFormField, 'inputElement'>> = []
): Readonly<Record<string, string>> {
  const { embed, embedded, lockPrefill } = flags
  // An embed names its surface: it decides the ledger write (`storesSubmission`).
  const params = new URLSearchParams([
    ...(embedded ? [[SUBMISSION_SURFACE_PARAM, 'embed']] : []),
    ...(flags.lang === undefined ? [] : [['lang', flags.lang]]),
    ...(flags.from === undefined ? [] : [['from', flags.from]]),
  ])
  const query = params.size === 0 ? '' : `?${params.toString()}`
  const own = `/api/forms/${form.name}/submissions${query}`
  return {
    method: 'POST',
    action: flags.action === undefined ? own : inLanguage(flags.action, flags.lang),
    'data-form-name': form.name,
    ...(fields.some(offersFile) ? { encType: 'multipart/form-data' } : {}),
    ...(embed ? { 'data-embed': 'true' } : {}),
    ...(lockPrefill ? { 'data-inline-prefill': 'locked' } : {}),
  } as Readonly<Record<string, string>>
}
