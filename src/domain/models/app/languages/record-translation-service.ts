/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  excludedTermsIn,
  formalityFor,
  glossaryEntriesIn,
  sha256Hex,
  type TranslationGlossaryEntry,
} from './translation-rules-service'
import type { TranslationSettings } from './translation-settings'

/**
 * What the AI translation step sends, and when it sends nothing.
 *
 * The list of what leaves the instance is CLOSED and built here alone: for one
 * field and one target language, the field's source text, the source and target
 * language names, the table's and the field's names as context, the tone, the
 * formality for that language, the glossary entries whose term the source uses
 * and the excluded terms it holds. Nothing else is an input of
 * {@link translationJob}: no other field, no other record, no record id, no
 * account, no `$env` value, no secret can reach the request.
 */

/** The source characters one run sends when the step sets no `maxCharacters`. */
export const DEFAULT_TRANSLATE_MAX_CHARACTERS = 20_000

/** The skip reason of a field whose source language holds no text. */
export const NO_SOURCE_TEXT = 'no source text'

/** The skip reason of a field the provider answered with no text. */
export const NO_TRANSLATION_RETURNED = 'no translation returned'

/** The kept reason of a stored value the step has no memory of: a person's, or written before it ran. */
export const NOT_WRITTEN_BY_THE_STEP = 'not written by the step'

/** The kept reason of a stored value that differs from the one the step wrote. */
export const CHANGED_SINCE_WRITTEN = 'changed since the step wrote it'

/** The failure of a run whose memory could not be written: nothing it translated is stored. */
export const MEMORY_NOT_WRITTEN =
  'The translation memory could not be written, so no translation was written.'

/** How long one run of the step may spend waiting on the provider, in milliseconds. */
export const TRANSLATE_RUN_TIME_LIMIT_MS = 120_000

/** The skip reason of a field and language a run had no time left to ask for. */
export const TIME_LIMIT_REACHED = 'time limit reached: 120 seconds'

/**
 * The time a run may still wait on the provider once it has waited `waitedMs`,
 * never below zero: at zero, the fields and languages not yet asked are skipped.
 */
export const remainingWaitMs = (waitedMs: number): number =>
  Math.max(0, TRANSLATE_RUN_TIME_LIMIT_MS - waitedMs)

/** What a run has cost so far: the requests it sent and the source characters they carried. */
export interface TranslationCost {
  readonly calls: number
  readonly characters: number
}

/**
 * The cost after one request was sent with a source of `sourceLength`
 * characters, whether the provider answered it or the run's time limit cut it:
 * a cut request was received, and may be billed.
 */
export const costAfterRequest = <C extends TranslationCost>(cost: C, sourceLength: number): C => ({
  ...cost,
  calls: cost.calls + 1,
  characters: cost.characters + sourceLength,
})

/** Whether sending a source of `sourceLength` characters would pass the run's `maxCharacters`. */
export const wouldPassCharacterLimit = (
  cost: TranslationCost,
  sourceLength: number,
  maxCharacters: number
): boolean => cost.characters + sourceLength > maxCharacters

/** The skip reason of a field whose source would pass the run's character limit. */
export const tooLongReason = (characters: number, limit: number): string =>
  `too long: ${String(characters)} characters over the ${String(limit)} limit`

/** One translation the step may ask for: everything the request is made of, and nothing else. */
export interface TranslationJob {
  readonly sourceText: string
  readonly sourceLanguage: string
  readonly targetLanguage: string
  readonly table: string
  readonly field: string
  readonly tone: string | undefined
  readonly formality: 'formal' | 'informal' | undefined
  readonly glossary: readonly TranslationGlossaryEntry[]
  readonly exclude: readonly string[]
  /**
   * The model the translation is asked from, as its settings hash records it
   * (see {@link modelAsked}). Never sent: the request reaches the instance's model.
   */
  readonly model: string
}

