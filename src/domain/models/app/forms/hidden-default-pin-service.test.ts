/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  acceptsAnyValue,
  classifyScalarSource,
  defaultPinnedFieldsOf,
  formOwnSourcesOf,
  submittedScalarOf,
} from './hidden-default-pin-service'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const leads = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'email', type: 'email' },
    { id: 2, name: 'lead_source', type: 'single-line-text' },
    { id: 3, name: 'owner', type: 'user' },
    { id: 4, name: 'opted_in', type: 'checkbox' },
  ],
}

const signup = {
  id: 1,
  name: 'signup',
  title: 'Get the newsletter',
  submitTo: { table: 'leads' },
  prefill: { lead_source: '$query.src', referrer: 'partner' },
  fields: [
    { kind: 'table-field', column: 'email', defaultValue: 'nobody@example.com' },
    { kind: 'table-field', column: 'lead_source', hidden: true, defaultValue: 'direct' },
    { kind: 'table-field', column: 'owner', hidden: true, defaultValue: 'user-1' },
    { kind: 'table-field', column: 'opted_in', hidden: true, defaultValue: true },
    { kind: 'standalone', name: 'referrer', hidden: true, defaultValue: 'none' },
    { kind: 'standalone', name: 'stamp', hidden: true, defaultValue: '$now' },
    { kind: 'standalone', name: 'utm', hidden: true, defaultValue: '$query.utm' },
    { kind: 'standalone', name: 'project', hidden: true, defaultValue: { lookup: {} } },
  ],
} as unknown as Form

const app = { name: 'newsletter', tables: [leads], forms: [signup] } as unknown as App

describe('defaultPinnedFieldsOf', () => {
  test('lists hidden scalar defaults by their submitted key, never a link, a visible field or a lookup', () => {
    expect(defaultPinnedFieldsOf(app, signup).map((field) => field.key)).toEqual([
      'lead_source',
      'opted_in',
      'referrer',
      'stamp',
      'utm',
    ])
  })

  test('puts the form prefill before the default it falls back to', () => {
    const [source, optedIn, referrer] = defaultPinnedFieldsOf(app, signup)
    expect(source?.formSources).toEqual([
      { kind: 'query' },
      { kind: 'literal', values: ['direct'] },
    ])
    expect(optedIn?.formSources).toEqual([{ kind: 'literal', values: ['true'] }])
    expect(referrer?.formSources).toEqual([
      { kind: 'literal', values: ['partner'] },
      { kind: 'literal', values: ['none'] },
    ])
  })

  test('lets the defaults overlay resolve a token default rather than trusting it', () => {
    const fields = defaultPinnedFieldsOf(app, signup)
    expect(fields.find((field) => field.key === 'stamp')?.formSources).toEqual([{ kind: 'none' }])
    expect(fields.find((field) => field.key === 'utm')?.formSources).toEqual([{ kind: 'none' }])
  })
})

describe('formOwnSourcesOf', () => {
  test('adds a token default as the source it reads, so a $query default is seen', () => {
    expect(acceptsAnyValue(formOwnSourcesOf(app, signup, 'utm') ?? [])).toBe(true)
    expect(acceptsAnyValue(formOwnSourcesOf(app, signup, 'referrer') ?? [])).toBe(false)
    expect(acceptsAnyValue(formOwnSourcesOf(app, signup, 'lead_source') ?? [])).toBe(true)
  })

  test('answers nothing for a field that is not a hidden field with a default', () => {
    expect(formOwnSourcesOf(app, signup, 'email')).toBeUndefined()
    expect(formOwnSourcesOf(app, signup, 'owner')).toBeUndefined()
  })
})

describe('classifyScalarSource', () => {
  test('reads a boolean as the text it renders as, and anything else as a link source would', () => {
    expect(classifyScalarSource(false)).toEqual({ kind: 'literal', values: ['false'] })
    expect(classifyScalarSource('$parent.campaign')).toEqual({ kind: 'record', column: 'campaign' })
    expect(classifyScalarSource('$query.src')).toEqual({ kind: 'query' })
  })
})

describe('submittedScalarOf', () => {
  test('compares a scalar as text and drops an empty value, a list or an object', () => {
    expect(submittedScalarOf('campaign-x')).toBe('campaign-x')
    expect(submittedScalarOf(3)).toBe('3')
    expect(submittedScalarOf(true)).toBe('true')
    expect(submittedScalarOf('')).toBeUndefined()
    expect(submittedScalarOf(['a'])).toBeUndefined()
    expect(submittedScalarOf({ id: 1 })).toBeUndefined()
    expect(submittedScalarOf(null)).toBeUndefined()
  })
})

describe('acceptsAnyValue', () => {
  test('is true only when a source reads the query string or the page address', () => {
    expect(acceptsAnyValue([{ kind: 'query' }, { kind: 'none' }])).toBe(true)
    expect(acceptsAnyValue([{ kind: 'param' }])).toBe(true)
    expect(acceptsAnyValue([{ kind: 'literal', values: ['x'] }])).toBe(false)
    expect(acceptsAnyValue([{ kind: 'record', column: 'id' }])).toBe(false)
  })
})
