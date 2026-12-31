/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  recallPlainText,
  recalledNames,
} from '@/domain/models/app/forms/form-answer-recall-service'
import { validateFormAnswerRecalls } from '@/domain/models/app/forms/form-answer-recall-validation'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import {
  protectLiteralTokens,
  releaseLiteralTokens,
} from '@/domain/models/app/pages/literal-token-service'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { planFormColumns } from '../form/columns-service'
import { planForms } from '../form/mapper-service'
import { aiDocumentFormOf } from './document-ai-answer-service'
import {
  MAX_DOCUMENT_LABEL,
  MAX_DOCUMENT_OPTIONS,
  MAX_DOCUMENT_QUESTIONS,
  documentFormOf,
  joinedBraces,
  plainLabel,
} from './document-form-service'
import { parseMarkdownForm } from './document-markdown-service'
import type { CanonicalForm } from '../canonical-form'

const file = { fileName: 'intake.pdf', stem: 'intake' }

describe('plainLabel', () => {
  test('keeps one line of plain text, cut at the bound', () => {
    expect(plainLabel('  Full\tname\n')).toBe('Full name')
    expect(plainLabel('Name\u0007')).toBe('Name')
    expect(plainLabel('x'.repeat(500))).toHaveLength(MAX_DOCUMENT_LABEL)
  })
})

describe('documentFormOf', () => {
  test('names the form after the file and titles it from the document, else the file', () => {
    const form = documentFormOf({
      ...file,
      title: 'Conference intake',
      steps: [{ questions: [{ label: 'Full name', sourceType: 'short-text', required: true }] }],
      definitionInferred: false,
    })
    expect(form).toMatchObject({
      tool: 'document',
      sourceId: 'intake.pdf',
      name: 'intake',
      title: 'Conference intake',
      responses: [],
      definitionInferred: false,
    })
    expect(form.questions[0]).toMatchObject({ title: 'Full name', required: true, page: 'page-1' })
    expect(documentFormOf({ ...file, steps: [], definitionInferred: false }).title).toBe('intake')
  })

  test('gives each step its page and keeps a section as a paragraph, not a question', () => {
    const form = documentFormOf({
      ...file,
      steps: [
        { title: 'You', questions: [{ label: '', sourceType: 'section', text: 'Welcome.' }] },
        { title: 'Next', questions: [{ label: 'Email', sourceType: 'email' }] },
      ],
      definitionInferred: false,
    })
    expect(form.pages).toEqual([
      { sourceId: 'page-1', title: 'You', questions: ['s1'] },
      { sourceId: 'page-2', title: 'Next', questions: ['q2'] },
    ])
    expect(form.questions[0]).toMatchObject({ sourceType: 'section', description: 'Welcome.' })
  })

  test('keeps at most the bounded number of choices and questions, reporting the rest', () => {
    const options = Array.from({ length: MAX_DOCUMENT_OPTIONS + 5 }, (_, i) => `Option ${i}`)
    const questions = Array.from({ length: MAX_DOCUMENT_QUESTIONS + 2 }, (_, i) => ({
      label: `Question ${i}`,
      sourceType: i === 0 ? 'single-choice' : 'short-text',
      ...(i === 0 ? { options } : {}),
    }))
    const form = documentFormOf({ ...file, steps: [{ questions }], definitionInferred: true })
    expect(form.questions).toHaveLength(MAX_DOCUMENT_QUESTIONS)
    expect(form.questions[0]?.choices).toHaveLength(MAX_DOCUMENT_OPTIONS)
    expect(form.skipped).toContainEqual(expect.objectContaining({ source: 'Question 0' }))
    expect(form.skipped).toContainEqual(
      expect.objectContaining({ source: 'Question 301 (short-text)', kind: 'question' })
    )
  })
})

/** What a page prints for a label as written: escape held, translation tried, escape released. */
const printed = (label: string): string =>
  releaseLiteralTokens(
    resolveTranslationPattern(protectLiteralTokens(label), 'en-US', {
      default: 'en-US',
      supported: [{ code: 'en-US', label: 'English', direction: 'ltr' }],
      translations: { 'en-US': { welcome: 'Welcome aboard' } },
    } as never)
  )

const throughYaml = (text: string): string =>
  (Bun.YAML.parse(Bun.YAML.stringify({ label: text })) as { readonly label: string }).label

/** Each question's label as the written app holds it and a page prints it. */
const readAndPrinted = (form: CanonicalForm) =>
  form.questions.map((question) => printed(throughYaml(question.title)))

/**
 * A document's words are shown exactly as the document writes them: the `$`
 * of a token is written with the page grammar's escape, survives the written
 * YAML, and the page prints it as text; the column drawn from the label is
 * the one the unescaped label gives.
 */
