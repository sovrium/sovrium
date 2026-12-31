/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  answersPreviewOf,
  groupSubmissionAnswers,
  type AnswerForm,
} from './form-submission-answers-service'

const words = {
  translate: (text: string) => (text === '$t:project' ? 'Project' : text),
  readableName: (name: string) => `~${name}`,
}

const quoteRequest: AnswerForm = {
  fieldGroups: [
    { label: 'Contact', fields: ['name', 'email'] },
    { label: '$t:project', fields: ['project_type', 'description'] },
  ],
  fields: [
    { kind: 'standalone', name: 'name', label: 'Name' },
    { kind: 'standalone', name: 'email', label: 'Email' },
    {
      kind: 'standalone',
      name: 'project_type',
      label: 'Project type',
      options: [{ value: 'dressing', label: 'Walk-in wardrobe' }],
    },
    { kind: 'standalone', name: 'description', label: 'Describe your project' },
  ],
}

describe('groupSubmissionAnswers', () => {
  test('answers sit in the form’s sections, in order, under their questions’ labels', () => {
    const answers = groupSubmissionAnswers(
      quoteRequest,
      { email: 'a@b.c', name: 'Garnier', description: 'Under the eaves', project_type: 'dressing' },
      words
    )
    expect(answers).toEqual({
      Contact: { Name: 'Garnier', Email: 'a@b.c' },
      Project: { 'Project type': 'Walk-in wardrobe', 'Describe your project': 'Under the eaves' },
    })
    expect(Object.keys(answers)).toEqual(['Contact', 'Project'])
    expect(Object.keys(answers['Project'] as object)).toEqual([
      'Project type',
      'Describe your project',
    ])
  })

  test('a section holding no answer is left out', () => {
    expect(groupSubmissionAnswers(quoteRequest, { name: 'Garnier' }, words)).toEqual({
      Contact: { Name: 'Garnier' },
    })
  })

  test('a form without sections reads flat, an unlabelled question by its readable name', () => {
    const form: AnswerForm = {
      fields: [
        { kind: 'table-field', column: 'due_date' },
        { kind: 'section' },
        { kind: 'standalone', name: 'tags', label: 'Tags' },
      ],
    }
    expect(
      groupSubmissionAnswers(form, { due_date: '2026-10-17', tags: ['a', 'b'] }, words)
    ).toEqual({ '~due_date': '2026-10-17', Tags: 'a, b' })
  })

  test('what the person wrote is shown as written, a file by its name', () => {
    const form: AnswerForm = {
      fields: [
        { kind: 'standalone', name: 'note', label: 'Note' },
        { kind: 'standalone', name: 'plan', label: 'Plan' },
      ],
    }
    expect(
      groupSubmissionAnswers(
        form,
        { note: '$t:project', plan: { name: 'plan.pdf', url: '/x' } },
        words
      )
    ).toEqual({ Note: '$t:project', Plan: 'plan.pdf' })
  })

  test('an answer no section lists comes first, before the sections', () => {
    const form: AnswerForm = {
      fieldGroups: [{ label: 'Contact', fields: ['name'] }],
      fields: [
        { kind: 'standalone', name: 'name', label: 'Name' },
        { kind: 'standalone', name: 'consent', label: 'Consent' },
      ],
    }
    const answers = groupSubmissionAnswers(form, { name: 'G', consent: true }, words)
    expect(Object.keys(answers)).toEqual(['Consent', 'Contact'])
  })
})

describe('answersPreviewOf', () => {
  const contact: AnswerForm = {
    fields: [
      { kind: 'section', label: 'About you' },
      { kind: 'table-field', column: 'name', label: 'Your name' },
      { kind: 'table-field', column: 'email' },
      { kind: 'table-field', column: 'message', label: 'Message' },
      { kind: 'table-field', column: 'phone', label: 'Phone' },
    ],
  }

  test('a masked preview names the first three questions and none of the answers', () => {
    expect(answersPreviewOf(contact, undefined, words)).toBe(
      'Your name: ••• · ~email: ••• · Message: •••'
    )
  })

  test('a revealed preview reads the answers, each cut to 40 characters', () => {
    const message = 'Our invoice for March shows the wrong VAT number and the wrong address.'
    expect(
      answersPreviewOf(
        contact,
        { name: 'Tomás', email: 't@r.example', message, phone: '01' },
        words
      )
    ).toBe(`Your name: Tomás · ~email: t@r.example · Message: ${message.slice(0, 40)}…`)
  })

  test('an unanswered question reads empty, and a form asking nothing has no preview', () => {
    expect(answersPreviewOf(contact, { name: 'Inès' }, words)).toBe(
      'Your name: Inès · ~email:  · Message: '
    )
    expect(answersPreviewOf({ fields: [{ kind: 'section' }] }, {}, words)).toBeUndefined()
  })
})
