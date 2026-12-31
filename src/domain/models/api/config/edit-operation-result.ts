/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What every edit operation answers, whichever operation and whichever caller.
 *
 * One object, discriminated on `status`:
 *
 * - `done` — the change is written, checked and (when an instance is running)
 *   taken by it; `live` says which, and when it is not live `waitsFor` says
 *   what the person waits for: the app to start, a restart, or a reload still
 *   running. A change the running app refuses is never `done`: the operation
 *   puts the previous file back and answers `refused` (`would-break-app`), so
 *   a model never has to tell a broken change apart and undo it itself.
 * - `found` — the answer of a read (`where_is`); `showMe`, when set, is the page
 *   to open for what was asked (the sign-in page for a search of the login).
 * - `needs-consent` — the change would lose data, so nothing was written; the
 *   person is shown `losses` and decides. No core operation answers it; the
 *   shape is here so the operations that remove or retype a detail use it as is.
 *   Consent never travels in an operation's arguments, which stay closed: a
 *   model that sends `planHash` back consents to nothing. It is given beside
 *   the call by the one who saw the person decide (the desktop app after the
 *   person's click, the terminal after the person's typed yes, an outside AI
 *   tool only through a question its client puts to the person directly), and
 *   only for the plan it names: a plan read from an older file answers
 *   `needs-consent` again, with the new plan.
 * - `refused` — nothing was written; `reason` is one of a closed list a model
 *   can branch on, `summary` says it in plain words, `suggestions` offers the
 *   nearest names when a name was not found, and `choices`, when the call has
 *   a few readings the app can count, holds each as a label and the complete
 *   call it stands for. A choice never asks for a value or any text.
 *
 * `summary` is written for the person, in business words, in at most 500 bytes:
 * no YAML, no file path, no option name. A model can repeat it as it is.
 */

import { Schema } from 'effect'
import { LOGIN_PAGE_PATTERN } from '@/domain/models/app/auth/auth'

/** The most bytes a summary may hold, counted in UTF-8. */
export const SUMMARY_MAX_BYTES = 500

/** The most suggestions a refusal offers. */
export const SUGGESTIONS_MAX = 5

/** The most choices a refusal offers; with more readings it offers none. */
export const CHOICES_MAX = 6

/** The most places `where_is` answers. */
export const PLACES_MAX = 10

const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length

/**
 * A page of this app an answer hands out, by the sign-in page's own rule: one
 * leading `/`, no second `/` or `\` right after it (a browser reads `//host` and
 * `/\host` as another host), and no whitespace, `?`, `#` or `\`.
 */
const appPagePath = (description: string) =>
  Schema.String.annotate({ description }).check(Schema.isPattern(LOGIN_PAGE_PATTERN))

/** The person-facing sentence every result carries. */
export const OperationSummarySchema = Schema.String.annotate({
  description:
    'What happened, in business words, for the person. At most 500 bytes; never YAML, a file path or an option name.',
}).check(
  Schema.isMinLength(1),
  Schema.makeFilter((text: string) =>
    utf8Bytes(text) <= SUMMARY_MAX_BYTES
      ? undefined
      : `A summary holds at most ${SUMMARY_MAX_BYTES} bytes`
  )
)

/**
 * What kind of part of the app a change touched or a search found. `sign-in`
 * is listed first by every write that turned sign-in on, with the sign-in page.
 */
export const APP_PART_KINDS = [
  'entity',
  'field',
  'page',
  'access',
  'label',
  'automation',
  'sign-in',
] as const

export const AppPartKindSchema = Schema.Literals(APP_PART_KINDS)

