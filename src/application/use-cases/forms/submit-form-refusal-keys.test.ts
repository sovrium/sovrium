/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { OTHER_VALUE, otherBoxKey } from '@/domain/models/app/forms/form-other-choice-service'
import {
  findQuestionAnswerRefusal,
  questionShapesOf,
} from '@/domain/models/app/forms/form-question-answers-service'
import { INTERPRETER_UI_STRINGS } from '@/domain/models/app/languages/interpreter-ui-strings'
import { checkAvailabilityWindow } from './submit-form-body'
import {
  constraintRefusalForField,
  formFilledChoiceRefusal,
  uniqueRefusalForField,
  withheldChoiceRefusal,
} from './submit-form-constraint-errors'
import { engineSentenceForReader, type SubmissionReader } from './submit-form-messages'
import { readOtherChoices } from './submit-form-other-answers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * Every refusal a respondent can receive from the submission path is worded
 * from a `form.` key the catalogue holds in English and in French, so the
 * page language words it and an app can reword it. Two walks: the refusals
 * the answers' own shapes, an Other choice, a rating, a database rule and the
 * opening window produce, run; and every key the submission path and the
 * domain services building refusals name, with no sentence of its own
 * written in the submission path in place of one.
 */

/** Whether `key` is a `form.` key the catalogue words in English and French. */
const keyed = (key: string): boolean =>
  key.startsWith('form.') &&
  INTERPRETER_UI_STRINGS[key]?.['en'] !== undefined &&
  INTERPRETER_UI_STRINGS[key]?.['fr'] !== undefined

/** A namer recording the keys it is asked for. */
const recordingNamer = () => {
  const keys: string[] = []
  return {
    keys,
    name: (key: string, _column?: string) => {
      keys.push(key)
      return key
    },
  }
}

const SUBMISSION_DIR = join(import.meta.dir)
const SRC_DIR = join(import.meta.dir, '..', '..', '..')

/** A source file's text, its comments left out. */
const withoutComments = (path: string): string =>
  readFileSync(path, 'utf8')
    .replaceAll(/\/\*[\s\S]*?\*\//g, '')
    .replaceAll(/^\s*\/\/.*$/gm, '')

/** The source files of the submission path, their comments left out. */
const submissionSources = (): readonly string[] =>
  readdirSync(SUBMISSION_DIR)
    .filter((file) => /^submit-form.*\.ts$/.test(file) && !file.endsWith('.test.ts'))
    .map((file) => withoutComments(join(SUBMISSION_DIR, file)))

/**
 * The domain services that build a refusal's sentence: every source under
 * the forms model, and the column bounds a form's answers are read against.
 */
const refusalServiceSources = (): readonly string[] => [
  ...readdirSync(join(SRC_DIR, 'domain/models/app/forms'), { recursive: true })
    .map(String)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => withoutComments(join(SRC_DIR, 'domain/models/app/forms', file))),
  withoutComments(join(SRC_DIR, 'domain/models/app/tables/column-bounds-validation.ts')),
]

/** The `form.` keys a source names. */
const keysNamedIn = (sources: readonly string[]): readonly string[] => [
  ...new Set(
    sources.flatMap((source) =>
      [...source.matchAll(/'(form\.[A-Za-z]+)'/g)].map((match) => match[1] ?? '')
    )
  ),
]

/** A reader for an app declaring English and French, in `lang`. */
const readerIn = (lang: string): SubmissionReader => ({
  app: {
    name: 'refusals',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
    },
  } as unknown as App,
  lang,
})

/** A Postgres driver failure carrying `errno` as its SQLSTATE. */
const driverError = (errno: string): Error =>
  Object.assign(new Error('driver failure'), {
    name: 'PostgresError',
    code: 'ERR_POSTGRES_SERVER_ERROR',
    errno,
  })

/** The failure an Effect ends with, or `undefined` when it succeeds. */
const failureOf = <E>(effect: Effect.Effect<unknown, E>): E | undefined => {
  const result = Effect.runSync(Effect.result(effect))
  return Result.isFailure(result) ? result.failure : undefined
}

