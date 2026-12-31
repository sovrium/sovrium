/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { JudgedAnswers } from './judged-answers'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'
import type { Effect } from 'effect'

/**
 * Database error for form-submission operations.
 */
export class FormSubmissionDatabaseError extends Data.TaggedError('FormSubmissionDatabaseError')<{
  readonly cause: unknown
}> {}

/**
 * Top-level form submission row shape returned by `createTopLevel`.
 */
export interface TopLevelFormSubmissionRow {
  readonly id: string
  readonly formName: string
  readonly formId: number
  readonly status: string
  readonly data: Record<string, unknown>
  readonly linkedRecordTable: string | null
  readonly linkedRecordId: string | null
}

/**
 * A top-level row reached by its private token (a draft's resume link, or a
 * submission's edit link), with what those two links need to decide.
 */
export interface AccessibleFormSubmissionRow {
  readonly id: string
  readonly status: string
  readonly data: Record<string, unknown>
  readonly submittedAt: Date
  readonly linkedRecordId: string | null
  readonly submitterUserId: string | null
}

/**
 * Which of `formNames` (forms taking one answer per account) the account
 * `userId` has already answered, as the submission ledger counts an answer:
 * the reader a page render asks before it draws an embed of one.
 */
export type ReadAnsweredForms = (
  formNames: readonly string[],
  userId: string
) => Promise<ReadonlySet<string>>

/**
 * Form Submission Repository Port.
 *
 * Backs `system.form_submissions` — supports two coexisting submission
 * shapes:
 *
 *   1. **Share-link forms** (`create`): public forms exposed via a share
 *      token. Keyed by (pageName, shareToken, tableName, submittedData).
 *
 *   2. **Top-level forms** (`createTopLevel`): first-class forms defined
 *      under `app.forms[]`. Keyed by (formName, formId, status, data,
 *      linkedRecordTable, linkedRecordId).
 *
 * `countRecentByIp` is the rate-limit primitive: returns the number of
 * non-deleted submissions from `ipAddress` within the last
 * `windowSeconds`. Spec contract: 10 per IP per minute.
 */
/** One of a respondent's earlier submissions: its id, its answers and when it was made. */
export interface EarlierSubmissionRow {
  readonly id: string
  readonly data: Readonly<Record<string, unknown>>
  readonly submittedAt: Date
}