/** One part of the app, named as the person sees it. */
export const AppPartSchema = Schema.Struct({
  kind: AppPartKindSchema,
  name: Schema.String.annotate({ description: 'The name as the app shows it.' }).check(
    Schema.isMinLength(1)
  ),
  entity: Schema.optionalKey(
    Schema.String.annotate({ description: 'For a detail: the kind of thing it belongs to.' })
  ),
  showMe: Schema.optionalKey(
    appPagePath('The page of the app where it can be seen, for example "/invoices".')
  ),
  details: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1))).annotate({
      description:
        'For a kind of thing a search found: the name of every one of its details, present when the summary does not list them.',
    })
  ),
  gone: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1))).annotate({
      description:
        'For a detail whose choices changed: every choice it no longer offers, held by a record or not.',
    })
  ),
  startsWithNone: Schema.optionalKey(
    Schema.Literal(true).annotate({
      description:
        'For a detail whose starting choice left with none in its place: a new record starts without it.',
    })
  ),
})

/** @public */
export type AppPart = Schema.Schema.Type<typeof AppPartSchema>

/**
 * What a change that is not live yet waits for:
 *
 * - `start` — no app is running; it shows the next time the app starts.
 * - `restart` — the app runs without reloading on save; it shows once restarted.
 * - `reload` — the app is reloading and had not finished when the answer was due.
 */
export const LIVE_WAITS = ['start', 'restart', 'reload'] as const

export const LiveWaitSchema = Schema.Literals(LIVE_WAITS).annotate({
  description:
    'Present only when live is false: what the change waits for before the person sees it.',
})

/** @public */
export type LiveWait = Schema.Schema.Type<typeof LiveWaitSchema>

/**
 * What anyone can still do with a page kept for signed-in people:
 *
 * - `records` — see the records it shows: they stay visible to anyone.
 * - `sign-up` — make an account, and so become a signed-in person.
 */
export const OPEN_TO_ANYONE = ['records', 'sign-up'] as const

const OPEN_TO_ANYONE_SCHEMA = Schema.Literals(OPEN_TO_ANYONE)

/** @public */
export type OpenToAnyone = Schema.Schema.Type<typeof OPEN_TO_ANYONE_SCHEMA>

/** The change is written and checked. */
export const OperationDoneSchema = Schema.Struct({
  status: Schema.Literal('done'),
  summary: OperationSummarySchema,
  changed: Schema.Array(AppPartSchema)
    .annotate({
      description: 'What changed. Empty when it was already so and nothing was written.',
    })
    .check(Schema.isMaxLength(50)),
  live: Schema.Boolean.annotate({
    description:
      'true when a running app has already taken the change; false otherwise, and waitsFor says why.',
  }),
  waitsFor: Schema.optionalKey(LiveWaitSchema),
  showMe: Schema.optionalKey(appPagePath('The page that shows the change best.')),
  openToAnyone: Schema.optionalKey(
    Schema.Array(OPEN_TO_ANYONE_SCHEMA)
      .annotate({
        description:
          'For a page or a kind of thing kept for signed-in people: what anyone can still do. "records": the records it shows stay visible to anyone, visitors included. "sign-up": anyone can get a signed-in session by themselves, by signing up through any way in or as a guest, and so reach it.',
      })
      .check(Schema.isMaxLength(OPEN_TO_ANYONE.length))
  ),
})

/** @public */
export type OperationDone = Schema.Schema.Type<typeof OperationDoneSchema>

/** The answer of a read. */
export const OperationFoundSchema = Schema.Struct({
  status: Schema.Literal('found'),
  summary: OperationSummarySchema,
  places: Schema.Array(AppPartSchema).check(Schema.isMaxLength(PLACES_MAX)),
  showMe: Schema.optionalKey(
    appPagePath('The page to open for what was asked, for example the sign-in page "/login".')
  ),
})

/** @public */
export type OperationFound = Schema.Schema.Type<typeof OperationFoundSchema>

/** One kind of data a change would lose, counted. */
export const DataLossSchema = Schema.Struct({
  what: Schema.String.annotate({
    description: 'What would be lost, in business words, for example "phone numbers".',
  }).check(Schema.isMinLength(1)),
  count: Schema.NullOr(
    Schema.Int.annotate({ description: 'How many; null when it could not be counted' }).check(
      Schema.isGreaterThanOrEqualTo(0)
    )
  ).annotate({
    description:
      'How many, or null when the records could not be counted (a database that cannot be read): the person is still asked, about "an unknown number"',
  }),
})

