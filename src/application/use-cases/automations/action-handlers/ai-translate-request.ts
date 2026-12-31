/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The plain parts of `ai/translate`: what the step's props ask for, the
 * language maps a stored record holds, and the one request the provider
 * receives for a field and a language.
 */

import { parseSentJsonOr } from '@/domain/kernel/format/sent-json-text'
import {
  DEFAULT_TRANSLATE_MAX_CHARACTERS,
  modelAsked,
  translationJob,
  translationMessages,
  type TranslationJob,
} from '@/domain/models/app/languages/record-translation-service'
import { toLanguageMap } from '@/domain/models/app/tables/translatable-field-service'
import { translatableFieldNamesOf } from '@/domain/models/app/tables/translatable-write-service'
import { resolveAiProvider } from '@/domain/models/process-env/ai/ai-providers'
import { numberProp, stringProp, tableProp } from './action-props'
import type { ChatInput } from '@/application/ports/services/ai-service'
import type { App } from '@/domain/models/app'
import type { TranslationSettings } from '@/domain/models/app/languages/translation-settings'

/**
 * How long one translation call may take before it is cut, its socket aborted.
 * A paragraph comes back in seconds; a minute leaves a slow local model room.
 */
export const TRANSLATE_CALL_TIMEOUT_MS = 60_000

/** What one run of the step translates, read from its resolved props and the app. */
export interface TranslatePlan {
  readonly table: string
  readonly recordId: string
  readonly fields: readonly string[]
  readonly from: string
  readonly to: readonly string[]
  readonly replace: 'own' | 'all'
  readonly maxCharacters: number
  /** The model the translation is asked from, as its settings hash records it. */
  readonly modelAsked: string
  /** The app's default language: a plain stored string is its value. */
  readonly defaultLanguage: string
  readonly settings: TranslationSettings | undefined
}

/** The provider a translation reaches: `AI_PROVIDER`, else Ollama. */
const providerOf = (env: Readonly<Record<string, string | undefined>>): string =>
  resolveAiProvider(env['AI_PROVIDER']?.trim() ?? '') ?? 'ollama'

const stringList = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item !== '')
    : undefined

/** Why the step cannot translate the table's `fields`, or `undefined` when it can. */
const targetRefusal = (app: App, table: string, fields: readonly string[]): string | undefined => {
  if (app.tables?.some((candidate) => candidate.name === table) !== true)
    return `Table "${table}" does not exist`
  const translatable = translatableFieldNamesOf(app, table)
  const untranslatable = fields.find((field) => !translatable.includes(field))
  return untranslatable === undefined
    ? undefined
    : `Field "${untranslatable}" of table "${table}" is not translatable`
}

/**
 * The plan of a run, or the reason the step cannot run. The load-time checks
 * already refused an app without languages and a field that is not
 * translatable; a code call skips them, so they are asked again here.
 */
export const translatePlanOf = (
  props: Readonly<Record<string, unknown>>,
  app: App,
  env: Readonly<Record<string, string | undefined>>
): TranslatePlan | { readonly error: string } => {
  const table = tableProp(props)
  const recordId = stringProp(props, 'record')
  const { languages } = app
  if (table === '' || recordId === '')
    return { error: 'ai.translate requires a table and a record' }
  if (languages === undefined) return { error: 'ai.translate needs the app to declare languages' }
  const fields = stringList(props['fields']) ?? translatableFieldNamesOf(app, table)
  const refusal = targetRefusal(app, table, fields)
  if (refusal !== undefined) return { error: refusal }
  const from = stringProp(props, 'from') || languages.default
  const declared = languages.supported.map((language) => language.code)
  const to = (stringList(props['to']) ?? declared).filter((code) => code !== from)
  return {
    ...{ table, recordId, fields, from, to },
    replace: props['replace'] === 'all' ? 'all' : 'own',
    maxCharacters: numberProp(props, 'maxCharacters', DEFAULT_TRANSLATE_MAX_CHARACTERS),
    modelAsked: modelAsked({
      instanceModel: env['AI_MODEL'],
      provider: providerOf(env),
    }),
    defaultLanguage: languages.default,
    settings: languages.translation,
  }
}

/** The text a stored value parses to, when it is the JSON of a language map. */
const parsedMap = (value: unknown): unknown => {
  if (typeof value !== 'string' || !value.trimStart().startsWith('{')) return value
  return parseSentJsonOr(value, value)
}

/**
 * Each planned field's stored languages, as a map of language code to text: a
 * map as one engine returns it or as the other returns its JSON, and a plain
 * string as the value of the app's default language (so, with `from` naming
 * another language, a plain string is no source text).
 */
export const storedLanguageMaps = (
  record: Readonly<Record<string, unknown>>,
  fields: readonly string[],
  defaultLanguage: string
): Readonly<Record<string, Readonly<Record<string, string>>>> =>
  Object.fromEntries(
    fields.map((field) => [field, toLanguageMap(parsedMap(record[field]), defaultLanguage) ?? {}])
  )

/**
 * The request the provider receives for one job: the job's two messages and
 * the deadline that aborts the call: a minute, or what is left of the run's
 * time on the provider when that is less. No model is named: the instance's
 * own (`AI_MODEL`, else the provider's default) answers. Nothing else is set,
 * so nothing else is sent.
 */
export const translateChatInput = (job: TranslationJob, remainingMs: number): ChatInput => ({
  messages: translationMessages(job),
  timeoutMs: Math.min(TRANSLATE_CALL_TIMEOUT_MS, remainingMs),
})

/**
 * The job of one field and target language of a run: the field's source text
 * and the plan's languages, table, settings and the model asked. The record itself is
 * never an input, so nothing of it but `sourceText` can reach the request.
 */
export const translationJobFor = (
  plan: TranslatePlan,
  item: { readonly field: string; readonly language: string; readonly source: string }
): TranslationJob =>
  translationJob({
    ...{ sourceText: item.source, sourceLanguage: plan.from, targetLanguage: item.language },
    ...{ table: plan.table, field: item.field, settings: plan.settings, model: plan.modelAsked },
  })
