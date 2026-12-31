/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A signed-in respondent's form page filled from what `forms[].prefetch`
 * fetches for her: her own record (`record`), or the earlier submission she
 * chose (`?from=<id>`, `earlierSubmission`), and above the form the list of
 * her own earlier submissions, each a link starting a new submission from it.
 *
 * The values reach only her own page, which a form open to signed-in accounts
 * alone already serves `private, no-store`; nothing is kept between requests.
 * A private link (an edit, a resumed or autosaved draft, a page drawn again)
 * wins over a prefetch.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { listEarlierSubmissions } from '@/application/use-cases/forms/read-form-prefetch'
import { escapeHtmlAttribute, escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { zonedIsoDate } from '@/domain/kernel/time/zoned-calendar'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { resolveDocumentLang } from '@/presentation/render/forms/form-document-lang'
import { withMarkupBeforeForm } from '@/presentation/render/forms/form-refused-markup'
import { resolveAutosavedDraft, resolveResumeLink } from './access-link-handlers'
import { FROM_PARAM, prefetchedPageLink, prefetchReaderOf } from './form-prefetched-answers'
import { redrawnPageLink } from './native-post-answer'
import type { FormRequestSession } from './access-gate'
import type { FormLinkState } from './access-link-handlers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/**
 * The answers the page opens with, the first that applies: an edit, a draft
 * reopened from its resume link, an autosaved draft, a page drawn again after
 * a refused post, else what a prefetch fetched for her.
 */
export const pageLinkFor = (
  c: Context,
  app: App,
  forms: { readonly form: Readonly<Form>; readonly shown: Readonly<Form> },
  who: {
    readonly editLink: FormLinkState | undefined
    readonly session: FormRequestSession | undefined
    readonly visitor: Readonly<Record<string, unknown>> | undefined
  }
) =>
  Effect.gen(function* () {
    const { form, shown } = forms
    return (
      who.editLink ??
      (yield* resolveResumeLink(c, form)) ??
      (yield* resolveAutosavedDraft(c, form, who.session)) ??
      redrawnPageLink(c) ??
      (yield* prefetchedPageLink(c, app, shown, who))
    )
  })

/**
 * The day a submission was made, as the list prints it: its calendar day in the
 * instance zone (`SOVRIUM_TIMEZONE`), the day the respondent's instance lives in.
 */
export const submissionDayOf = (instant: Readonly<Date>, zone: string): string =>
  zonedIsoDate(instant, zone)

/**
 * `html` with the list of her earlier submissions above the form, when the
 * form lists them and she has any; `html` as it was otherwise.
 */
export const withEarlierAnswersList = (
  c: Context,
  app: App,
  form: Readonly<Form>,
  who: {
    readonly session: FormRequestSession | undefined
    readonly visitor: Readonly<Record<string, unknown>> | undefined
    readonly html: string
    /** The language the page is served in (`servedFormLanguage`). */
    readonly activeLang: string | undefined
  }
) =>
  Effect.gen(function* () {
    const listing = form.prefetch?.earlierSubmission
    const rows = yield* listEarlierSubmissions(
      form,
      prefetchReaderOf(form, who.session, who.visitor)
    )
    if (listing === undefined || rows.length === 0) return who.html
    const lang = resolveDocumentLang(app.languages, who.activeLang)
    const title = resolveInterpreterString('form.prefetchEarlier', lang, app.languages)
    const zone = instanceZoneId(yield* ProcessEnv)
    const items = rows.map((row) => {
      const label = listing.labelField === undefined ? undefined : row.data[listing.labelField]
      const text = typeof label === 'string' && label !== '' ? `${label} · ` : ''
      const href = `${c.req.path}?${FROM_PARAM}=${encodeURIComponent(row.id)}`
      return `<li><a href="${escapeHtmlAttribute(href)}" class="underline">${escapeHtmlText(text)}${submissionDayOf(row.submittedAt, zone)}</a></li>`
    })
    const nav =
      `<nav aria-label="${escapeHtmlAttribute(title)}" class="form-earlier-answers mb-4 text-sm">` +
      `<p class="font-medium">${escapeHtmlText(title)}</p><ul class="flex flex-col gap-1">${items.join('')}</ul></nav>`
    return withMarkupBeforeForm(who.html, form.name, nav)
  })
