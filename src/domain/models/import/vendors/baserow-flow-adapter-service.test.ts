/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { planAutomations } from '../flow/mapper-service'
import {
  adaptBaserowAutomations,
  baserowExpression,
  isBaserowAutomation,
} from './baserow-flow-adapter-service'
import type { AutomationFlow } from '../flow/mapper-service'
import type { Json } from './baserow-field-service'

/** The real workspace export members the Baserow fixture folder pins. */
const SAMPLES = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  'scripts',
  'baselines',
  'import-sources',
  'baserow',
  '2.4.1',
  'samples',
  'export-zip-real'
)
const file = readdirSync(SAMPLES).find((name) => name.startsWith('automation__')) ?? ''
const AUTOMATION = JSON.parse(readFileSync(join(SAMPLES, file), 'utf-8')) as Json

const NAMES = {
  table: (id: string) => ({ '1271918': 'Companies', '1271919': 'Contacts' })[id],
  field: (_table: string, id: string) =>
    ({ '11693135': 'Name', '11693138': 'Name' })[id as '11693135'],
}

describe('adaptBaserowAutomations', () => {
  const [flow] = adaptBaserowAutomations([AUTOMATION], NAMES)

  test('reads the pinned workflow: a rows-created trigger on the table it names', () => {
    expect(isBaserowAutomation(AUTOMATION)).toBe(true)
    expect(flow).toMatchObject({
      tool: 'baserow',
      name: 'sovrium-fixture-onboarding',
      active: false,
      trigger: { kind: 'record', table: 'Contacts', events: ['create'] },
    })
  })

  test('reads the router as a branch whose default edge is the fallback', () => {
    const router = flow?.steps.find((step) => step.kind === 'branch')
    expect(router).toMatchObject({
      kind: 'branch',
      branches: [{ name: 'VIP' }, { name: 'Others' }],
    })
    expect(flow?.edges).toEqual([
      { from: 'trigger', to: '235552' },
      { from: '235552', to: '235560', branch: 'Others' },
      { from: '235552', to: '235556', branch: 'VIP' },
    ])
  })

  test('reads a create-row action by table and field name, its formula tokenised', () => {
    expect(flow?.steps.find((step) => step.id === '235556')).toMatchObject({
      kind: 'app-action',
      app: 'local_baserow_create_row',
      operation: 'local_baserow_upsert_row',
      inputs: {
        table: 'Companies',
        data: {
          Name: { source: "'VIP company'", tokens: [{ kind: 'text', value: 'VIP company' }] },
        },
      },
    })
  })

  test('maps to a disabled automation whose router and row actions are TODOs', () => {
    const plan = planAutomations([flow as AutomationFlow], {
      connection: () => undefined,
      table: (source) => (source === 'Contacts' ? 'contacts' : undefined),
    })
    expect(plan.automations[0]).toMatchObject({
      name: 'sovrium-fixture-onboarding',
      enabled: false,
      trigger: { type: 'record', table: 'contacts', events: ['create'] },
    })
    expect(plan.section.created[0]?.todos).toBe(3)
  })
})

describe('baserowExpression', () => {
  test('reads a quoted constant as text and keeps any other formula verbatim', () => {
    expect(baserowExpression({ formula: "'it\\'s'" })?.tokens).toEqual([
      { kind: 'text', value: "it's" },
    ])
    expect(baserowExpression({ formula: "get('previous_node.1.0')" })?.tokens).toEqual([
      { kind: 'unsupported', source: "get('previous_node.1.0')" },
    ])
    expect(baserowExpression({ formula: '' })).toBeUndefined()
  })
})