describe('the refusals of the submission path', () => {
  test('a scale, a ranking and a grid are each refused with a keyed sentence', () => {
    const questions = [
      { kind: 'scale', name: 'ease', bounds: { min: 1, max: 5 } },
      { kind: 'ranking', name: 'themes', options: ['a', 'b'] },
      { kind: 'matrix', name: 'sessions', rows: ['am', 'pm'], columns: ['ok'], required: true },
    ] as const
    const refusals = [
      { ease: 0 },
      { ease: 6 },
      { ease: 2.5 },
      { themes: ['a'] },
      { sessions: { am: 'ok', night: 'ok' } },
      { sessions: { am: 'ok' } },
    ].map((body) => findQuestionAnswerRefusal(questions as never, body))
    expect(refusals.every((refusal) => refusal !== undefined)).toBe(true)
    expect(refusals.map((refusal) => refusal?.sentence.key)).toEqual([
      'form.belowMinNamed',
      'form.aboveMaxNamed',
      'form.notAcceptedNamed',
      'form.rankEachOnceNamed',
      'form.matrixOffersNamed',
      'form.matrixRowMissingNamed',
    ])
    expect(refusals.every((refusal) => keyed(refusal?.sentence.key ?? ''))).toBe(true)
  })

  test('a withheld choice and a value the form filled are refused with keyed sentences', () => {
    const namer = recordingNamer()
    withheldChoiceRefusal('level', namer.name)
    formFilledChoiceRefusal('level', 'expert', namer.name)
    expect(namer.keys).toEqual(['form.optionNotOfferedNamed', 'form.filledNotOfferedNamed'])
    expect(namer.keys.every(keyed)).toBe(true)
  })

  test('every key the submission path names is worded in English and French', () => {
    const named = keysNamedIn(submissionSources())
    expect(named.length).toBeGreaterThan(10)
    expect(named.filter((key) => !keyed(key))).toEqual([])
  })

  test('every key the domain services building refusals name is worded in English and French', () => {
    const named = keysNamedIn(refusalServiceSources())
    expect(named.length).toBeGreaterThan(5)
    expect(named.filter((key) => !keyed(key))).toEqual([])
  })

  test('an Other choice left empty, written too long or typed twice is refused with keyed sentences', () => {
    const form = {
      name: 'workshop',
      fields: [
        {
          kind: 'standalone',
          name: 'level',
          inputType: 'radio',
          options: [{ value: 'beginner' }],
          other: { maxLength: 3 },
        },
        {
          kind: 'standalone',
          name: 'topics',
          inputType: 'multi-select',
          options: [{ value: 'clay' }],
          other: {},
        },
      ],
      submitTo: {},
    } as unknown as Form
    const reader = readerIn('fr')
    const refused = (body: Record<string, unknown>) =>
      failureOf(readOtherChoices(reader, form, body))?.message
    const other = engineSentenceForReader(reader, 'form.otherChoice', {})
    expect(refused({ level: OTHER_VALUE, [otherBoxKey('level')]: '' })).toBe(
      engineSentenceForReader(reader, 'form.otherEmpty', { label: other })
    )
    expect(refused({ level: OTHER_VALUE, [otherBoxKey('level')]: 'expert' })).toBe(
      engineSentenceForReader(reader, 'form.tooLongNamed', { label: 'level', max: 3 })
    )
    expect(refused({ topics: ['glaze', 'kiln'] })).toBe(
      engineSentenceForReader(reader, 'form.optionNotOfferedNamed', { label: 'topics' })
    )
    expect(['form.otherChoice', 'form.otherEmpty', 'form.tooLongNamed'].every(keyed)).toBe(true)
  })

  test('a rating mark of 0, above its max or not whole is refused with a keyed sentence', () => {
    const questions = questionShapesOf([
      { kind: 'standalone', name: 'stars', inputType: 'rating', rating: { max: 4 } },
    ] as never)
    const keys = [0, 5, 2.5].map(
      (mark) => findQuestionAnswerRefusal(questions, { stars: mark })?.sentence.key
    )
    expect(keys).toEqual(['form.belowMinNamed', 'form.aboveMaxNamed', 'form.notAcceptedNamed'])
    expect(keys.every((key) => keyed(key ?? ''))).toBe(true)
  })

  test('a CHECK, NOT NULL or uniqueness rejection is refused with keyed sentences', () => {
    const namer = recordingNamer()
    constraintRefusalForField({ fieldName: 'age', cause: driverError('23514') }, namer.name)
    constraintRefusalForField({ fieldName: 'age', cause: driverError('23502') }, namer.name)
    expect(namer.keys).toEqual(['form.notAcceptedNamed', 'form.requiredNamed'])
    const unique = uniqueRefusalForField({ fieldName: 'email' }, (column) =>
      namer.name('form.takenNamed', column)
    )
    expect(unique?.fieldName).toBe('email')
    expect(namer.keys.every(keyed)).toBe(true)
  })

  test('a submission before the form opens is refused with a keyed sentence; one after it closes by its slug', () => {
    const reader = readerIn('fr')
    const opensLater = { name: 'later', availability: { opensAt: '2999-01-01T00:00:00Z' } }
    expect(failureOf(checkAvailabilityWindow(opensLater as never, reader))?.message).toBe(
      engineSentenceForReader(reader, 'form.notYetOpen', {})
    )
    expect(keyed('form.notYetOpen')).toBe(true)
    const closed = { name: 'past', availability: { closesAt: '2000-01-01T00:00:00Z' } }
    expect(failureOf(checkAvailabilityWindow(closed as never, reader))?._tag).toBe(
      'FormClosedError'
    )
    expect(INTERPRETER_UI_STRINGS['forms.closed']?.['fr']).toBeDefined()
  })

  test('no refusal of the submission path writes its own sentence in place of a key', () => {
    const written = submissionSources().flatMap((source) =>
      [...source.matchAll(/message:\s*(['`])([^'`]*)\1/g)].map((match) => match[2] ?? '')
    )
    // The honeypot's answer is a bot's, and tells it nothing: it is no refusal of an answer.
    expect(written.filter((sentence) => sentence !== 'invalid request')).toEqual([])
  })
})
