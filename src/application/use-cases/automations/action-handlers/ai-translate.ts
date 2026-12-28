/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `ai/translate` — translate one record's translatable fields into the app's
 * other languages, following `languages.translation`.
 *
 * One call per field and target language, through the AI service (the
 * instance's provider, chosen by the provider precedence resolver, local-first;
 * the step names none). What each call carries is closed and built by
 * `translationMessages`: the field's source text, the two language names, the
 * table and field names, the tone, the formality, and the glossary entries and
 * excluded terms the source uses. Never another field, another record, the
 * record's id, an account, a `$env` value or a secret.
 *
 * A translation the step wrote is reused while its source, its settings and the
 * stored value are unchanged (no call); a value a person wrote is kept unless
 * `replace: all`, and the step says why it kept it; an answer that changes an
 * excluded term or ignores a glossary term is not written. What is written goes
 * through `record/update`, as the run's identity, merged by language, and in
 * the same transaction as the step's memory (hashes only): if the memory
 * cannot be written, no translation is written and the step fails. In a run
 * that undoes its writes on failure, that transaction is one write of the run,
 * journalled with the memory it replaced, so undoing it puts both back.
 */

import { Clock, Data, Effect } from 'effect'
import { RecordTranslationMemoryRepository } from '@/application/ports/repositories/ai/record-translation-memory-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  costAfterRequest,
  keptReason,
  MEMORY_NOT_WRITTEN,
  NO_SOURCE_TEXT,
  NO_TRANSLATION_RETURNED,
  remainingWaitMs,
  TIME_LIMIT_REACHED,
  tooLongReason,
  translationDecision,
  translationSettingsHash,
  type TranslationJob,
  wouldPassCharacterLimit,
} from '@/domain/models/app/languages/record-translation-service'
import {
  ruleBreakReason,
  sha256Hex,
  translationRuleBreaks,
} from '@/domain/models/app/languages/translation-rules-service'
import { buildSystemSession } from '../build-guest-session'
import { runAiChat } from './ai'
import { journalledWrite, withoutJournal, type WriteContext } from './ai-translate-journal'
import {
  storedLanguageMaps,
  translateChatInput,
  translationJobFor,
  translatePlanOf,
} from './ai-translate-request'
import { runReadAccess, writerActorOf } from './record/caller-gate'
import { failureFromError } from './record/filters'
import { READ_REFUSAL, readableRows } from './record/read-scope'
import { handleRecordUpdate } from './record/record'
import { actionAttributes } from './shared'
import type { TranslatePlan } from './ai-translate-request'
import type { ActionHandler, ActionOutcome, ActionRunContext, AutomationContext } from './shared'
import type { RecordTranslationMemory } from '@/application/ports/repositories/ai/record-translation-memory-repository'
import type { App } from '@/domain/models/app'

/** A field and a language the step reports on. */
interface FieldLanguage {
  readonly field: string
  readonly language: string
}

/** What a run has done so far, and what it will write. */
interface TranslateTally {
  readonly translated: readonly FieldLanguage[]
  readonly reused: readonly FieldLanguage[]
  readonly kept: readonly (FieldLanguage & { readonly reason: string })[]
  readonly skipped: readonly (FieldLanguage & { readonly reason: string })[]
  readonly calls: number
  readonly characters: number
  readonly writes: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly remembered: readonly RecordTranslationMemory[]
  /** The time the run has spent waiting on the provider, in milliseconds. */
  readonly waitedMs: number
  /** A provider failure: the run stops, writes nothing, and fails the step. */
  readonly failed?: ActionOutcome
}

const EMPTY_TALLY: TranslateTally = {
  ...{ translated: [], reused: [], kept: [], skipped: [], calls: 0, characters: 0 },
  writes: {},
  remembered: [],
  waitedMs: 0,
}

const failure = (error: string): ActionOutcome => ({ status: 'failure', error })

/**
 * The record's stored languages, read as the run reads: a run nobody started
 * reads every row and column; a hand-started one reads as its starter, a field
 * she may not read being absent (so it has no source text).
 */
const readLanguageMaps = Effect.fn('automations.translate-read-record')(function* (
  app: App,
  automation: AutomationContext,
  plan: TranslatePlan
) {
  const access = yield* runReadAccess(app, automation, plan.table)
  if (access.kind === 'refused') return READ_REFUSAL
  const repo = yield* TableRepository
  const stored = yield* Effect.result(
    repo.getRecord(buildSystemSession(), plan.table, plan.recordId)
  )
  if (stored._tag === 'Failure') return failureFromError(stored.failure)
  if (stored.success === null)
    return failure(`Record "${plan.recordId}" of table "${plan.table}" does not exist`)
  const rows = yield* Effect.result(
    readableRows({ app, tableName: plan.table, rows: [stored.success], access, automation })
  )
  if (rows._tag === 'Failure') return failureFromError(rows.failure)
  const [row] = rows.success
  if (row === undefined) return READ_REFUSAL
  return { maps: storedLanguageMaps(row, plan.fields, plan.defaultLanguage) }
})

