/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from './app'
import { validateGrantActions } from './grant-action-validation'

const grantStep = (operator: string, props: Readonly<Record<string, string>>) => ({
  name: 'openTheProject',
  type: 'auth',
  operator,
  props: { userId: '{{trigger.data.userId}}', recordId: '{{trigger.data.id}}', ...props },
})

const app = (step: ReturnType<typeof grantStep>, where: 'automation' | 'template' = 'automation') =>
  Schema.decodeSync(AppSchema)({
    name: 'portal',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'client' }],
      scopeTables: ['projects'],
    },
    tables: [
      { id: 1, name: 'projects', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
      { id: 2, name: 'invoices', fields: [{ id: 1, name: 'number', type: 'single-line-text' }] },
    ],
    ...(where === 'template'
      ? { actions: [{ name: 'open-project', action: step }] }
      : {
          automations: [
            {
              name: 'grant-project',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [step],
            },
          ],
        }),
  })

describe('validateGrantActions', () => {
  test('accepts a declared scope table and role, and any templated value', () => {
    expect(
      validateGrantActions(app(grantStep('grantAccess', { table: 'projects', role: 'client' })))
    ).toEqual([])
    expect(
      validateGrantActions(
        app(grantStep('grantAccess', { table: '{{trigger.data.t}}', role: '{{trigger.data.r}}' }))
      )
    ).toEqual([])
  })

  test('refuses a literal table auth.scopeTables does not list, naming the automation and step', () => {
    const [message] = validateGrantActions(app(grantStep('revokeAccess', { table: 'invoices' })))
    expect(message).toContain('automation "grant-project", step "openTheProject"')
    expect(message).toContain('auth.revokeAccess table')
    expect(message).toContain("'invoices' is not declared in auth.scopeTables")
  })

  test('refuses a literal role auth.roles does not declare', () => {
    const messages = validateGrantActions(
      app(grantStep('listGrantees', { table: 'projects', role: 'partner' }))
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain("'partner' is not declared in auth.roles")
  })

  test('refuses a literal role on revokeAccess, and accepts a declared or templated one', () => {
    const [message] = validateGrantActions(
      app(grantStep('revokeAccess', { table: 'projects', role: 'partner' }))
    )
    expect(message).toContain('auth.revokeAccess role')
    expect(message).toContain("'partner' is not declared in auth.roles")
    for (const role of ['client', '{{trigger.data.role}}']) {
      expect(
        validateGrantActions(app(grantStep('revokeAccess', { table: 'projects', role })))
      ).toEqual([])
    }
  })

  test('walks reusable action templates', () => {
    const [message] = validateGrantActions(
      app(grantStep('grantAccess', { table: 'invoices', role: 'client' }), 'template')
    )
    expect(message).toContain('action template "open-project"')
  })
})
