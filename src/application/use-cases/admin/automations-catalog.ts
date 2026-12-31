/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The automations CATALOG and its two operational mutations.
 *
 * Backs three endpoints:
 *
 *   - `GET  /api/admin/automations`              → {@link buildAutomationsCatalog}
 *   - `POST /api/admin/automations/:name/pause`  → {@link pauseAutomation}
 *   - `POST /api/admin/automations/:name/resume` → {@link resumeAutomation}
 *
 * The catalog enumerates CONFIG, not runtime history — it is bounded by the app
 * file and therefore uncursored, unlike the cursor-paginated
 * `GET /api/admin/automations/runs` it sits beside.
 *
 * Every displayed state comes from {@link resolveAutomationOperationalState} —
 * the SAME predicate the eleven runtime gates reduce to. The console cannot
 * report "Paused" for an automation the engine would still run, because there
 * is only one decision function.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { triggerEntryLabel } from '@/application/use-cases/admin/automations-run-labels'
import { deliverAutomationNotice } from '@/application/use-cases/automations/automation-notice'
import { formatDayRelativeTime } from '@/domain/kernel/format/day-relative-time'
import { usableLocale } from '@/domain/kernel/format/usable-locale'
import { entityLabelFor } from '@/domain/models/app/auth/readable-name-service'
import { resolveAutomationOperationalState } from '@/domain/models/app/automations/automation-operational-state'
import { automationPlaceholders } from '@/domain/models/app/automations/todo-placeholder-service'
import { describeTriggerChoice } from '@/domain/models/app/automations/trigger-description-service'
import { firstTrigger } from '@/domain/models/app/automations/trigger-entries-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import { logError } from '@/infrastructure/logging/logger'
import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import type {
  AutomationPauseDatabaseError,
  AutomationPauseRow,
} from '@/application/ports/repositories/automations/automation-pause-repository'
import type { EmailSender } from '@/application/ports/services/email-sender'
import type { ConsoleLanguage } from '@/application/use-cases/admin/operator-language'
import type {
  AutomationCatalogItem,
  AutomationPauseResponse,
  AutomationsCatalogResponse,
} from '@/domain/models/api/admin/automations'
import type { App } from '@/domain/models/app'
import type { TriggerChoiceEntry } from '@/domain/models/app/automations/trigger-description-service'
import type { UnkeptRunsSummary } from '@/domain/models/app/automations/unkept-run-service'
import type { Context } from 'effect'

/**
 * Normalize a dialect-native timestamp to ISO 8601.
 *
 * PG hands back a `Date`; the SQLite mirror decodes `timestamp_ms` to a `Date`
 * too, but a raw driver read can still surface a string. Both are normalized
 * here rather than at the column, so the API contract's `z.string().datetime()`
 * holds on either engine.
 */
type TriggerType = TriggerChoiceEntry['type']

