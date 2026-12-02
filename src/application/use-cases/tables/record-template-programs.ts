/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Record templates at run time: the token values of a create made from one,
 * and the runs of the repeating templates due at a minute.
 *
 * A repeating template creates its record as the app: written with the system
 * session, no person behind it (no `createdBy`, `$currentUser` writes
 * nothing). Each run claims its slot in the repeat ledger in the SAME
 * transaction as the record and its children, so a minute ticked twice — two
 * ticks racing, two servers, the token-gated route beside the timer, a restart
 * — creates its record once, and a run that fails leaves no claim behind.
 */

import { Clock, Effect } from 'effect'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { TemplateRunRepository } from '@/application/ports/repositories/tables/template-run-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import {
  minuteOf,
  repeatingTemplatesOf,
  resolveTemplateValues,
  scheduledMinuteAt,
  type RepeatingTemplate,
  type TemplateMoment,
} from '@/domain/models/app/tables/templates/record-template-service'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { writeRecordWithChildrenSteps, type ChildRecordGroup } from './record-with-children-write'
import type { App } from '@/domain/models/app'
import type { RecordTemplate } from '@/domain/models/app/tables/templates/record-template'

/**
 * The moment a create made from a template happens at: the instant, the app's
 * time zone (`SOVRIUM_TIMEZONE`, UTC when unset) and who makes it.
 */
export const templateMomentOf = Effect.fn('tables.template-moment')(function* (
  userId: string | undefined
) {
  const env = yield* ProcessEnv
  const now = new Date(yield* Clock.currentTimeMillis)
  return { userId, now, timeZone: instanceZoneId(env) } satisfies TemplateMoment
})

/** A template's child groups, their values' tokens replaced. */
export const templateChildGroups = (
  template: RecordTemplate,
  moment: TemplateMoment
): readonly ChildRecordGroup[] =>
  (template.children ?? []).map((group) => ({
    table: group.table,
    field: group.field,
    payloads: group.records.map((values) => resolveTemplateValues(values, moment)),
  }))

/**
 * One run of a repeating template at `minute`, due for the local minute
 * `scheduled`: its slot (keyed by that local minute) claimed, then its record
 * and children written, then the record named in the ledger, all in one
 * transaction. The id of the record, or `undefined` when the slot was already
 * run.
 */
const runRepeatingTemplate = (
  app: App,
  entry: RepeatingTemplate & { readonly scheduled: Readonly<Date> },
  minute: Readonly<Date>,
  timeZone: string
) =>
  Effect.gen(function* () {
    const ledger = yield* TemplateRunRepository
    const slot = {
      tableName: entry.tableName,
      templateName: entry.template.name,
      scheduledAt: entry.scheduled,
    }
    if (!(yield* ledger.claim(slot))) return undefined
    const moment: TemplateMoment = { userId: undefined, now: minute, timeZone }
    const { record } = yield* writeRecordWithChildrenSteps(
      { app, session: buildSystemSession() },
      {
        tableName: entry.tableName,
        record: resolveTemplateValues(entry.template.values, moment),
        children: templateChildGroups(entry.template, moment),
      }
    )
    const recordId = String(record.id)
    yield* ledger.attach({ ...slot, recordId })
    return recordId
  })

/**
 * Run every repeating template whose cron names the minute of `at`, each in a
 * transaction of its own. Answers the record each created, keyed
 * `<table>.<template>`; a slot already run is absent. A run that fails is
 * logged with its cause and left out: it never stops the others, and the next
 * tick of that minute (the route, a second server) may run it again.
 */
export const runDueTemplates = Effect.fn('tables.run-due-templates')(function* (
  app: App,
  at: Readonly<Date>
) {
  const timeZone = instanceZoneId(yield* ProcessEnv)
  const minute = minuteOf(at)
  const due = repeatingTemplatesOf(app).flatMap((entry) => {
    const scheduled = scheduledMinuteAt(entry.template, minute, timeZone)
    return scheduled === undefined ? [] : [{ ...entry, scheduled }]
  })
  const unit = yield* RecordWriteUnit
  const runs = yield* Effect.forEach(due, (entry) =>
    unit.inOneTransaction(runRepeatingTemplate(app, entry, minute, timeZone)).pipe(
      Effect.map((recordId) => ({ key: `${entry.tableName}.${entry.template.name}`, recordId })),
      Effect.tapCause((cause) =>
        Effect.logError(
          `[record-templates] the run of ${entry.tableName}.${entry.template.name} failed`,
          cause
        )
      ),
      // effect-swallow: one template's failed run never stops the others; it is logged above.
      Effect.catchCause(() => Effect.void)
    )
  )
  return Object.fromEntries(
    runs.flatMap((run) =>
      run === undefined || run.recordId === undefined ? [] : [[run.key, run.recordId] as const]
    )
  )
})