export class FormSubmissionRepository extends Context.Service<
  FormSubmissionRepository,
  WithinOrganization<{
    readonly create: (input: {
      readonly pageName: string
      readonly shareToken: string
      readonly tableName: string
      readonly submittedData: Record<string, unknown>
      readonly guestEmail?: string
      readonly ipAddress?: string
    }) => Effect.Effect<Record<string, unknown>, FormSubmissionDatabaseError>
    readonly countRecentByIp: (input: {
      readonly ipAddress: string
      readonly windowSeconds: number
    }) => Effect.Effect<number, FormSubmissionDatabaseError>
    readonly createTopLevel: (input: {
      readonly formName: string
      readonly formId: number
      readonly status: string
      readonly statusReason?: string
      readonly data: JudgedAnswers
      readonly linkedRecordTable?: string
      readonly linkedRecordId?: string
      /**
       * SHA-256(salt + submitter IP) as 64 hex chars, over a salt derived from
       * the install's root secret and stable across restarts. The top-level
       * forms write path NEVER receives a raw IP
       * + S5 GDPR-erasure require hash-on-write at the submission boundary.
       */
      readonly submitterIpHash?: string
      readonly userAgent?: string
      readonly submitterUserId?: string
      /** The address a draft's resume link was mailed to. */
      readonly guestEmail?: string
      /** SHA-256 of the row's private token; the token itself is never stored. */
      readonly accessTokenHash?: string
      /** The form's classification label at acceptance, in the app's default language. */
      readonly classification?: string | undefined
    }) => Effect.Effect<TopLevelFormSubmissionRow, FormSubmissionDatabaseError>
    /**
     * Count non-deleted top-level submissions for `formName` whose status is
     * one of `statuses`. Backs the `availability.maxSubmissions` cap, which
     * counts only "real" submissions (`received` / `processing` / `done`) and
     * ignores `spam` / `failed` rows.
     */
    /**
     * The stored answers of the non-deleted submissions of `formName` whose
     * status is one of `statuses`, newest first, at most `limit`. Backs a
     * form's results summary, which reads no more than that bound.
     */
    readonly listAcceptedAnswers: (input: {
      readonly formName: string
      readonly statuses: readonly string[]
      readonly limit: number
    }) => Effect.Effect<readonly Readonly<Record<string, unknown>>[], FormSubmissionDatabaseError>
    /**
     * What tells whether the accepted answers of `formName` changed: how many
     * non-deleted submissions have one of `statuses`, the newest one's
     * `submitted_at`, the newest edit, the sum of their `submitted_at` and the
     * greatest id, in one aggregate read over the form's rows: `count`, and
     * `stamp` folding the five. Two equal stamps mean the same answers, so a
     * results summary computed for one serves the other.
     */
    readonly readAcceptedAnswersStamp: (input: {
      readonly formName: string
      readonly statuses: readonly string[]
    }) => Effect.Effect<
      { readonly count: number; readonly stamp: string },
      FormSubmissionDatabaseError
    >
    readonly countByFormNameAndStatus: (input: {
      readonly formName: string
      readonly statuses: readonly string[]
      /** The table the form files into, if any: a shared one is one stock for every organisation. */
      readonly table?: string | undefined
      /** Count only the rows this account submitted (one answer per account). */
      readonly submitterUserId?: string
    }) => Effect.Effect<number, FormSubmissionDatabaseError>
    /**
     * Atomically reserve a submission slot under a hard `maxSubmissions`
     * cap. Inserts a single ledger row IFF the current count of non-deleted
     * rows whose status is in `countStatuses` is strictly less than
     * `maxSubmissions`. Returns the inserted row, or `undefined` when the
     * cap was already reached.
     *
     * The count + insert run in one statement (`INSERT ... SELECT ... WHERE
     * (SELECT count ...) < cap`) so concurrent submissions cannot both
     * observe the same pre-insert count and overshoot the cap.
     *
     * `onePerSubmitter` adds the one-answer-per-account guard to the same
     * statement: no row of `countStatuses` may already name `submitterUserId`
     * (and none is inserted without one). Either guard may stand alone.
     */
    readonly reserveTopLevelSlot: (input: {
      readonly formName: string
      readonly formId: number
      readonly status: string
      readonly data: JudgedAnswers
      readonly maxSubmissions?: number
      readonly countStatuses: readonly string[]
      readonly onePerSubmitter?: boolean
      /**
       * The limited options this submission chooses: the row is inserted only
       * while each of them has fewer counted rows naming it (its value under
       * `key`, or a list holding it) than its `limit`.
       */
      readonly optionLimits?: ReadonlyArray<{
        readonly key: string
        readonly value: string
        readonly limit: number
      }>
      readonly linkedRecordTable?: string
      readonly linkedRecordId?: string
      /** SHA-256 hash of submitter IP. See `createTopLevel.submitterIpHash`. */
      readonly submitterIpHash?: string
      readonly userAgent?: string
      readonly submitterUserId?: string
      /** The form's classification label at acceptance, in the app's default language. */
      readonly classification?: string | undefined
    }) => Effect.Effect<TopLevelFormSubmissionRow | undefined, FormSubmissionDatabaseError>
    /**
     * How many counted rows of `formName` name each option (its value under
     * `key`, or a list holding it), in the order given: one read, whatever the
     * number of options.
     */
    /**
     * A quiz's kept explanations (`quiz.explanations`), read in one query: the
     * live rows whose kept column is ticked and whose question column names one
     * of `questions`, one per question (the latest `updated_at`, then the
     * highest id), as the question and its text.
     */
    readonly readKeptExplanations: (input: {
      readonly table: string
      readonly questionColumn: string
      readonly textColumn: string
      readonly keptColumn: string
      readonly questions: readonly string[]
    }) => Effect.Effect<
      readonly { readonly question: string; readonly text: string }[],
      FormSubmissionDatabaseError
    >
    readonly countChosenOptions: (input: {
      readonly formName: string
      readonly statuses: readonly string[]
      /** The table the form files into, if any: a shared one is one stock for every organisation. */
      readonly table?: string | undefined
      readonly options: ReadonlyArray<{ readonly key: string; readonly value: string }>
    }) => Effect.Effect<readonly number[], FormSubmissionDatabaseError>
    /**
     * The newest counted rows of `formName` the account `submitterUserId`
     * submitted, at most `limit`, newest first: what a respondent's list of
     * her earlier answers reads (`prefetch.earlierSubmission`).
     */
    readonly listSubmitterSubmissions: (input: {
      readonly formName: string
      readonly submitterUserId: string
      readonly statuses: readonly string[]
      readonly limit: number
    }) => Effect.Effect<readonly EarlierSubmissionRow[], FormSubmissionDatabaseError>
    /** The counted row `id` of `formName`, only when `submitterUserId` submitted it. */
    readonly findSubmitterSubmission: (input: {
      readonly formName: string
      readonly submitterUserId: string
      readonly statuses: readonly string[]
      readonly id: string
    }) => Effect.Effect<EarlierSubmissionRow | undefined, FormSubmissionDatabaseError>
    /**
     * Update the lifecycle status (and optional reason) on a previously
     * inserted top-level form submission. Used by the form-trigger pipeline
     * to advance `received → processing → done | failed` after the bound
     * automation completes (or returns a non-success outcome).
     *
     * Returns void; submitters never see the status change directly. When
     * `id` does not match an existing row the call is a no-op.
     */
    readonly updateStatus: (input: {
      readonly id: string
      readonly status: string
      readonly statusReason?: string | null
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
    /** Attach the digest of a submission's edit-link token to its row. */
    readonly setAccessTokenHash: (input: {
      readonly id: string
      readonly accessTokenHash: string
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
    /**
     * The live row of `formName` stored under `accessTokenHash`, if any.
     * `toWrite` asks for a row the caller may change: staff, who open the links
     * of every organisation, find none of an organisation's.
     */
    readonly findByAccessToken: (input: {
      readonly formName: string
      readonly accessTokenHash: string
      readonly toWrite?: true
    }) => Effect.Effect<AccessibleFormSubmissionRow | undefined, FormSubmissionDatabaseError>
    /** Attach the digest of a quiz respondent's result-page token to her row. */
    readonly setResultTokenHash: (input: {
      readonly id: string
      readonly resultTokenHash: string
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
    /** The live, accepted row of `formName` whose result page `resultTokenHash` opens, if any. */
    readonly findByResultToken: (input: {
      readonly formName: string
      readonly resultTokenHash: string
    }) => Effect.Effect<AccessibleFormSubmissionRow | undefined, FormSubmissionDatabaseError>
    /** Hard-delete one row (a consumed or expired draft holds personal data). */
    readonly deleteById: (input: {
      readonly id: string
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
    /**
     * Hard-delete the drafts of `formName` saved before `savedBefore` — their
     * resume links have expired. Answers how many went.
     */
    readonly deleteDraftsSavedBefore: (input: {
      readonly formName: string
      readonly savedBefore: Date
    }) => Effect.Effect<number, FormSubmissionDatabaseError>
    /**
     * Hard-delete every draft of a form NOT in `formNames` — a form removed, or
     * one no longer declaring `saveAndResume`, whose links can reopen nothing.
     */
    readonly deleteDraftsOutside: (input: {
      readonly formNames: readonly string[]
    }) => Effect.Effect<number, FormSubmissionDatabaseError>
    /**
     * The newest autosaved draft of `formName` kept under `submitterUserId`
     * (`saveAndResume.autosave`): status `draft`, no token. `savedAt` is its
     * last save, which its expiry counts from.
     */
    readonly findAutosavedDraft: (input: {
      readonly formName: string
      readonly submitterUserId: string
    }) => Effect.Effect<
      | {
          readonly id: string
          readonly data: Record<string, unknown>
          readonly savedAt: Date
        }
      | undefined,
      FormSubmissionDatabaseError
    >
    /**
     * Keep `data` as the one autosaved draft of `formName` under
     * `submitterUserId`, in one transaction: every earlier one is deleted and
     * a fresh row inserted (its expiry counts from this save), so a save that
     * fails midway leaves the previous draft, never none.
     */
    readonly replaceAutosavedDraft: (input: {
      readonly formName: string
      readonly formId: number
      readonly submitterUserId: string
      readonly data: JudgedAnswers
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
    /** Hard-delete every autosaved draft of `formName` kept under `submitterUserId`. */
    readonly deleteAutosavedDrafts: (input: {
      readonly formName: string
      readonly submitterUserId: string
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
    /** Replace a row's stored answers (an edit through the edit link). */
    readonly updateData: (input: {
      readonly id: string
      readonly data: JudgedAnswers
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
    /**
     * Hold the per-form lock a reservation takes until the enclosing
     * transaction ends: on PostgreSQL a transaction-scoped advisory lock keyed
     * on the form's name; on SQLite nothing, its one write transaction already
     * serialising every writer. Meaningful only inside a transaction
     * (`RecordWriteUnit`), where it makes a count and the write it guards one
     * step against every other submission or edit of the form.
     */
    readonly lockForm: (input: {
      readonly formName: string
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
    /**
     * Name the record a reserved row's submission wrote: a row reserved before
     * its record existed is told which record is its own, so the edit link
     * reaches it.
     */
    readonly linkRecord: (input: {
      readonly id: string
      readonly linkedRecordId: string
    }) => Effect.Effect<void, FormSubmissionDatabaseError>
  }>
>()('FormSubmissionRepository') {}
