/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cron, DateTime, Result, Schema } from 'effect'
import { isWordedSchedule, translateSchedulePhrase } from './schedule-phrase-service'
import { TriggerHistorySchema } from './trigger-history'
import { TriggerNameSchema } from './trigger-name'

/**
 * Cron Trigger
 *
 * Scheduled execution using cron expressions.
 *
 * Validation is delegated to Effect's `Cron.parse`
 * (https://effect.website/docs/scheduling/cron/) instead of a hand-rolled
 * regex, so:
 *   - Field ranges are enforced (minute 0-59, hour 0-23, day 1-31, month
 *     1-12, weekday 0-7 — POSIX allows both 0 and 7 for Sunday, so `7` is
 *     accepted and normalized to `0`; `8` is the first rejected weekday).
 *   - `*\/0` style zero-step expressions are rejected.
 *   - Cron aliases (`@daily`, `@hourly`, `@weekly`) are NOT supported —
 *     Effect's parser is strictly numeric/range/list-based.
 *   - Both standard 5-field and 6-field (with seconds) expressions are
 *     accepted.
 *
 * Timezone is validated as an IANA identifier via
 * `DateTime.zoneMakeNamedUnsafe`. Invalid zones cause schema validation to
 * fail at server boot. The key is optional and carries no decoding default:
 * an omitted zone is resolved at each boundary to the operator timezone
 * (`SOVRIUM_TIMEZONE`, UTC when unset), which the domain never reads.
 */
export const CronTriggerSchema = Schema.Struct({
  type: Schema.Literal('cron').pipe(
    Schema.annotate({
      description: "Constant value 'cron' for type discrimination in discriminated unions",
    })
  ),

  /** Name of this trigger within its automation (defaults to its type) */
  name: Schema.optional(TriggerNameSchema),

  /** How much of a run this trigger starts is kept once it ends (defaults to `full`) */
  history: Schema.optional(TriggerHistorySchema),
  expression: Schema.String.pipe(
    Schema.annotate({
      description:
        'Cron expression (e.g., "0 9 * * 1-5"), standard 5-field or 6-field with seconds, or a schedule in plain English: "every 15 minutes", "every weekday at 9:30am", "every monday, wednesday and friday at 8:00", "on the 1st of every month at 07:00". A count steps from the top of its unit, as cron does. ' +
        'No @daily/@hourly/@weekly aliases: use the equivalent numeric expression instead.',
    })
  ),
  timezone: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'IANA timezone (e.g., "America/New_York"). Default: the operator timezone (SOVRIUM_TIMEZONE, UTC when unset)',
      })
    )
  ),
}).pipe(
  Schema.check(
    Schema.makeFilter(({ expression, timezone }) => {
      // `DateTime.zoneMakeNamedUnsafe` throws for invalid IANA identifiers —
      // wrap in `Either.try` so the filter stays expression-only (functional/no-let).
      //
      // The `Cron.parse + zoneMakeNamedUnsafe` triplet also appears in
      // `cron-scheduler-live.ts:scheduleImpl` (returns `CronSchedulerError`) and
      // `presentation/api/routes/automations/index.ts:computeCronNextRunOverlay`
      // (returns `undefined` on failure). They are kept inline rather than
      // extracted because the error contracts differ: this site needs a string
      // message (Schema.filter contract), the scheduler needs a tagged error
      // chain that preserves the original throw, and the overlay swallows
      // failures silently. A shared helper would force adapter wrappers at each
      // site that cost more lines than the duplicated 5 lines save.
      //
      // An omitted zone is only resolved at runtime (operator timezone), so the
      // expression is then validated zone-free: field ranges do not depend on it.
      const zone =
        timezone === undefined
          ? undefined
          : Result.try({
              try: () => DateTime.zoneMakeNamedUnsafe(timezone),
              catch: () => undefined,
            })
      if (zone !== undefined && Result.isFailure(zone)) return `Invalid IANA timezone: ${timezone}`
      const parsed = Cron.parse(expression, zone?.success)
      if (Result.isSuccess(parsed)) return undefined
      // Not cron syntax: a schedule in words, translated at load (`schedule-phrase-service.ts`).
      const phrase = translateSchedulePhrase(expression)
      if (phrase.ok) return undefined
      if (isWordedSchedule(expression)) return phrase.reason
      const cause = parsed.failure as { readonly message?: string }
      const detail = cause.message ?? String(parsed.failure)
      return `Invalid cron expression "${expression}": ${detail}`
    })
  ),
  Schema.annotate({
    identifier: 'CronTrigger',
    title: 'Cron Trigger',
    description: 'Trigger automation on a schedule using cron expressions',
  })
)

/** @public */
export type CronTrigger = Schema.Schema.Type<typeof CronTriggerSchema>
