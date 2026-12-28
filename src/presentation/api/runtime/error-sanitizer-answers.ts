/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two answers `error-sanitizer.ts` gives to a refusal of the caller's
 * VALUES: a database constraint, and a table's business rule. Both are a 4xx
 * about the request, attributed to a field when one can be named.
 */

import { ACCOUNT_GONE_MESSAGE, accountGoneIn } from '@/domain/errors/account-gone-error'
import { CONSTRAINT_MESSAGES, type ConstraintViolationClass } from '@/domain/errors/driver-failure'
import { linkCapacityAnswerMessage, linkCapacityLimitOf } from '@/domain/errors/link-capacity-error'
import { organizationErasingIn } from '@/domain/errors/organization-erasing-error'
import { isStatementStopped } from '@/domain/errors/statement-stopped-error'
import { isStatementTooLarge } from '@/domain/errors/statement-too-large-error'
import { NOT_FOUND_ERROR, NOT_FOUND_MESSAGE } from '@/domain/models/api/error'

/** The codes a value refusal answers with, and a write refused past the record-event depth limit. */
type ValueRefusalCode =
  'CONFLICT' | 'VALIDATION_ERROR' | 'DATA_PROTECTION_BLOCKED' | 'RECORD_EVENT_DEPTH_LIMIT'

/** One attributed refusal, in the accumulating shape of `fieldErrorSchema`. */
export interface AnsweredFieldError {
  readonly field?: string
  readonly message: string
  readonly rule?: string
  readonly index?: number
  readonly recordId?: string
}

/** A value refusal, as `SanitizedError` carries it. */
export interface ValueRefusalAnswer {
  readonly error: string
  readonly code: ValueRefusalCode
  readonly message: string
  readonly field?: string
  readonly rule?: string
  readonly errors?: readonly AnsweredFieldError[]
}

const TITLES = { CONFLICT: 'Conflict', VALIDATION_ERROR: 'Validation Error' } as const

/**
 * TOTAL constraint-class → wire-code table.
 *
 * `satisfies Record<ConstraintViolationClass, …>` is the point: adding a
 * constraint class breaks THIS table at compile time, forcing an explicit
 * status decision instead of letting the new class fall through to whatever
 * the last heuristic happened to match.
 *
 * `foreign-key` and `not-null` join `check` on `VALIDATION_ERROR`: all three
 * mean "the database rejected the caller's VALUE against a declared rule about
 * that value", so all three are caller error. `unique` and `still-referenced`
 * (a delete of a row others still link to) answer `CONFLICT`: a clash with
 * existing state rather than malformed input.
 *
 * `not-null` had been left at `INTERNAL_ERROR`. A caller who sends an explicit
 * `null` for a field the config declares required passes the request-level
 * required-field check — which only looks for an ABSENT key — and is rejected by
 * the column instead, so the write answered 500 on both dialects. The batch
 * write path already answered 400 for it, so the two paths agree.
 */
const CONSTRAINT_ERROR_CODES = {
  unique: 'CONFLICT',
  check: 'VALIDATION_ERROR',
  'foreign-key': 'VALIDATION_ERROR',
  'still-referenced': 'CONFLICT',
  'not-null': 'VALIDATION_ERROR',
  // A related record already holding its `maxPerTarget` links: a clash with existing state.
  'link-capacity': 'CONFLICT',
  // A record a waiting approval freezes: a clash with existing state.
  'approval-lock': 'CONFLICT',
} satisfies Record<ConstraintViolationClass, ValueRefusalCode>

/**
 * The answer to a constraint rejection of the caller's value.
 *
 * The offending column is named when the write path could attribute it to one
 * the caller actually submitted. Read structurally rather than by class so any
 * producer that recovers a column surfaces it the same way; absent means "not
 * attributed", and the class-level wording answers alone. Never derived from
 * the driver's own text — `message` is the client-safe constant the class
 * answers with, so nothing here can echo the constraint name, the CHECK
 * expression, or the caller's bound values (standing rule S4). The one
 * exception is a link-capacity refusal of an attributed field, whose limit is
 * read back from Sovrium's own trigger vocabulary (`link-capacity-error.ts`),
 * which carries only what the config wrote, never a stored value.
 */
export function constraintAnswer(
  violation: ConstraintViolationClass,
  error: unknown
): ValueRefusalAnswer {
  const code = CONSTRAINT_ERROR_CODES[violation]
  const { fieldName } = (error ?? {}) as { readonly fieldName?: unknown }
  const field = typeof fieldName === 'string' && fieldName.length > 0 ? fieldName : undefined
  // A link-capacity refusal names the field, then the limit the config wrote:
  // its number, or the related field that holds it (never that field's value).
  const limit = violation === 'link-capacity' ? linkCapacityLimitOf(error) : undefined
  const message =
    field !== undefined && limit !== undefined
      ? linkCapacityAnswerMessage(field, limit)
      : CONSTRAINT_MESSAGES[violation]
  return {
    error: TITLES[code],
    code,
    message,
    ...(field ? { field, errors: [{ field, message }] } : {}),
  }
}

