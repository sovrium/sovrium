/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `jobs` of a template catalogue entry: what the template does, in words
 * its reader uses, and the need it answers.
 *
 *   jobs:
 *     need: sell                       # optional, one of TEMPLATE_NEEDS
 *     en: { name: '…', does: '…' }     # required
 *     fr: { name: '…', does: '…' }     # required
 *
 * The generator reads it from each `overlay.yaml` and each `handWritten`
 * entry of `catalog.yaml`, and refuses the words a reader would trip on
 * (see {@link checkJobs}). Pure: the generator passes the list of needs and
 * the tool names, and throws on the message this returns.
 */

/** One language's words: a short name and one sentence. */
export interface TemplateJobText {
  readonly name: string
  readonly does: string
}

/** An entry's jobs, in the key order the catalogue writes them. */
export interface TemplateJobs {
  readonly need?: string
  readonly en: TemplateJobText
  readonly fr: TemplateJobText
}

/** The longest `name`, in characters. */
export const JOB_NAME_MAX = 32

/** The longest `does`, in characters. */
export const JOB_DOES_MAX = 110

const LANGUAGES = ['en', 'fr'] as const
const JOB_KEYS = ['need', ...LANGUAGES] as const
const TEXT_KEYS = ['name', 'does'] as const

const ALTERNATIVE = ' alternative'

/**
 * The tool names no job may say: each catalogue name ending in ` alternative`,
 * with that suffix removed (`Airtable alternative` → `Airtable`).
 */
export const toolNamesOf = (catalogueNames: readonly string[]): readonly string[] =>
  catalogueNames
    .filter((name) => name.endsWith(ALTERNATIVE))
    .map((name) => name.slice(0, -ALTERNATIVE.length))

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `word` as a whole word: no letter or digit on either side (Unicode-aware). */
const wholeWord = (word: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(word)}(?![\\p{L}\\p{N}])`, 'u')

const DIGIT_OR_CURRENCY = /[\p{Nd}€$£]/u
// A hyphen joins a compound (`rendez-vous`), which is no pronoun: it counts as
// part of the word here.
const FRENCH_FORMAL_PATTERN = /(?<![\p{L}\p{N}-])(?:vous|votre|vos)(?![\p{L}\p{N}-])/iu

/** The first rule one field breaks, or `undefined`. */
const fieldProblem = (
  language: (typeof LANGUAGES)[number],
  key: (typeof TEXT_KEYS)[number],
  text: string,
  toolNames: readonly string[]
): string | undefined => {
  const where = `jobs.${language}.${key}`
  const { length } = [...text]
  if (key === 'name' && length > JOB_NAME_MAX) {
    return `${where} is ${length} characters, over ${JOB_NAME_MAX}`
  }
  if (key === 'does' && length > JOB_DOES_MAX) {
    return `${where} is ${length} characters, over ${JOB_DOES_MAX}`
  }
  if (key === 'does' && !text.endsWith('.')) return `${where} must end with a full stop`
  if (DIGIT_OR_CURRENCY.test(text)) return `${where} holds a digit or a currency sign`
  const tool = toolNames.find((name) => wholeWord(name).test(text))
  if (tool !== undefined) return `${where} names the tool ${tool}`
  if (language === 'fr' && FRENCH_FORMAL_PATTERN.test(text)) {
    return `${where} says vous, votre or vos: address the reader as tu`
  }
  return undefined
}

/**
 * Check one entry's `jobs` and return it in catalogue key order, or the first
 * rule it breaks as a sentence the generator prefixes with the entry's label.
 *
 * Refused: no `jobs`; an unknown key; a `need` outside `needs`; a missing or
 * empty `name`/`does`; a `name` over {@link JOB_NAME_MAX} characters; a `does`
 * over {@link JOB_DOES_MAX} or not ending with `.`; a digit or `€ $ £`; a tool
 * name as a whole, case-sensitive word; `vous`, `votre` or `vos` in French.
 */
export const checkJobs = (
  value: unknown,
  needs: readonly string[],
  toolNames: readonly string[]
): TemplateJobs | string => {
  if (value === undefined || value === null)
    return 'has no jobs: every catalogue entry says what it does'
  if (!isRecord(value)) return 'jobs must be a mapping of need, en and fr'
  const extra = Object.keys(value).filter((key) => !(JOB_KEYS as readonly string[]).includes(key))
  if (extra.length > 0) return `jobs has unknown key(s): ${extra.join(', ')}`
  const { need } = value
  if (need !== undefined && (typeof need !== 'string' || !needs.includes(need))) {
    return `jobs.need ${JSON.stringify(need)} is not one of ${needs.join(', ')}`
  }
  const texts: Partial<Record<(typeof LANGUAGES)[number], TemplateJobText>> = {}
  for (const language of LANGUAGES) {
    const text = value[language]
    if (!isRecord(text)) return `jobs.${language} must be a mapping of name and does`
    const unknown = Object.keys(text).filter(
      (key) => !(TEXT_KEYS as readonly string[]).includes(key)
    )
    if (unknown.length > 0) return `jobs.${language} has unknown key(s): ${unknown.join(', ')}`
    for (const key of TEXT_KEYS) {
      const field = text[key]
      if (typeof field !== 'string' || field.trim().length === 0) {
        return `jobs.${language}.${key} must be a non-empty string`
      }
      const problem = fieldProblem(language, key, field, toolNames)
      if (problem !== undefined) return problem
    }
    texts[language] = { name: text['name'] as string, does: text['does'] as string }
  }
  return {
    ...(need === undefined ? {} : { need: need as string }),
    en: texts.en as TemplateJobText,
    fr: texts.fr as TemplateJobText,
  }
}
