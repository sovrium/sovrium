/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a signed-in respondent's form is filled from (`forms[].prefetch`):
 *
 * - `record` — her own row of a table, found by one column equal to a property
 *   of her account and read through the records list WITH HER RIGHTS (her row
 *   rules, her field permissions and the masks the list applies): a column she
 *   may not read stays empty, and a row she may not read is a row not found.
 *   No row, or more than one, fills nothing. At most two rows are read.
 * - `earlierSubmission` — her own earlier submissions of the form (ledger rows
 *   whose submitter is her account, never an address typed in a field), newest
 *   first and at most `limit`, and one of them by its id: any other id (another
 *   person's, deleted, unknown) finds nothing, and the page is the same.
 *
 * A value a choice does not offer is left out; a file or signature answer is
 * never carried over. Nothing is stored, and nothing is kept between requests.
 */

import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { synthesizeCallerSession } from '@/application/use-cases/tables/list-records-as-caller'
import { createListRecordsProgram } from '@/application/use-cases/tables/list-records-program'
import {
  answersFromLedgerData,
  draftableAnswers,
} from '@/domain/models/app/forms/form-access-link-service'
import { offeredPrefetchValues } from '@/domain/models/app/forms/form-prefetch-service'
import type { EarlierSubmissionRow } from '@/application/ports/repositories/forms/form-submission-repository'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** The statuses of a submission that was accepted and kept. */
const ACCEPTED_STATUSES = ['received', 'processing', 'done'] as const

/** The signed-in respondent a prefetch reads for: her id, role and account values. */
export interface PrefetchReader {
  readonly userId: string
  readonly role: string
  /** Her account's properties (`email`, `id`, and her custom attributes). */
  readonly account: Readonly<Record<string, unknown>>
}

/** The property of her account a `$user.<prop>` match names, or nothing. */
const accountValueOf = (reader: PrefetchReader, reference: string): unknown => {
  const prop = reference.replace(/^\$user\./, '')
  const direct = reader.account[prop]
  if (direct !== undefined && direct !== null) return direct
  const attributes = reader.account['attributes'] as Readonly<Record<string, unknown>> | undefined
  return attributes?.[prop]
}

/** The one column a record is matched on, with her account's value for it; nothing without one. */
const matchOf = (
  match: Readonly<Record<string, string>> | undefined,
  reader: PrefetchReader | undefined
) => {
  const [[column, reference] = []] = Object.entries(match ?? {})
  if (reader === undefined || column === undefined || reference === undefined) return undefined
  const value = accountValueOf(reader, reference)
  return value === undefined || value === null || value === ''
    ? undefined
    : { column, value, userId: reader.userId, role: reader.role }
}

/**
 * The questions `prefetch.record` fills for `reader`, each with its value from
 * her one matching row; nothing when the form fetches no record, when her
 * account lacks the matched property, or when no single row matches.
 */
export const readPrefetchedRecord = (input: {
  readonly app: App
  readonly form: Readonly<Form>
  readonly reader: PrefetchReader | undefined
}) =>
  Effect.gen(function* () {
    const fetch = input.form.prefetch?.record
    const match = matchOf(fetch?.match, input.reader)
    if (fetch === undefined || match === undefined) return {}
    const page = yield* createListRecordsProgram({
      session: synthesizeCallerSession(match.userId, {
        id: 'form-prefetch',
        token: 'form-prefetch',
      }),
      tableName: fetch.table,
      app: input.app,
      userRole: match.role,
      filter: { and: [{ field: match.column, operator: 'equals', value: match.value }] },
      // Two are enough to tell one row from several.
      limit: 2,
      offset: 0,
    })
    const [row, another] = page.records
    if (row === undefined || another !== undefined) return {}
    return offeredPrefetchValues(input.app, input.form, fetch.fields, row.fields)
  }).pipe(
    // A table refusing her, or a failed read, fills nothing: the page says nothing of it.
    Effect.tapCause((cause) => Effect.logWarning('forms.read-prefetched-record failed', { cause })),
    Effect.orElseSucceed(() => ({})),
    Effect.withSpan('forms.read-prefetched-record', { attributes: { form: input.form.name } })
  )

/** Her newest earlier submissions of `form`, at most its `limit` (5 by default). */
export const listEarlierSubmissions = (form: Readonly<Form>, reader: PrefetchReader | undefined) =>
  Effect.gen(function* () {
    const listing = form.prefetch?.earlierSubmission
    if (listing === undefined || reader === undefined) return [] as readonly EarlierSubmissionRow[]
    const repo = yield* FormSubmissionRepository
    return yield* repo.listSubmitterSubmissions({
      formName: form.name,
      submitterUserId: reader.userId,
      statuses: ACCEPTED_STATUSES,
      limit: listing.limit ?? 5,
    })
  }).pipe(Effect.withSpan('forms.list-earlier-submissions', { attributes: { form: form.name } }))

/**
 * The query parameter naming the earlier submission a new one starts from: the
 * page is opened with it, and posts it back with the answers.
 */
export const EARLIER_SUBMISSION_PARAM = 'from'

/**
 * The answers of her earlier submission `id`, as a new submission starts from
 * them: files and signatures left out, choices a question no longer offers
 * left out. Nothing for an id that is not one of her own.
 */
export const readEarlierAnswers = (input: {
  readonly app: App
  readonly form: Readonly<Form>
  readonly reader: PrefetchReader | undefined
  readonly id: string | undefined
}) =>
  Effect.gen(function* () {
    const { form, reader, id } = input
    if (form.prefetch?.earlierSubmission === undefined || reader === undefined || !id) return {}
    const repo = yield* FormSubmissionRepository
    const row = yield* repo.findSubmitterSubmission({
      formName: form.name,
      submitterUserId: reader.userId,
      statuses: ACCEPTED_STATUSES,
      id,
    })
    if (row === undefined) return {}
    return draftableAnswers(form, input.app.tables, answersFromLedgerData(form, row.data))
  }).pipe(Effect.withSpan('forms.read-earlier-answers', { attributes: { form: input.form.name } }))