/** Nothing was written: the change would lose data and only the person may allow it. */
export const OperationNeedsConsentSchema = Schema.Struct({
  status: Schema.Literal('needs-consent'),
  summary: OperationSummarySchema,
  losses: Schema.Array(DataLossSchema).check(Schema.isMinLength(1)),
  planHash: Schema.String.annotate({
    description:
      'The digest of the plan the person is asked about. Consent is bound to it and given by the person, never by sending it back as an argument.',
  }).check(Schema.isPattern(/^[0-9a-f]{64}$/)),
})

/** @public */
export type OperationNeedsConsent = Schema.Schema.Type<typeof OperationNeedsConsentSchema>

/**
 * Why nothing was written. Closed, so a model branches on it without reading prose:
 *
 * - `invalid-arguments` — the call does not fit the operation's argument shape, or
 *   a kind needs something it was not given (a choice without its options).
 * - `unknown-name` — a name matched nothing; `suggestions` holds the nearest ones.
 * - `ambiguous-name` — a name matched several things; `suggestions` says which.
 * - `already-exists` — the name is taken by something different.
 * - `missing-prerequisite` — the app lacks something the change needs first
 *   (a board needs a choice detail).
 * - `would-break-app` — the app would not start with the change.
 * - `database-would-refuse` — the running app's data would not accept the change.
 * - `file-changed` — the file kept changing while the operation ran; call again.
 * - `not-allowed-here` — the part to change is outside what this project may edit.
 * - `not-found` — what a call asks to forget is not held; `suggestions` holds
 *   the nearest words that are.
 */
export const REFUSAL_REASONS = [
  'invalid-arguments',
  'unknown-name',
  'ambiguous-name',
  'already-exists',
  'missing-prerequisite',
  'would-break-app',
  'database-would-refuse',
  'file-changed',
  'not-allowed-here',
  'not-found',
  // The app can do it, but no operation sets it yet: the person is told so and
  // which manual page a developer reads, never handed a guess or the file.
  'out-of-reach',
] as const

export const RefusalReasonSchema = Schema.Literals(REFUSAL_REASONS)

/** @public */
export type RefusalReason = Schema.Schema.Type<typeof RefusalReasonSchema>

/** One reading of a refused call: its label in the app's names, and the call that makes it. */
const OperationChoiceSchema = Schema.Struct({
  label: Schema.String.annotate({
    description: 'What the choice means, in the app\'s own names (for example "Email")',
  }).check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  call: Schema.Struct({
    name: Schema.String.annotate({ description: 'The operation to call' }).check(
      Schema.isMinLength(1)
    ),
    args: Schema.Record(Schema.String, Schema.Unknown).annotate({
      description: 'Its complete arguments: the choice adds nothing to them',
    }),
  }).annotate({ description: 'The complete call this choice stands for' }),
})

/** Nothing was written, and why. */
export const OperationRefusedSchema = Schema.Struct({
  status: Schema.Literal('refused'),
  reason: RefusalReasonSchema,
  summary: OperationSummarySchema,
  suggestions: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1)))
      .annotate({ description: 'The nearest names, when a name was not found or was ambiguous.' })
      .check(Schema.isMaxLength(SUGGESTIONS_MAX))
  ),
  choices: Schema.optionalKey(
    Schema.Array(OperationChoiceSchema)
      .annotate({
        description:
          'The few things the call could mean in this app, each a complete call; one for a removal, which is never made unasked; none when more than six could.',
      })
      .check(Schema.isMinLength(1), Schema.isMaxLength(CHOICES_MAX))
  ),
})

/** @public */
export type OperationRefused = Schema.Schema.Type<typeof OperationRefusedSchema>

/** Every answer of every edit operation. */
export const EditOperationResultSchema = Schema.Union([
  OperationDoneSchema,
  OperationFoundSchema,
  OperationNeedsConsentSchema,
  OperationRefusedSchema,
])

/** @public */
export type EditOperationResult = Schema.Schema.Type<typeof EditOperationResultSchema>