/** What a run asks with: the translation settings and their hash, the model asked included. */
interface AskedWith {
  readonly settings: TranslatePlan['settings']
  readonly settingsHash: string
}

/**
 * The tally after the provider's answer for one field and language: an empty
 * answer or one breaking the settings is skipped with its reason, any other is
 * written and remembered.
 */
const judgeAnswer = (
  tally: TranslateTally,
  item: FieldLanguage & { readonly source: string },
  value: string,
  asked: AskedWith
): TranslateTally => {
  const where = { field: item.field, language: item.language }
  const { source, language } = item
  const reason =
    value === ''
      ? NO_TRANSLATION_RETURNED
      : translationRuleBreaks({ source, value, language, settings: asked.settings })
          .map(ruleBreakReason)
          .at(0)
  if (reason !== undefined) return { ...tally, skipped: [...tally.skipped, { ...where, reason }] }
  return {
    ...tally,
    translated: [...tally.translated, where],
    writes: { ...tally.writes, [item.field]: { ...tally.writes[item.field], [language]: value } },
    remembered: [
      ...tally.remembered,
      {
        ...{ fieldName: item.field, language, sourceHash: sha256Hex(source) },
        ...{ settingsHash: asked.settingsHash, valueHash: sha256Hex(value) },
      },
    ],
  }
}

/**
 * The tally after asking the provider for one field and language, and judging
 * the answer. The call may wait what is left of the run's time on the
 * provider; a call cut by that limit is skipped as the time limit, and what
 * was translated before it is still written. A cut call was sent: it counts
 * in `calls` and its source in `characters`, toward `maxCharacters` too. Any
 * other failure fails the step.
 */
const askProvider = (
  tally: TranslateTally,
  item: FieldLanguage & { readonly source: string },
  job: TranslationJob,
  asked: AskedWith
) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis
    const outcome = yield* runAiChat(translateChatInput(job, remainingWaitMs(tally.waitedMs)))
    const waitedMs = tally.waitedMs + ((yield* Clock.currentTimeMillis) - started)
    if (!('ok' in outcome)) {
      if (remainingWaitMs(waitedMs) > 0) return { ...tally, waitedMs, failed: outcome }
      const where = { field: item.field, language: item.language }
      return {
        ...costAfterRequest(tally, item.source.length),
        waitedMs,
        skipped: [...tally.skipped, { ...where, reason: TIME_LIMIT_REACHED }],
      }
    }
    const sent = { ...costAfterRequest(tally, item.source.length), waitedMs }
    return judgeAnswer(sent, item, outcome.reply.content.trim(), asked)
  })

/** The tally after one field and language: skipped, reused, kept, or translated. */
const stepOne = (
  tally: TranslateTally,
  input: {
    readonly plan: TranslatePlan
    readonly maps: Readonly<Record<string, Readonly<Record<string, string>>>>
    readonly memory: readonly RecordTranslationMemory[]
    readonly item: FieldLanguage
  }
): Effect.Effect<TranslateTally, never, Effect.Services<ReturnType<typeof runAiChat>>> => {
  const { plan, maps, memory, item } = input
  if (tally.failed !== undefined) return Effect.succeed(tally)
  const source = maps[item.field]?.[plan.from]
  if (source === undefined || source.trim() === '')
    return Effect.succeed({
      ...tally,
      skipped: [...tally.skipped, { ...item, reason: NO_SOURCE_TEXT }],
    })
  const job = translationJobFor(plan, { ...item, source })
  const remembered = memory.find(
    (row) => row.fieldName === item.field && row.language === item.language
  )
  // The job carries the model the translation is asked from, which the hash records.
  const settingsHash = translationSettingsHash(job)
  const decision = translationDecision({
    memory: remembered,
    current: maps[item.field]?.[item.language],
    sourceHash: sha256Hex(source),
    settingsHash,
    replace: plan.replace,
  })
  if (decision === 'reuse') return Effect.succeed({ ...tally, reused: [...tally.reused, item] })
  if (decision === 'keep') {
    const kept = { ...item, reason: keptReason(remembered) }
    return Effect.succeed({ ...tally, kept: [...tally.kept, kept] })
  }
  if (wouldPassCharacterLimit(tally, source.length, plan.maxCharacters)) {
    const reason = tooLongReason(source.length, plan.maxCharacters)
    return Effect.succeed({ ...tally, skipped: [...tally.skipped, { ...item, reason }] })
  }
  if (remainingWaitMs(tally.waitedMs) === 0) {
    const skipped = [...tally.skipped, { ...item, reason: TIME_LIMIT_REACHED }]
    return Effect.succeed({ ...tally, skipped })
  }
  return askProvider(tally, { ...item, source }, job, { settings: plan.settings, settingsHash })
}