const toIso = (value: Readonly<Date> | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString()

/** Index the enriched pause rows by automation name. */
const indexPauses = (
  rows: readonly AutomationPauseRow[]
): ReadonlyMap<string, AutomationPauseRow> => new Map(rows.map((row) => [row.automationName, row]))

/** Who a pause is attributed to when no operator chose it, or the operator is gone. */
const PAUSE_ACTOR_WORDS: Readonly<
  Record<ConsoleLanguage, Readonly<Record<'system' | 'unknown', string>>>
> = {
  en: { system: 'System', unknown: 'Unknown' },
  fr: { system: 'Système', unknown: 'Inconnu' },
}

/** The region a console language writes in when the operator's app declares none for it. */
const CONSOLE_LOCALE: Readonly<Record<ConsoleLanguage, string>> = { en: 'en-US', fr: 'fr-FR' }

/**
 * The locale the console writes `language` in: the region the operator's app
 * declares for that language, else the console's own — the region the rest of
 * the console page formats in.
 */
const consoleLocaleOf = (app: App, language: ConsoleLanguage): string =>
  app.languages?.supported.find((entry) => entry.code === language)?.locale ??
  CONSOLE_LOCALE[language]

/**
 * How a catalog row is read: the operator's console language, and the
 * operator timezone (`SOVRIUM_TIMEZONE`) its pause moment is shown in.
 */
interface CatalogReading {
  readonly language: ConsoleLanguage
  readonly operatorTimezone: string
  /** Each automation's runs counted rather than kept in the last 24 hours. */
  readonly unkept?: ReadonlyMap<string, UnkeptRunsSummary>
}

/** The reading of a catalog in `language`, the operator timezone read from the environment port. */
const catalogReading = (language: ConsoleLanguage): Effect.Effect<CatalogReading> =>
  Effect.map(ProcessEnv, (env) => ({
    language,
    operatorTimezone: parseSovriumTimezone(env).zoneId,
  }))

/**
 * A pause as one reading — who, then when: `Camille Martin · 9 Oct, 10:12`, or
 * `System · Today 16:40` for a pause the platform set itself (a pause with a
 * `reason`). The moment reads as the run history's Started column reads an
 * instant (`day-relative-time`), on the operator's wall clock, in the app's
 * region, with "today" read on the server's timeline.
 */
const pausedLabelOf = (app: App, pause: AutomationPauseRow, reading: CatalogReading): string => {
  const { language } = reading
  const words = PAUSE_ACTOR_WORDS[language]
  const actor = pause.reason === null ? (pause.pausedBy ?? words.unknown) : words.system
  const stamp = formatDayRelativeTime(
    toIso(pause.pausedAt),
    usableLocale(consoleLocaleOf(app, language)),
    reading.operatorTimezone,
    onDevTimeline()
  )
  return `${actor} · ${stamp}`
}

/**
 * Build one catalog row.
 *
 * `pausedBy` / `pausedAt` are emitted ONLY when the state is `paused`. A
 * config-disabled automation that ALSO carries a pause row reports `disabled`
 * with no pause metadata — the pause is still recorded (so re-enabling in
 * config returns it to `paused` rather than silently resuming), but surfacing
 * "Paused by X" beside a Disabled state would tell the operator to press
 * Resume, which cannot help them.
 */
const buildItem = (
  app: App,
  automation: App['automations'] extends readonly (infer T)[] | undefined ? T : never,
  pauses: ReadonlyMap<string, AutomationPauseRow>,
  reading: CatalogReading
): Readonly<AutomationCatalogItem> => {
  const unkeptRuns24h = reading.unkept?.get(automation.name)
  const { language } = reading
  const state = resolveAutomationOperationalState(automation, new Set(pauses.keys()))
  const pause = state === 'paused' ? pauses.get(automation.name) : undefined
  return {
    name: automation.name,
    // The declared label, else the name made readable: never the bare identifier.
    label: entityLabelFor(automation),
    // The first trigger's type, kept for existing readers; `triggers` lists every entry.
    trigger: firstTrigger(automation).type,
    triggers: automation.triggers.map((entry) => ({
      type: entry.type,
      name: triggerEntryName(entry),
      // The reading a run it started carries as `triggerLabel`.
      label: triggerEntryLabel(app, entry, language),
    })),
    state,
    // One reading of the pause for the console's Paused column; null when running.
    pausedLabel: pause === undefined ? null : pausedLabelOf(app, pause, reading),
    ...(pause === undefined
      ? {}
      : {
          pausedBy: pause.pausedBy,
          pausedAt: toIso(pause.pausedAt),
          reason: pause.reason,
        }),
    // What is left to set up: absent, never 0, on an automation holding no placeholder.
    ...automationPlaceholders(automation, app.actions),
    // The runs counted rather than kept in the last 24 hours: absent when there was none.
    ...(unkeptRuns24h === undefined ? {} : { unkeptRuns24h }),
  }
}

/**
 * Every distinct trigger name across the catalog, in config order of first
 * appearance, with what it reads as: the option list of the run history's
 * trigger filter.
 */
const distinctTriggerNames = (
  items: ReadonlyArray<AutomationCatalogItem>,
  language: ConsoleLanguage
): AutomationsCatalogResponse['triggerNames'] => {
  const entries = items.flatMap((item) => item.triggers)
  return [...new Set(entries.map((entry) => entry.name))].map((name) => ({
    name,
    label: describeTriggerChoice(
      name,
      entries
        .filter((entry) => entry.name === name)
        .map((entry) => ({ type: entry.type as TriggerType, label: entry.label })),
      language
    ),
  }))
}

/**
 * Every automation declared in config, in CONFIG ORDER.
 *
 * Order is not incidental: it is the operator's mental model of the app file
 * they are reading alongside the console. Re-sorting would make the two
 * disagree.
 */
export const buildAutomationsCatalog = (
  app: App,
  language: ConsoleLanguage,
  /** Each automation's runs counted rather than kept in the last 24 hours (`automations-unkept-runs.ts`). */
  unkept: ReadonlyMap<string, UnkeptRunsSummary> = new Map()
): Effect.Effect<
  AutomationsCatalogResponse,
  AutomationPauseDatabaseError,
  AutomationPauseRepository
> =>
  Effect.gen(function* () {
    const repository = yield* AutomationPauseRepository
    const pauses = indexPauses(yield* repository.listPauses)
    const reading = { ...(yield* catalogReading(language)), unkept }
    const items = (app.automations ?? []).map((automation) =>
      buildItem(app, automation, pauses, reading)
    )
    return { items, triggerNames: distinctTriggerNames(items, language) }
  }).pipe(Effect.withSpan('admin.build-automations-catalog'))

/**
 * The outcome of a pause/resume mutation, mapped to HTTP by the route.
 *
 *   - `NotFound` → 404. The config declares no automation of that name. Also
 *     the shape a non-admin caller sees, via the upstream tier gate (S1).
 *   - `Conflict` → 409. The automation is `disabled` in config. The caller is
 *     an authenticated admin who can SEE the row, so a 404 would be a lie —
 *     but neither mutation can change a config-disabled automation's
 *     behaviour, so the request cannot be honoured.
 *   - `Ok` → 200, including when the automation was ALREADY in the requested
 *     state. Both mutations are idempotent.
 */
export type AutomationPauseOutcome =
  | { readonly _tag: 'NotFound' }
  | { readonly _tag: 'Conflict' }
  | { readonly _tag: 'Ok'; readonly body: AutomationPauseResponse }

/** What one mutation did: `true` when the state actually changed. */
type PauseMutation = (
  repository: Context.Service.Shape<typeof AutomationPauseRepository>
) => Effect.Effect<boolean, AutomationPauseDatabaseError>

/**
 * Resolve `:name` against config and reject the two refusal cases, then run
 * `mutate` and read the resulting state back.
 *
 * The read-back is what makes the response honest: it reports the state the
 * NEXT trigger will see, rather than the state the handler intended to write.
 * `changed` says whether the mutation moved the state, so a repeated pause or
 * a resume of an active automation is not announced to anyone.
 */
const runMutation = (
  app: App,
  name: string,
  mutate: PauseMutation
): Effect.Effect<
  { readonly outcome: AutomationPauseOutcome; readonly changed: boolean },
  AutomationPauseDatabaseError,
  AutomationPauseRepository
> =>
  Effect.gen(function* () {
    const automation = (app.automations ?? []).find((candidate) => candidate.name === name)
    if (automation === undefined) {
      // Anti-enumeration 404 (S1). The pause table is keyed on a bare name with
      // NO foreign key, so an unvalidated handler would happily insert a pause
      // for an automation that does not exist — a row that gates nothing and
      // appears in no catalog. This guard is the only thing preventing that.
      return { outcome: { _tag: 'NotFound' }, changed: false } as const
    }
    if (automation.enabled === false) {
      return { outcome: { _tag: 'Conflict' }, changed: false } as const
    }

    const repository = yield* AutomationPauseRepository
    const changed = yield* mutate(repository)

    const pauses = indexPauses(yield* repository.listPauses)
    // The response projects no trigger reading, so its language is moot.
    const body = buildItem(app, automation, pauses, yield* catalogReading('en'))
    return { outcome: { _tag: 'Ok', body }, changed } as const
  })

/**
 * Tell the other automation-alert recipients that `actorUserId` paused or
 * resumed `name` (D-i), naming them. The actor is left off the list — they
 * know what they just did. Best-effort: the mutation is already recorded, and
 * a notice that cannot be sent is logged, never turned into a failed request.
 */
const announcePauseChange = (
  app: App,
  name: string,
  mutation: 'paused' | 'resumed',
  actorUserId: string | undefined
): Effect.Effect<void, never, AuthRepository | EmailSender> =>
  Effect.gen(function* () {
    const actor =
      actorUserId === undefined
        ? undefined
        : yield* (yield* AuthRepository).findUserContactById(actorUserId)
    const who = actor === undefined ? 'an operator' : actor.name.trim() || actor.email
    const verb = mutation === 'paused' ? 'Automation paused' : 'Automation resumed'
    const consequence =
      mutation === 'paused'
        ? 'It will not run again until it is resumed.'
        : 'It runs again on its next trigger.'
    yield* deliverAutomationNotice({
      app,
      exclude: actor?.email,
      content: {
        title: `${verb}: ${name}`,
        intro: `The automation "${name}" was ${mutation} by ${who} from the console. ${consequence}`,
        sections: [{ lines: [`Automation: ${name}`] }],
      },
    })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations-catalog] pause notice failed', cause))
    ),
    // effect-swallow: the pause is already recorded; see the doc comment.
    Effect.ignoreCause
  )

