/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server's clock of a timed form (`availability.timeLimit`).
 *
 * The form page carries a signed start (`data-form-started`, the seal of
 * `form-start-seal.ts`), which the page's script sends back in the
 * `X-Sovrium-Form-Started` request header with every step request and with
 * the submission. Every doorway that takes an answer (a step's advance or
 * keep, a step fragment, a submission) judges it here before reading the
 * body: no valid start, or a request past the limit and its 30 seconds of
 * grace, is answered `403 { error: "time is up" }` and stores nothing.
 *
 * A signed-in respondent's start is the instant the server keeps for her
 * (`system.form_clocks`), written the first time she opens the form: her seal
 * is bound to her account, and the instant judged is the one kept, so a
 * reload, another device or an older seal gives her no time back. A visitor
 * who is not signed in has the start her page carried: reloading the page
 * starts her clock again, which the manual says.
 *
 * A submission marked `X-Sovrium-Form-Time-Up: 1` (the timer sending what the
 * form holds) leaves required questions unanswered only once the server's own
 * reading of the start says the limit is reached; before then the mark is
 * ignored and the submission is checked like any other.
 */

import { Effect } from 'effect'
import { FormClockRepository } from '@/application/ports/repositories/forms/form-clock-repository'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  isDraftForm,
  judgeTimedRequest,
  timeLimitMillis,
  type TimedRequestVerdict,
} from '@/domain/models/app/forms/form-availability-flow'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { readFormStart, sealFormStart } from '@/infrastructure/forms/form-start-seal'
import { logError } from '@/infrastructure/logging/logger'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** The request header the signed start travels back in. */
export const FORM_STARTED_HEADER = 'X-Sovrium-Form-Started'

/** The request header a submission sent by the timer carries. */
export const FORM_TIME_UP_HEADER = 'X-Sovrium-Form-Time-Up'

/** "Now" as the server answers it (`SOVRIUM_DEV_CLOCK` pins it on a development server only). */
const nowMs = (): number => serverNow(process.env).getTime()

/** The signed-in caller of a form request, by id. */
type Caller = { readonly userId: string } | undefined

/** The time a form gives one respondent, in ms, or `undefined` for an untimed form. */
export const formTimeLimitMs = (form: Readonly<Form>): number | undefined =>
  timeLimitMillis(form.availability?.timeLimit)

/** What a timed form's page carries: the signed start, and the time left at this serve (ms). */
export interface FormClockView {
  readonly started: string
  readonly remainingMs: number
}

/**
 * Whether the server keeps this caller's clock: a signed-in respondent of a
 * published form. A draft's preview keeps nothing, so its admin's start is
 * this serve's, as a visitor's is.
 */
const keepsClock = (form: Readonly<Form>, caller: Caller): caller is { readonly userId: string } =>
  caller !== undefined && !isDraftForm(form)

/**
 * The clock a timed form's page is served with, or `undefined` for an untimed
 * form. A signed-in respondent's start is kept on her first opening and read
 * back on every later one; a visitor's, and an admin's preview, is this serve.
 */
export const formClockForPage = (form: Readonly<Form>, caller: Caller) =>
  Effect.gen(function* () {
    const limit = formTimeLimitMs(form)
    if (limit === undefined) return undefined
    const now = nowMs()
    const startedAt = !keepsClock(form, caller)
      ? now
      : (yield* (yield* FormClockRepository).startOrRead(
          caller.userId,
          form.name,
          new Date(now)
        )).getTime()
    return {
      started: sealFormStart(form.name, startedAt, caller?.userId ?? ''),
      remainingMs: Math.max(0, startedAt + limit - now),
    } satisfies FormClockView
  })

/**
 * The server's verdict on a request to `form`: `undefined` for an untimed
 * form, else whether its start is valid and in time, and whether the limit
 * itself has passed.
 */
export const judgeFormClock = (c: Context, form: Readonly<Form>, caller: Caller) =>
  Effect.gen(function* () {
    const limit = formTimeLimitMs(form)
    if (limit === undefined) return undefined
    const now = nowMs()
    const sealed = readFormStart(c.req.header(FORM_STARTED_HEADER), {
      formName: form.name,
      account: caller?.userId ?? '',
      now,
    })
    if (!keepsClock(form, caller) || sealed === undefined) {
      return judgeTimedRequest(sealed, limit, now)
    }
    // A signed-in respondent's clock is the one kept for her, never an older seal's.
    const kept = yield* (yield* FormClockRepository).readClock(caller.userId, form.name)
    return judgeTimedRequest(kept?.getTime(), limit, now)
  })

/** Whether a verdict refuses the request. */
export const isTimeUp = (verdict: TimedRequestVerdict | undefined): boolean =>
  verdict?.kind === 'refused'

/**
 * Whether a submission is the timer's, sent once the limit is reached: then
 * its empty required questions are accepted empty. Only the server's verdict
 * decides; the header alone never does.
 */
export const isSentByTimer = (c: Context, verdict: TimedRequestVerdict | undefined): boolean =>
  verdict?.kind === 'open' && verdict.reached && c.req.header(FORM_TIME_UP_HEADER) === '1'

/** The form as the timer's submission is checked: every question optional, nothing else changed. */
export const withoutRequiredQuestions = (form: Readonly<Form>): Readonly<Form> => ({
  ...form,
  fields: form.fields.map((field) => {
    if (!('required' in field) && !('requiredWhen' in field)) return field
    const {
      required: _required,
      requiredWhen: _requiredWhen,
      ...rest
    } = field as Record<string, unknown>
    return rest as typeof field
  }),
})

/** Forget a signed-in respondent's clock once she has sent the form. */
export const forgetFormClock = (form: Readonly<Form>, caller: Caller) =>
  formTimeLimitMs(form) === undefined || caller === undefined
    ? Effect.void
    : Effect.gen(function* () {
        yield* (yield* FormClockRepository).forget(caller.userId, form.name)
      }).pipe(
        // The answer is stored: a clock left behind only shows in her export
        // until her account goes, so the submission still succeeds.
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[forms] a timed form clock could not be forgotten', cause))
        ),
        Effect.ignore
      )

/** The refusal of a request past a timed form's limit, or without a valid start. */
export const timeIsUp = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'time is up',
      message: 'Time is up. Your answers could not be sent.',
      code: ApiErrorCode.FORBIDDEN,
    }),
    403
  )