/** The fields of one business-rule violation a client may be told. */
const answeredViolation = (entry: unknown): AnsweredFieldError | undefined => {
  if (entry === null || typeof entry !== 'object') return undefined
  const { rule, field, message, index, recordId } = entry as Readonly<Record<string, unknown>>
  if (typeof rule !== 'string' || typeof message !== 'string') return undefined
  return {
    rule,
    message,
    ...(typeof field === 'string' ? { field } : {}),
    ...(typeof index === 'number' ? { index } : {}),
    ...(recordId === undefined || recordId === null ? {} : { recordId: String(recordId) }),
  }
}

/**
 * The answer to a write a table's business rules refused: `400
 * VALIDATION_ERROR`, the first violation's message, rule and field at the top,
 * and every violation in `errors`. The messages are the app author's own text,
 * and a field is one the writer sent or the rule names, so nothing here echoes
 * a stored value (S4). A blocked delete names no field.
 */
export function businessRuleAnswer(error: unknown): ValueRefusalAnswer {
  const { violations } = (error ?? {}) as { readonly violations?: unknown }
  const errors = (Array.isArray(violations) ? violations : []).flatMap((entry: unknown) => {
    const answered = answeredViolation(entry)
    return answered === undefined ? [] : [answered]
  })
  const [first] = errors
  return {
    error: TITLES.VALIDATION_ERROR,
    code: 'VALIDATION_ERROR',
    message: first?.message ?? 'A business rule refused the write',
    ...(first?.field === undefined ? {} : { field: first.field }),
    ...(first === undefined ? {} : { rule: first.rule, errors }),
  }
}

/** The fields of one format violation a client may be told. */
const answeredFormatViolation = (entry: unknown): AnsweredFieldError | undefined => {
  if (entry === null || typeof entry !== 'object') return undefined
  const { field, message, index } = entry as Readonly<Record<string, unknown>>
  if (typeof field !== 'string' || typeof message !== 'string') return undefined
  return { field, message, ...(typeof index === 'number' ? { index } : {}) }
}

/**
 * The answer to a write one of whose values breaks its column's format
 * (`FieldFormatViolationError`, raised by the write orchestrations on every
 * road): `VALIDATION_ERROR`, the first violation's field and sentence at the
 * top, every violation in `errors` — the shape the records API's own format
 * check answers. The sentences name a column of the app's config, never the
 * value (S4). Answered with the error's own status (422 for a malformed
 * format, 400 for a fraction a whole-number column refuses).
 */
export function formatViolationAnswer(error: unknown): ValueRefusalAnswer {
  const { violations } = (error ?? {}) as { readonly violations?: unknown }
  const errors = (Array.isArray(violations) ? violations : []).flatMap((entry: unknown) => {
    const answered = answeredFormatViolation(entry)
    return answered === undefined ? [] : [answered]
  })
  const [first] = errors
  return {
    error: TITLES.VALIDATION_ERROR,
    code: 'VALIDATION_ERROR',
    message: first?.message ?? 'A value does not match its field format',
    ...(first?.field === undefined ? {} : { field: first.field }),
    ...(first === undefined ? {} : { errors }),
  }
}

/** The fields of one data-protection refusal a client may be told: field, detector, sentence. */
const answeredBlockedValue = (entry: unknown): AnsweredFieldError | undefined => {
  if (entry === null || typeof entry !== 'object') return undefined
  const { field, detector, message, index } = entry as Readonly<Record<string, unknown>>
  if (typeof field !== 'string' || typeof message !== 'string' || typeof detector !== 'string') {
    return undefined
  }
  return { field, message, rule: detector, ...(typeof index === 'number' ? { index } : {}) }
}

/**
 * The answer to a write a `block` data-protection rule refused: `400
 * DATA_PROTECTION_BLOCKED`, the first refused field and its detector at the
 * top, every refused field in `errors`. Built from the field name, the
 * detector and a fixed sentence: the value itself is never in the error (S4).
 */
export function dataProtectionAnswer(error: unknown): ValueRefusalAnswer {
  const { violations } = (error ?? {}) as { readonly violations?: unknown }
  const errors = (Array.isArray(violations) ? violations : []).flatMap((entry: unknown) => {
    const answered = answeredBlockedValue(entry)
    return answered === undefined ? [] : [answered]
  })
  const [first] = errors
  return {
    error: TITLES.VALIDATION_ERROR,
    code: 'DATA_PROTECTION_BLOCKED',
    message: first?.message ?? 'A value this table does not accept was refused',
    ...(first?.field === undefined ? {} : { field: first.field }),
    ...(first === undefined ? {} : { rule: first.rule, errors }),
  }
}

/**
 * The answer to a write an automation sent to the app's own address past the
 * record-event depth limit, refused before anything was written: 409, its
 * message the limit's sentence, which names the event, the table and the limit.
 */
const recordEventDepthAnswer = (error: unknown): ValueRefusalAnswer => {
  const { message } = (error ?? {}) as { readonly message?: unknown }
  return {
    error: TITLES.CONFLICT,
    code: 'RECORD_EVENT_DEPTH_LIMIT',
    message: typeof message === 'string' ? message : 'Stopped a record-event loop.',
  }
}

