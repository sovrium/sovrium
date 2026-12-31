/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { UNKEPT_VALUE } from '@/domain/models/app/automations/replaced-values-service'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import { startsFromUnkept, unkeptRefusal, VALUE_NOT_KEPT } from './unkept-values'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

const templates: TemplateRenderer = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

/** What a replay reads of the run it starts from: the password was not kept, the rest was. */
const context = {
  trigger: { data: { email: 'nora@coop.example', note: 'Nora *** Petit' } },
  steps: { choose: { password: UNKEPT_VALUE, login: 'nora' } },
  choose: { password: UNKEPT_VALUE, login: 'nora' },
}

const refusalOf = (type: string, props: Readonly<Record<string, unknown>>) =>
  unkeptRefusal({ holdsUnkept: true, templates }, { type, props }, context)

const PASSWORD = '{{steps.choose.password}}'

describe('a step that reads a value the history did not keep', () => {
  const refused: readonly (readonly [string, string, Readonly<Record<string, unknown>>])[] = [
    ['an email quoting it', 'email', { to: 'n@x.example', body: `Your password is ${PASSWORD}` }],
    ['a record holding it', 'record', { table: 'accounts', fields: { secret: PASSWORD } }],
    ['a request sending it', 'http', { url: 'https://x.example', body: { pass: PASSWORD } }],
    ['a header carrying it', 'http', { headers: { Authorization: `Bearer ${PASSWORD}` } }],
    ['an account opened with it', 'auth', { email: 'n@x.example', password: PASSWORD }],
    ['a script given it', 'code', { code: 'x', inputData: { pass: PASSWORD } }],
    ['a loop over it', 'loop', { items: [PASSWORD], actions: [] }],
  ]

  test.each(refused)('%s does not run', (_what, type, props) => {
    expect(refusalOf(type, props)).toBe(VALUE_NOT_KEPT)
  })

  test('a step that reads what was kept runs, three stars of its own included', () => {
    expect(
      refusalOf('email', { to: '{{trigger.data.email}}', body: '{{trigger.data.note}} ***' })
    ).toBeUndefined()
    expect(refusalOf('record', { fields: { login: '{{steps.choose.login}}' } })).toBeUndefined()
  })

  test('a container is asked for itself, not for the steps inside it', () => {
    const inside = [{ name: 'send', type: 'email', props: { body: PASSWORD } }]
    expect(refusalOf('loop', { items: [1, 2], actions: inside })).toBeUndefined()
    expect(refusalOf('path', { paths: [{ name: 'a', actions: inside }] })).toBeUndefined()
  })

  test('the text of a script is code: only its inputData is read from the run', () => {
    expect(refusalOf('code', { code: `return '${PASSWORD}'`, inputData: {} })).toBeUndefined()
  })
})

describe('startsFromUnkept', () => {
  test('tells the runs that hold such a value from every other', () => {
    expect(startsFromUnkept({ triggerData: { body: { p: UNKEPT_VALUE } } }, undefined)).toBe(true)
    expect(startsFromUnkept({ triggerData: {} }, { choose: { p: UNKEPT_VALUE } })).toBe(true)
    expect(startsFromUnkept({ triggerData: { body: { p: '***' } } }, { a: { b: 1 } })).toBe(false)
  })
})