/** Run a mutation, then announce it when it changed the state. */
const mutateAndAnnounce = (
  app: App,
  name: string,
  change: { readonly mutation: 'paused' | 'resumed'; readonly actorUserId: string | undefined },
  mutate: PauseMutation
): Effect.Effect<
  AutomationPauseOutcome,
  AutomationPauseDatabaseError,
  AutomationPauseRepository | AuthRepository | EmailSender
> =>
  Effect.gen(function* () {
    const { outcome, changed } = yield* runMutation(app, name, mutate)
    if (outcome._tag === 'Ok' && changed) {
      yield* announcePauseChange(app, name, change.mutation, change.actorUserId)
    }
    return outcome
  })

/** Stop new runs of `name`. Idempotent; a second pause keeps the first's `pausedAt`. */
export const pauseAutomation = (
  app: App,
  name: string,
  pausedByUserId: string | undefined
): Effect.Effect<
  AutomationPauseOutcome,
  AutomationPauseDatabaseError,
  AutomationPauseRepository | AuthRepository | EmailSender
> =>
  mutateAndAnnounce(app, name, { mutation: 'paused', actorUserId: pausedByUserId }, (repository) =>
    repository.pause({ automationName: name, pausedByUserId })
  ).pipe(Effect.withSpan('admin.pause-automation'))

/** Allow new runs of `name` again. Idempotent; resuming an active automation succeeds. */
export const resumeAutomation = (
  app: App,
  name: string,
  resumedByUserId: string | undefined
): Effect.Effect<
  AutomationPauseOutcome,
  AutomationPauseDatabaseError,
  AutomationPauseRepository | AuthRepository | EmailSender
> =>
  mutateAndAnnounce(
    app,
    name,
    { mutation: 'resumed', actorUserId: resumedByUserId },
    (repository) => repository.resume(name)
  ).pipe(Effect.withSpan('admin.resume-automation'))
