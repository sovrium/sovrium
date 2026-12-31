/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shapeForm, type FormFacts } from './explore-dom'

const control = (selector: string, visible = true, disabled = false) => ({
  selector,
  visible,
  disabled,
})

const field = (selector: string, type: string, visible = true, disabled = false) => ({
  tag: 'input' as const,
  type,
  required: false,
  ...control(selector, visible, disabled),
})

describe('shapeForm', () => {
  test('an autosave form: its hidden, disabled submit is neither pressed nor filled', () => {
    const facts: FormFacts = {
      key: 'Change the console language',
      selector: 'form',
      endpoint: '/api/auth/update-user',
      submits: [control('form > input', false, true)],
      fields: [
        { tag: 'select', required: false, options: ['en', 'fr'], ...control('form select') },
        field('form > input', 'submit', false, true),
      ],
    }
    const form = shapeForm(facts)
    expect(form.submit).toBeUndefined()
    expect(form.autosave).toBe(true)
    expect(form.fields.map((f) => f.selector)).toEqual(['form select'])
    expect(form.fields[0]).not.toHaveProperty('visible')
  })

  test('the first visible, enabled submit is the one pressed', () => {
    const form = shapeForm({
      key: 'f',
      selector: 'form',
      submits: [control('#hidden', false), control('#off', true, true), control('#go')],
      fields: [field('#name', 'text'), field('#gone', 'text', true, true)],
    })
    expect(form.submit).toBe('#go')
    expect(form.autosave).toBeUndefined()
    expect(form.fields.map((f) => f.selector)).toEqual(['#name'])
  })

  test('a form with no submit control at all is pressed with Enter, not autosave', () => {
    const form = shapeForm({
      key: 'f',
      selector: 'form',
      submits: [],
      fields: [field('#q', 'search')],
    })
    expect(form.submit).toBeUndefined()
    expect(form.autosave).toBeUndefined()
  })
})
