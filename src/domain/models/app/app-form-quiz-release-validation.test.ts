/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormQuizReleases } from './app-form-quiz-release-validation'
import type { App } from './app'

const appWith = (
  table: Record<string, unknown>,
  release: Record<string, unknown> = { when: 'submit' }
) =>
  ({
    name: 'quiz-app',
    tables: [
      {
        id: 1,
        name: 'checks',
        fields: [
          { id: 1, name: 'exit', type: 'single-select', options: ['stairs', 'lift'] },
          { id: 2, name: 'score', type: 'integer' },
          { id: 3, name: 'note', type: 'long-text' },
        ],
        ...table,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'check',
        submitTo: { table: 'checks' },
        fields: [{ kind: 'table-field', column: 'exit' }],
        quiz: {
          questions: [{ name: 'exit', correct: 'stairs' }],
          scoreColumn: 'score',
          release,
        },
      },
    ],
  }) as unknown as App

describe('validateFormQuizReleases', () => {
  test('accepts a released quiz on a table without permissions', () => {
    expect(validateFormQuizReleases(appWith({}))).toEqual([])
  })

  test('refuses a shown column only some of the form’s visitors may read', () => {
    const refusals = validateFormQuizReleases(
      appWith({
        permissions: { read: 'all', fields: [{ field: 'score', read: ['admin'] }] },
      })
    )
    expect(refusals[0]).toMatch(/Form "check"[\s\S]*"score"/)
  })

  test('refuses a table read row by row', () => {
    const refusals = validateFormQuizReleases(
      appWith({ rowLevelPermissions: { read: { rule: 'own' } } })
    )
    expect(refusals[0]).toMatch(/row by row/)
  })

  test('judges nothing on a quiz that is not released', () => {
    const app = appWith({ permissions: { read: ['admin'] } })
    const unreleased = {
      ...app,
      forms: app.forms?.map((entry) => ({ ...entry, quiz: { questions: [] } })),
    } as unknown as App
    expect(validateFormQuizReleases(unreleased)).toEqual([])
  })
})

/** The released quiz with explanations read from a `notes` table shaped by `notes`. */
const withNotes = (notes: Record<string, unknown>) => {
  const app = appWith({}) as unknown as {
    readonly tables: readonly Record<string, unknown>[]
    readonly forms: readonly Record<string, unknown>[]
  }
  const form = app.forms[0] as { readonly quiz: Record<string, unknown> }
  return {
    ...app,
    tables: [
      ...app.tables,
      {
        id: 2,
        name: 'notes',
        fields: [
          { id: 1, name: 'question', type: 'single-line-text' },
          { id: 2, name: 'text', type: 'long-text' },
          { id: 3, name: 'kept', type: 'checkbox' },
        ],
        ...notes,
      },
    ],
    forms: [
      {
        ...form,
        quiz: {
          ...form.quiz,
          explanations: {
            table: 'notes',
            questionColumn: 'question',
            textColumn: 'text',
            keptColumn: 'kept',
          },
        },
      },
    ],
  } as unknown as App
}

describe('validateFormQuizReleases: explanations', () => {
  test('accepts explanations read from a table without permissions, and from one everyone reads', () => {
    expect(validateFormQuizReleases(withNotes({}))).toEqual([])
    expect(
      validateFormQuizReleases(
        withNotes({
          permissions: {
            read: 'all',
            fields: ['question', 'text', 'kept'].map((field) => ({ field, read: 'all' })),
          },
        })
      )
    ).toEqual([])
  })

  test('refuses a write-only explanation column', () => {
    expect(
      validateFormQuizReleases(
        withNotes({
          fields: [
            { id: 1, name: 'question', type: 'single-line-text' },
            { id: 2, name: 'text', type: 'long-text', writeOnly: true },
            { id: 3, name: 'kept', type: 'checkbox' },
          ],
        })
      )
    ).toEqual([
      "Form 'check': quiz.explanations.textColumn 'text' is write-only or masked, so the respondents of the form could not read it",
    ])
  })

  test('accepts an explanations table only admins read: keeping a row publishes it', () => {
    expect(validateFormQuizReleases(withNotes({ permissions: { read: ['admin'] } }))).toEqual([])
  })

  test('refuses an explanations table read row by row', () => {
    expect(
      validateFormQuizReleases(
        withNotes({
          rowLevelPermissions: { read: { field: 'owner', operator: 'eq', value: '$currentUser' } },
        })
      )[0]
    ).toMatch(/quiz\.explanations\.table 'notes' is read row by row/)
  })
})