/**
 * Write the translations through `record/update` — the run's identity, the
 * table's write rules, a record's lock — merged by language into each field.
 */
const writeTranslations = (
  input: {
    readonly app: App
    readonly automation: AutomationContext
    readonly plan: TranslatePlan
  },
  props: Readonly<Record<string, unknown>>,
  writes: TranslateTally['writes'],
  runContext: ActionRunContext | undefined
) =>
  handleRecordUpdate(
    {
      type: 'record',
      operator: 'update',
      props: {
        table: input.plan.table,
        id: input.plan.recordId,
        data: writes,
        ...(props['runAs'] === undefined ? {} : { runAs: props['runAs'] }),
      },
    },
    input.app,
    input.automation,
    runContext
  )

/** The step's output: what was translated, reused, kept and skipped, and what the run cost. */
const outputOf = (tally: TranslateTally): ActionOutcome => ({
  status: 'success',
  output: {
    translated: tally.translated,
    reused: tally.reused,
    kept: tally.kept,
    skipped: tally.skipped,
    calls: tally.calls,
    characters: tally.characters,
  },
})

/** The record update of a run refused the write: its own outcome is the step's. */
class TranslationWriteRefused extends Data.TaggedError('TranslationWriteRefused')<{
  readonly outcome: ActionOutcome
}> {}

/** The run's memory could not be written: nothing it translated is stored. */
class TranslationMemoryNotWritten extends Data.TaggedError('TranslationMemoryNotWritten')<{
  readonly cause: unknown
}> {}

/**
 * Write the translations and their memory as one: in one transaction, the
 * record update first, then the memory of what it wrote. A memory that cannot
 * be written rolls the translations back, so a stored translation always has
 * its memory.
 */
const writeWithMemory = (
  input: Parameters<typeof writeTranslations>[0],
  props: Readonly<Record<string, unknown>>,
  tally: TranslateTally,
  context: WriteContext
) =>
  Effect.gen(function* () {
    const unit = yield* RecordWriteUnit
    const key = { tableName: input.plan.table, recordId: input.plan.recordId }
    const inner = withoutJournal(context.runContext)
    const transaction = unit.inOneTransaction(
      writerActorOf(input.automation),
      Effect.gen(function* () {
        const outcome = yield* writeTranslations(input, props, tally.writes, inner)
        if (outcome.status !== 'success') return yield* new TranslationWriteRefused({ outcome })
        // Bound to the transaction's handle inside the unit.
        const memoryRepo = yield* RecordTranslationMemoryRepository
        yield* memoryRepo
          .remember(key, tally.remembered)
          .pipe(Effect.mapError((cause) => new TranslationMemoryNotWritten({ cause })))
        return outcome
      })
    )
    const written = yield* Effect.result(
      journalledWrite(
        {
          ...{ tableName: input.plan.table, recordId: input.plan.recordId },
          ...{ writes: tally.writes, remembered: tally.remembered },
        },
        context,
        transaction
      )
    )
    if (written._tag === 'Success') return outputOf(tally)
    const error = written.failure
    if (error instanceof TranslationWriteRefused) return error.outcome
    yield* Effect.logWarning(
      '[automation:translate] the translations and their memory were not written',
      error instanceof TranslationMemoryNotWritten ? error.cause : error
    )
    return error instanceof TranslationMemoryNotWritten
      ? failure(MEMORY_NOT_WRITTEN)
      : failureFromError(error)
  })

/** `ai/translate` handler. */
export const handleAiTranslate: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const plan = translatePlanOf(props, app, yield* ProcessEnv)
    if ('error' in plan) return failure(plan.error)
    const read = yield* readLanguageMaps(app, automation, plan)
    if (!('maps' in read)) return read
    const key = { tableName: plan.table, recordId: plan.recordId }
    const memoryRepo = yield* RecordTranslationMemoryRepository
    const memory = yield* Effect.result(
      memoryRepo
        .read(key)
        .pipe(
          Effect.tapCause((cause) =>
            Effect.logWarning(
              '[automation:translate] the translation memory could not be read',
              cause
            )
          )
        )
    )
    if (memory._tag === 'Failure') return failure('The translation memory could not be read')
    const items = plan.fields.flatMap((field) => plan.to.map((language) => ({ field, language })))
    const tally = yield* Effect.reduce(
      items,
      () => EMPTY_TALLY,
      (current, item) => stepOne(current, { plan, maps: read.maps, memory: memory.success, item })
    )
    if (tally.failed !== undefined) return tally.failed
    if (Object.keys(tally.writes).length === 0) return outputOf(tally)
    return yield* writeWithMemory({ app, automation, plan }, props, tally, {
      runContext,
      memoryBefore: memory.success,
    })
  }).pipe(
    Effect.withSpan('automations.handle-ai-translate', { attributes: actionAttributes(action) })
  )