/** The English name of a language code (`fr` → `French`), or the code itself. */
export const languageName = (code: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

/** The job translating `sourceText` of `field` into `targetLanguage`, under `settings`. */
export const translationJob = (input: {
  readonly sourceText: string
  readonly sourceLanguage: string
  readonly targetLanguage: string
  readonly table: string
  readonly field: string
  readonly settings: TranslationSettings | undefined
  readonly model: string
}): TranslationJob => ({
  sourceText: input.sourceText,
  sourceLanguage: input.sourceLanguage,
  targetLanguage: input.targetLanguage,
  table: input.table,
  field: input.field,
  tone: input.settings?.tone,
  formality: formalityFor(input.settings, input.targetLanguage),
  glossary: glossaryEntriesIn(input.sourceText, input.settings?.glossary),
  exclude: excludedTermsIn(input.sourceText, input.settings?.exclude),
  model: input.model,
})

const glossaryLine = (entry: TranslationGlossaryEntry, language: string): string => {
  const required = entry.translations[language]
  const translation = required === undefined ? '' : ` → "${required}"`
  const note = entry.note === undefined ? '' : ` (${entry.note})`
  return `- "${entry.term}"${translation}${note}`
}

/**
 * The instructions of a job, as the system message: the languages, the table
 * and field as context, then each setting the job carries. The source text is
 * the user message, alone.
 */
const instructions = (job: TranslationJob): string =>
  [
    `Translate the text from ${languageName(job.sourceLanguage)} into ${languageName(job.targetLanguage)}.`,
    'Answer with the translation alone, as plain text, with no quotes and no comment.',
    `It is the "${job.field}" field of a record of the "${job.table}" table.`,
    ...(job.tone === undefined ? [] : [`Tone: ${job.tone}`]),
    ...(job.formality === undefined ? [] : [`Formality: ${job.formality}.`]),
    ...(job.glossary.length === 0
      ? []
      : [
          'Glossary, each term translated exactly as given:',
          ...job.glossary.map((entry) => glossaryLine(entry, job.targetLanguage)),
        ]),
    ...(job.exclude.length === 0
      ? []
      : [
          `Never translate these terms; keep them exactly as written: ${job.exclude.map((term) => `"${term}"`).join(', ')}.`,
        ]),
  ].join('\n')

/** A message of a translation request. */
export interface TranslationMessage {
  readonly role: 'system' | 'user'
  readonly content: string
}

/** The messages a job sends: its instructions, then its source text. */
export const translationMessages = (job: TranslationJob): readonly TranslationMessage[] => [
  { role: 'system', content: instructions(job) },
  { role: 'user', content: job.sourceText },
]

/**
 * The sha256 of the settings a job applied: the tone, the formality, the
 * glossary entries and exclusions it sent, and the model it asked for (the
 * caller hands the job the model asked: `AI_MODEL`, else the provider's
 * default, see {@link modelAsked}). A change to any of them makes
 * the previous translation stale.
 */
export const translationSettingsHash = (job: TranslationJob): string =>
  sha256Hex(
    JSON.stringify({
      tone: job.tone ?? '',
      formality: job.formality ?? '',
      glossary: job.glossary.map((entry) => [
        entry.term,
        entry.translations[job.targetLanguage] ?? '',
        entry.note ?? '',
      ]),
      exclude: job.exclude,
      model: job.model,
    })
  )

/** What the step remembers of one translation it wrote: hashes, never text. */
export interface TranslationMemoryHashes {
  readonly sourceHash: string
  readonly settingsHash: string
  readonly valueHash: string
}

/**
 * What the step does with one field and language:
 *
 * - `reuse`: the source and the settings are unchanged and the stored value is
 *   still the one the step wrote, so no call is made;
 * - `keep`: a stored value the step did not write (a person's) stays, unless
 *   `replace` is `all`;
 * - `translate`: anything else, an empty language included.
 */
export const translationDecision = (input: {
  readonly memory: TranslationMemoryHashes | undefined
  readonly current: string | undefined
  readonly sourceHash: string
  readonly settingsHash: string
  readonly replace: 'own' | 'all'
}): 'reuse' | 'keep' | 'translate' => {
  const { memory, current, sourceHash, settingsHash, replace } = input
  if (current === undefined) return 'translate'
  const ours = memory !== undefined && sha256Hex(current) === memory.valueHash
  if (ours && memory.sourceHash === sourceHash && memory.settingsHash === settingsHash)
    return 'reuse'
  return ours || replace === 'all' ? 'translate' : 'keep'
}

/**
 * Why a value {@link translationDecision} keeps is kept: the step has no memory
 * of it, or the stored value differs from the one the step wrote.
 */
export const keptReason = (memory: TranslationMemoryHashes | undefined): string =>
  memory === undefined ? NOT_WRITTEN_BY_THE_STEP : CHANGED_SINCE_WRITTEN

/**
 * The model a translation is asked from, as its settings hash records it: the
 * instance's `AI_MODEL`, else the provider's own default, named
 * `<provider>:default` (`ollama:default`). Changing `AI_MODEL` or the provider
 * therefore makes the step's translations stale.
 */
export const modelAsked = (input: {
  readonly instanceModel: string | undefined
  readonly provider: string
}): string => {
  const instance = input.instanceModel?.trim() ?? ''
  return instance === '' ? `${input.provider}:default` : instance
}
