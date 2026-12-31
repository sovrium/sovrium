/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure availability-window evaluation for top-level forms.
 *
 * A form declares an optional `availability` block:
 *   - `opensAt`  — ISO 8601 timestamp before which submissions are rejected
 *   - `closesAt` — ISO 8601 timestamp after which submissions are rejected
 *   - `maxSubmissions` — hard cap on accepted (non-spam) submissions
 *
 * The window check (opensAt / closesAt) is a pure function of the current
 * time and is evaluated before any database access. The cap
 * (`maxSubmissions`) is enforced atomically at the ledger-write step in the
 * infrastructure layer (`reserveTopLevelSlot`), not here, because it needs a
 * race-free count + insert against the database.
 */

/** Minimal shape of `form.availability` consumed by the evaluator. */
export interface FormAvailabilityShape {
  readonly opensAt?: string
  readonly closesAt?: string
  readonly maxSubmissions?: number
}

/**
 * Window evaluation result. `'open'` means submissions are accepted (modulo
 * the cap, which is evaluated separately). `'not-yet-open'` / `'closed'`
 * map to the two 403 rejection bodies the spec asserts on.
 */
export type AvailabilityWindowState =
  | { readonly kind: 'open' }
  | { readonly kind: 'not-yet-open'; readonly opensAt: string }
  | { readonly kind: 'closed'; readonly closedAt: string }

/**
 * Evaluate the opensAt / closesAt window against `now`. Returns `'open'`
 * when no window is configured or `now` falls inside it. A future `opensAt`
 * yields `'not-yet-open'`; a past `closesAt` yields `'closed'`.
 *
 * `opensAt` is checked before `closesAt` so a form that is both not-yet-open
 * AND past a (misconfigured) closesAt reports `not-yet-open` first — the
 * schema validator already rejects opensAt >= closesAt, so this ordering
 * only matters for defensive completeness.
 */
export const evaluateAvailabilityWindow = (
  availability: FormAvailabilityShape | undefined,
  now: number
): AvailabilityWindowState => {
  if (availability === undefined) return { kind: 'open' }
  const { opensAt, closesAt } = availability
  if (opensAt !== undefined) {
    const open = Date.parse(opensAt)
    if (!Number.isNaN(open) && now < open) {
      return { kind: 'not-yet-open', opensAt }
    }
  }
  if (closesAt !== undefined) {
    const close = Date.parse(closesAt)
    if (!Number.isNaN(close) && now >= close) {
      return { kind: 'closed', closedAt: closesAt }
    }
  }
  return { kind: 'open' }
}

/**
 * Whether a form is kept offline as a draft (`availability.draft: true`): to
 * anyone but an admin it answers as a form that does not exist.
 */
export const isDraftForm = (form: {
  readonly availability?: { readonly draft?: boolean | undefined } | undefined
}): boolean => form.availability?.draft === true

/** A `timeLimit` (`'20m'`, `'2h'`) in milliseconds, or `undefined` when none is set. */
export const timeLimitMillis = (timeLimit: string | undefined): number | undefined => {
  const match = /^(\d+)\s*(m|h)$/.exec(timeLimit?.trim() ?? '')
  if (match === null) return undefined
  return Number(match[1]) * (match[2] === 'h' ? 3_600_000 : 60_000)
}

/**
 * The names of the forms whose clocks the server may keep: every declared form
 * with a `timeLimit`. A kept clock of any other name (a form removed, renamed
 * or no longer timed) has nothing left to time.
 */
export const timedFormNames = (
  forms: readonly {
    readonly name: string
    readonly availability?: { readonly timeLimit?: string | undefined } | undefined
  }[]
): readonly string[] =>
  forms
    .filter((form) => timeLimitMillis(form.availability?.timeLimit) !== undefined)
    .map((form) => form.name)

/** How long after the limit a request is still read: the network's time, not the respondent's. */
export const TIME_LIMIT_GRACE_MS = 30_000

/**
 * The server's verdict on a request to a timed form: `refused` when it carries
 * no valid start or arrives past the limit and its grace; else `open`, with
 * `reached` true once the limit itself has passed (a submission sent by the
 * timer may then leave required questions empty).
 */
export type TimedRequestVerdict =
  { readonly kind: 'refused' } | { readonly kind: 'open'; readonly reached: boolean }

/** Judge a request whose signed start reads `startedAt` (ms), at `now` (ms). */
export const judgeTimedRequest = (
  startedAt: number | undefined,
  limitMs: number,
  now: number
): TimedRequestVerdict => {
  if (startedAt === undefined) return { kind: 'refused' }
  const deadline = startedAt + limitMs
  if (now > deadline + TIME_LIMIT_GRACE_MS) return { kind: 'refused' }
  return { kind: 'open', reached: now >= deadline }
}

/** The words of a time limit: `{ amount, unit }`, in whole hours when it is a whole number of them. */
export const timeLimitAmount = (
  limitMs: number
): { readonly amount: number; readonly unit: 'minute' | 'hour' } =>
  limitMs % 3_600_000 === 0
    ? { amount: limitMs / 3_600_000, unit: 'hour' }
    : { amount: Math.round(limitMs / 60_000), unit: 'minute' }
