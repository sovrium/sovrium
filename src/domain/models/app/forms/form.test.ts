/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormSchema, FormsSchema } from '.'

describe('FormSchema', () => {
  test('accepts minimal valid form', () => {
    const result = Schema.decodeSync(FormSchema)({
      id: 1,
      name: 'contact',
      title: 'Contact Sales',
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field', column: 'email' }],
    })
    expect(result.name).toBe('contact')
    expect(result.fields.length).toBe(1)
  })

  test('accepts full form with optional properties', () => {
    const result = Schema.decodeSync(FormSchema)({
      id: 2,
      name: 'support',
      title: 'Support Request',
      description: 'Tell us what is wrong.',
      path: '/support',
      submitTo: { table: 'support_tickets' },
      layout: 'multi-step',
      fields: [
        { kind: 'table-field', column: 'subject' },
        { kind: 'table-field', column: 'body' },
        { kind: 'table-field', column: 'email' },
      ],
      steps: [
        { id: 'identify', fields: ['email'] },
        { id: 'describe', fields: ['subject', 'body'] },
      ],
      access: { require: 'all' },
      availability: { maxSubmissions: 1000 },
      onSuccess: { type: 'redirect', url: '/thanks' },
    })
    expect(result.layout).toBe('multi-step')
    expect(result.steps?.length).toBe(2)
  })

  test("accepts the page form's labelPlacement and stickyActions, and refuses an unknown placement", () => {
    const base = {
      id: 1,
      name: 'client-intake',
      title: 'New client',
      submitTo: { table: 'clients' },
      fields: [{ kind: 'table-field', column: 'email' }],
    }
    const result = Schema.decodeUnknownSync(FormSchema)({
      ...base,
      labelPlacement: 'side',
      stickyActions: true,
    })
    expect(result.labelPlacement).toBe('side')
    expect(result.stickyActions).toBe(true)
    expect(() => Schema.decodeUnknownSync(FormSchema)({ ...base, labelPlacement: 'left' })).toThrow(
      'labelPlacement'
    )
  })

  test('rejects form without id', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormSchema)({
        name: 'contact',
        title: 'Contact',
        submitTo: { table: 'leads' },
        fields: [{ kind: 'table-field', column: 'email' }],
      })
    ).toThrow()
  })

  test('rejects form with non-positive id', () => {
    expect(() =>
      Schema.decodeSync(FormSchema)({
        id: 0,
        name: 'contact',
        title: 'Contact',
        submitTo: { table: 'leads' },
        fields: [{ kind: 'table-field', column: 'email' }],
      })
    ).toThrow()
  })

  test('rejects form with empty fields array', () => {
    expect(() =>
      Schema.decodeSync(FormSchema)({
        id: 1,
        name: 'contact',
        title: 'Contact',
        submitTo: { table: 'leads' },
        fields: [],
      })
    ).toThrow()
  })

  test('rejects form with empty title', () => {
    expect(() =>
      Schema.decodeSync(FormSchema)({
        id: 1,
        name: 'contact',
        title: '',
        submitTo: { table: 'leads' },
        fields: [{ kind: 'table-field', column: 'email' }],
      })
    ).toThrow()
  })

  test('rejects form with submitTo that has no destinations', () => {
    expect(() =>
      Schema.decodeSync(FormSchema)({
        id: 1,
        name: 'contact',
        title: 'Contact',
        submitTo: { storeSubmission: false },
        fields: [{ kind: 'table-field', column: 'email' }],
      })
    ).toThrow(/at least one of: table, automation, storeSubmission/)
  })
})

describe('FormsSchema', () => {
  test('accepts non-empty forms array', () => {
    const result = Schema.decodeSync(FormsSchema)([
      {
        id: 1,
        name: 'contact',
        title: 'Contact',
        submitTo: { table: 'leads' },
        fields: [{ kind: 'table-field', column: 'email' }],
      },
    ])
    expect(result.length).toBe(1)
  })

  test('rejects empty forms array', () => {
    expect(() => Schema.decodeSync(FormsSchema)([])).toThrow()
  })
})