/**
 * The refusals of a write a write orchestration raises, by tag, whatever road
 * the write came through: a table's business rule (the author's message,
 * every rule listed, 400), a value breaking its column's format (the records
 * API's own 422 answer, or 400 for a fraction, carried as `status`), and a write past the
 * record-event depth limit (409).
 */
export const VALUE_REFUSAL_ANSWERS: Readonly<
  Record<string, (error: unknown) => ValueRefusalAnswer & { readonly status?: 400 | 422 }>
> = {
  BusinessRuleViolationError: businessRuleAnswer,
  DataProtectionBlockedError: dataProtectionAnswer,
  FieldFormatViolationError: (error) => ({
    ...formatViolationAnswer(error),
    status: (error as { readonly status?: unknown } | undefined)?.status === 400 ? 400 : 422,
  }),
  RecordEventDepthLimitError: recordEventDepthAnswer,
  // A write whose date dependencies would move too many records: its sentence, 422.
  DateDependencyLimitError: (error) => ({
    error: TITLES.VALIDATION_ERROR,
    code: 'VALIDATION_ERROR',
    message: (error as { readonly message?: string } | undefined)?.message ?? 'Too many moves',
    status: 422,
  }),
  // A sentence a database function raised: answered as written, 400.
  DatabaseFunctionRaisedError: (error) =>
    triggerRefusalAnswer((error as { readonly message?: string } | undefined)?.message ?? ''),
}

/** A write a trigger the app declared refused: its raised sentence, as the operator wrote it. */
export const triggerRefusalAnswer = (message: string) =>
  ({ error: 'Validation Error', code: 'VALIDATION_ERROR', message }) as const

/**
 * A statement stopped before it finished (by the statement timeout, at the
 * request's deadline, or because its request was abandoned) answers what the
 * deadline answers: `504`, nothing of the database's own words, and no
 * `Retry-After`, since asking again would take as long. It is logged as one
 * warning naming the route (`statement-stopped`), never reported as a fault.
 */
const statementStoppedAnswerOf = (
  error: unknown
):
  | {
      readonly answer: {
        readonly error: string
        readonly code: 'GATEWAY_TIMEOUT'
        readonly message: string
      }
      readonly callerSide: 'statement-stopped'
    }
  | undefined =>
  isStatementStopped(error)
    ? {
        answer: { error: 'Gateway Timeout', code: 'GATEWAY_TIMEOUT', message: 'Gateway Timeout' },
        callerSide: 'statement-stopped',
      }
    : undefined

/**
 * A request the database refused, or the engine could not walk, for its size
 * answers `400 VALIDATION_ERROR`, naming no part of the statement and none of
 * the database's words. Logged as one warning (`statement-too-large`), since
 * the caller is the one to change it.
 */
const statementTooLargeAnswerOf = (error: unknown) =>
  isStatementTooLarge(error)
    ? {
        answer: {
          error: TITLES.VALIDATION_ERROR,
          code: 'VALIDATION_ERROR' as const,
          message:
            'The request is too large to answer: send fewer filter conditions, sort fields or field names.',
        },
        callerSide: 'statement-too-large' as const,
      }
    : undefined

/** The one 404 answer: a denial, a missing row and a missing table read alike (S1). */
export const NOT_FOUND_ANSWER = {
  error: NOT_FOUND_ERROR,
  code: 'NOT_FOUND',
  message: NOT_FOUND_MESSAGE,
} as const

/** A write whose author's account is gone: `401`. */
const accountGoneAnswerOf = (error: unknown) =>
  accountGoneIn(error)
    ? {
        answer: {
          error: 'Unauthorized',
          code: 'UNAUTHORIZED' as const,
          message: ACCOUNT_GONE_MESSAGE,
        },
        callerSide: 'account-gone' as const,
      }
    : undefined

/** A write in a customer organisation being erased: `404`, as her next request there. */
const organizationErasingAnswerOf = (error: unknown) =>
  organizationErasingIn(error)
    ? { answer: NOT_FOUND_ANSWER, callerSide: 'organization-erasing' as const }
    : undefined

/**
 * The answer to a write whose author's account, or whose organisation, is gone,
 * wherever in the failure the write says so: the same on every road. Read before
 * anything else, since each road wraps the failure in one of its own.
 */
export const writeOwnerGoneAnswerOf = (error: unknown) =>
  accountGoneAnswerOf(error) ?? organizationErasingAnswerOf(error)

/**
 * The answer for a statement stopped before it finished, or refused for its
 * size, else what `otherwise` answers for `error`.
 */
export const statementStoppedOr = <A>(
  error: unknown,
  otherwise: (error: unknown) => A
):
  | A
  | NonNullable<ReturnType<typeof statementStoppedAnswerOf>>
  | NonNullable<ReturnType<typeof statementTooLargeAnswerOf>> =>
  statementStoppedAnswerOf(error) ?? statementTooLargeAnswerOf(error) ?? otherwise(error)