describe('documentFormOf, literal words', () => {
  const LITERALS = ['$t:welcome', 'Price in $app.currency'] as const

  test('a page fills a token written without the escape', () => {
    expect(printed('$t:welcome')).toBe('Welcome aboard')
  })

  test('from a Markdown file, each label prints exactly as written', () => {
    const form = parseMarkdownForm(
      { fileName: 'kit.md', stem: 'kit' },
      LITERALS.map((label) => `${label} [email]`).join('\n\n')
    )
    expect(form.questions.map((question) => question.title)).toEqual([
      '\\$t:welcome',
      'Price in \\$app.currency',
    ])
    expect(readAndPrinted(form)).toEqual([...LITERALS])
  })

  test('from an AI answer, labels, options and titles print exactly as written', () => {
    const form = aiDocumentFormOf(
      { fileName: 'kit.pdf', stem: 'kit' },
      {
        title: '$t:welcome',
        steps: [
          {
            title: 'Price in $app.currency',
            questions: [
              { label: '$t:welcome', type: 'short-text' },
              { label: 'Currency', type: 'single-choice', options: ['$app.currency', 'EUR'] },
            ],
          },
        ],
      }
    )
    expect(printed(throughYaml(form.title))).toBe('$t:welcome')
    expect(printed(throughYaml(form.pages[0]?.title ?? ''))).toBe('Price in $app.currency')
    expect(printed(throughYaml(form.questions[0]?.title ?? ''))).toBe('$t:welcome')
    expect(form.questions[1]?.choices?.map((choice) => printed(throughYaml(choice.label)))).toEqual(
      ['$app.currency', 'EUR']
    )
  })

  test('the columns are named from the words as written', () => {
    const escaped = planFormColumns(
      documentFormOf({
        ...file,
        steps: [{ questions: [{ label: 'Price in $app.currency', sourceType: 'short-text' }] }],
        definitionInferred: false,
      })
    )
    const plain = planFormColumns(
      documentFormOf({
        ...file,
        steps: [{ questions: [{ label: 'Price in app.currency', sourceType: 'short-text' }] }],
        definitionInferred: false,
      })
    )
    expect(escaped.map((column) => column.name)).toEqual(plain.map((column) => column.name))
  })
})

/**
 * A `{{` in a document's words is written with an invisible word joiner
 * between the braces: the form shows it as text, never fills it with an
 * answer, and the report lists each such text once.
 */
describe('documentFormOf, double braces', () => {
  const JOINER = String.fromCodePoint(0x20_60)
  const LABEL = 'Name {{first}}'
  const WRITTEN = `Name {${JOINER}{first}}`
  const REASON =
    'The label holds "{{", written with an invisible joiner between the braces so the form shows it as text and never fills it with an answer.'

  const fromMarkdown = (): CanonicalForm =>
    parseMarkdownForm({ fileName: 'kit.md', stem: 'kit' }, `${LABEL} [email]\n\nFirst [email]\n`)

  const fromAiAnswer = (): CanonicalForm =>
    aiDocumentFormOf(
      { fileName: 'kit.pdf', stem: 'kit' },
      {
        title: 'Kit',
        steps: [
          {
            questions: [
              { label: LABEL, type: 'short-text' },
              { label: 'First', type: 'short-text' },
            ],
          },
        ],
      }
    )

  for (const [source, read] of [
    ['a Markdown file', fromMarkdown],
    ['an AI answer', fromAiAnswer],
  ] as const) {
    test(`from ${source}, the label holds the joiner and quotes no answer`, () => {
      const form = read()
      const label = form.questions[0]?.title ?? ''
      expect(label).toBe(WRITTEN)
      expect(throughYaml(label)).toBe(WRITTEN)
      expect(recalledNames(label)).toEqual([])
      expect(recallPlainText(label, { first: 'Ada' })).toBe(WRITTEN)
    })

    test(`from ${source}, the written app validates and the report lists the label once`, () => {
      const plan = planForms([read()], { into: EMPTY_APP, maxFormId: 0 })
      expect(validateFormAnswerRecalls(plan.forms as never, plan.tables as never)).toBeUndefined()
      const listed = plan.unmapped.filter((item) => item.reason === REASON)
      expect(listed.map((item) => [item.source, item.kind])).toEqual([[LABEL, 'other']])
    })
  }

  test('a canonical note per distinct text, of kind other', () => {
    const form = documentFormOf({
      ...file,
      title: 'Hi {{name}}',
      steps: [
        {
          title: 'Hi {{name}}',
          questions: [
            { label: LABEL, sourceType: 'single-choice', options: ['{{a}}', 'b'] },
            { label: 'Intro', sourceType: 'section', text: 'See {{x}}' },
          ],
        },
      ],
      definitionInferred: false,
    })
    expect(form.skipped).toEqual([
      { source: 'Hi {{name}}', kind: 'other', reason: REASON },
      { source: LABEL, kind: 'other', reason: REASON },
      { source: '{{a}}', kind: 'other', reason: REASON },
      { source: 'See {{x}}', kind: 'other', reason: REASON },
    ])
    expect(form.title).toBe(`Hi {${JOINER}{name}}`)
    expect(form.pages[0]?.title).toBe(`Hi {${JOINER}{name}}`)
    expect(form.questions[0]?.choices?.map((choice) => choice.label)).toEqual([
      `{${JOINER}{a}}`,
      'b',
    ])
    expect(form.questions[1]?.description).toBe(`See {${JOINER}{x}}`)
  })

  test('a text without {{ is written unchanged and not listed', () => {
    const form = documentFormOf({
      ...file,
      steps: [{ questions: [{ label: 'Name {first}', sourceType: 'short-text' }] }],
      definitionInferred: false,
    })
    expect(form.questions[0]?.title).toBe('Name {first}')
    expect(form.skipped).toBeUndefined()
  })

  test('braces already joined in the source are left alone and not listed', () => {
    expect(joinedBraces(WRITTEN)).toBe(WRITTEN)
    expect(joinedBraces('{{{x}}}')).toBe(`{${JOINER}{${JOINER}{x}}}`)
    const form = documentFormOf({
      ...file,
      steps: [{ questions: [{ label: WRITTEN, sourceType: 'short-text' }] }],
      definitionInferred: false,
    })
    expect(form.questions[0]?.title).toBe(WRITTEN)
    expect(form.skipped).toBeUndefined()
  })
})