describe('FormSchema onSuccess pairings', () => {
  const base = {
    id: 3,
    name: 'add-task',
    title: 'Add a task',
    submitTo: { table: 'tasks' },
    fields: [{ kind: 'table-field', column: 'title' }],
  }

  test('should refuse close: true beside a successPage, naming the form', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormSchema)({
        ...base,
        onSuccess: { type: 'successPage', title: 'Thanks', close: true },
      })
    ).toThrow(/Form "add-task": .*'close: true' and type 'successPage'/)
  })

  test('should refuse a reset message beside a toast', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormSchema)({
        ...base,
        onSuccess: { type: 'reset', message: 'Cleared', toast: { message: 'Task added' } },
      })
    ).toThrow(/reset 'message' and a 'toast'/)
  })

  test('should accept a reset that stays open and confirms with a toast', () => {
    const result = Schema.decodeUnknownSync(FormSchema)({
      ...base,
      onSuccess: { type: 'reset', close: false, toast: { message: 'Task added' } },
    })
    expect(result.onSuccess?.close).toBe(false)
  })
})

describe('FormSchema: settings on one side of the public line', () => {
  const base = {
    id: 1,
    name: 'customer-survey',
    title: 'Customer survey',
    submitTo: { table: 'answers' },
    fields: [{ kind: 'table-field' as const, column: 'email' }],
  }

  test('accepts an embeddable public form', () => {
    expect(
      Schema.decodeSync(FormSchema)({ ...base, embed: { enabled: true } }).embed?.enabled
    ).toBe(true)
  })

  test('refuses embed on a form that asks for a sign-in or a password', () => {
    expect(() =>
      Schema.decodeSync(FormSchema)({
        ...base,
        embed: { enabled: true },
        access: { require: 'authenticated' },
      })
    ).toThrow(/embed\.enabled needs a form everyone may answer/)
    expect(() =>
      Schema.decodeSync(FormSchema)({
        ...base,
        embed: { enabled: true },
        access: { require: 'all', password: '$env.SURVEY_PASSWORD' },
      })
    ).toThrow(/embed\.enabled needs a form everyone may answer/)
  })

  test('accepts one response per account on a form that asks for a sign-in', () => {
    const decoded = Schema.decodeSync(FormSchema)({
      ...base,
      access: { require: 'authenticated' },
      availability: { oneResponsePer: 'account' },
    })
    expect(decoded.availability?.oneResponsePer).toBe('account')
  })

  test('refuses one response per account on a public form, and accepts per browser there', () => {
    expect(() =>
      Schema.decodeSync(FormSchema)({ ...base, availability: { oneResponsePer: 'account' } })
    ).toThrow(/oneResponsePer "account" needs access\.require/)
    expect(
      Schema.decodeSync(FormSchema)({ ...base, availability: { oneResponsePer: 'browser' } })
        .availability?.oneResponsePer
    ).toBe('browser')
  })

  test('refuses autosave on a public form, and accepts it behind a sign-in', () => {
    expect(() =>
      Schema.decodeSync(FormSchema)({
        ...base,
        saveAndResume: { enabled: true, autosave: true },
      })
    ).toThrow(/saveAndResume\.autosave needs access\.require/)
    expect(
      Schema.decodeSync(FormSchema)({
        ...base,
        access: { require: ['member'] },
        saveAndResume: { enabled: true, autosave: true },
      }).saveAndResume?.autosave
    ).toBe(true)
  })

  test('accepts a sharing card under meta', () => {
    expect(
      Schema.decodeSync(FormSchema)({ ...base, meta: { image: '/survey.png', noindex: true } }).meta
        ?.noindex
    ).toBe(true)
  })
})

describe('FormSchema settings keys of the forms-settings slices', () => {
  test('accepts a review page, an email question, a draft and a time limit', () => {
    const form = Schema.decodeSync(FormSchema)({
      id: 1,
      name: 'grant-application',
      title: 'Grant application',
      layout: 'multi-step',
      submitTo: { table: 'applications' },
      review: { enabled: true, title: 'Check your application' },
      emailQuestion: { enabled: true },
      availability: { draft: true, timeLimit: '30m' },
      steps: [{ id: 'about', fields: ['category'] }],
      fields: [{ kind: 'table-field', column: 'category' }],
    })
    expect(form.review?.enabled).toBe(true)
    expect(form.emailQuestion?.enabled).toBe(true)
    expect(form.availability?.draft).toBe(true)
    expect(form.availability?.timeLimit).toBe('30m')
  })
})
