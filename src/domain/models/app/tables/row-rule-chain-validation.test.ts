/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRowRuleChains } from './row-rule-chain-validation'

const appsTable = {
  name: 'apps',
  fields: [{ name: 'created_by', type: 'created-by' }],
}

const deploymentsRuledBy = (field: string) => ({
  name: 'deployments',
  fields: [{ name: 'app_ref', type: 'relationship', relatedTable: 'apps' }],
  rowLevelPermissions: {
    read: { when: { field, operator: 'eq' as const, value: '$currentUser.id' } },
  },
})

describe('validateRowRuleChains', () => {
  test('accepts a one-hop chain and a plain column', () => {
    expect(validateRowRuleChains([appsTable, deploymentsRuledBy('app_ref.created_by')])).toBe(
      undefined
    )
    expect(validateRowRuleChains([appsTable, deploymentsRuledBy('app_ref')])).toBeUndefined()
  })

  test('refuses a chain it cannot follow, naming the table, the chain and why', () => {
    const message = validateRowRuleChains([appsTable, deploymentsRuledBy('app_ref.owner')])
    expect(message).toContain('Table "deployments"')
    expect(message).toContain('"app_ref.owner"')
    expect(message).toContain('"owner" is not a column of "apps"')
  })
})

const projects = {
  name: 'projects',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'teams', type: 'relationship', relatedTable: 'teams', relationType: 'many-to-many' },
  ],
}
const briefsRuledBy = (field: string) => ({
  name: 'briefs',
  fields: [{ name: 'project', type: 'relationship', relatedTable: 'projects' }],
  rowLevelPermissions: {
    read: {
      when: { field, operator: 'contains' as const, value: '$currentUser.assignments.teams' },
    },
  },
})

describe('validateRowRuleChains — contains one relationship away', () => {
  test('accepts contains on a many-to-many column of the related table', () => {
    expect(validateRowRuleChains([projects, briefsRuledBy('project.teams')])).toBeUndefined()
  })

  test('refuses contains on a column of the related table that holds one value', () => {
    const message = validateRowRuleChains([projects, briefsRuledBy('project.name')])
    expect(message).toContain('Table "briefs"')
    expect(message).toContain('"project.name"')
    expect(message).toContain('use eq')
  })
})
