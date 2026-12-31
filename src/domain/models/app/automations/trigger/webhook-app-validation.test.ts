/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateWebhookTriggersAgainstApp } from './webhook-app-validation'

const tables = [{ name: 'apps', fields: [{ name: 'secret', writeOnly: true }] }]

/** An app with one automation `name` whose only trigger is `trigger`. */
const appWith = (name: string, trigger: object, auth?: object) => {
  const app = {
    ...(auth === undefined ? {} : { auth }),
    tables,
    automations: [{ name, triggers: [{ type: 'webhook', ...trigger }] }],
  }
  return app
}

describe('validateWebhookTriggersAgainstApp', () => {
  test('a session webhook in an app without auth is reported first', () => {
    const app = appWith('pull', { auth: { type: 'session' }, revealWriteOnly: ['apps.secret'] })
    expect(validateWebhookTriggersAgainstApp(app)).toContain('requires auth configuration')
  })

  test('then a revealWriteOnly on a webhook that does not authenticate a machine', () => {
    const app = appWith('pull', { revealWriteOnly: ['apps.secret'] }, {})
    expect(validateWebhookTriggersAgainstApp(app)).toContain('revealWriteOnly')
  })

  test('then a projectKey naming a table the app does not have', () => {
    const app = appWith('ingest', { auth: { type: 'projectKey', table: 'projects' } })
    expect(validateWebhookTriggersAgainstApp(app)).toContain("table 'projects'")
  })

  test('accepts an app every rule accepts', () => {
    const app = appWith('pull', { auth: { type: 'bearer' }, revealWriteOnly: ['apps.secret'] }, {})
    expect(validateWebhookTriggersAgainstApp(app)).toBe(true)
  })
})
