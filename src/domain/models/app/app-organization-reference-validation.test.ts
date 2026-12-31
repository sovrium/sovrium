/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOrganizationReferences } from './app-organization-reference-validation'
import type { App } from './app'

const customers = { organizations: {} }

/** One app per place a role list stands, each naming `entry` there. */
const placements = (entry: string): Readonly<Record<string, object>> => ({
  'table "payments"': { tables: [{ name: 'payments', permissions: { read: [entry] } }] },
  'table field': {
    tables: [{ name: 'payments', permissions: { fields: [{ field: 'iban', read: [entry] }] } }],
  },
  'view "open"': {
    tables: [{ name: 'payments', views: [{ name: 'open', permissions: { read: [entry] } }] }],
  },
  'bucket "files"': { buckets: [{ name: 'files', permissions: { upload: [entry] } }] },
  'page "billing"': { pages: [{ name: 'billing', access: { require: [entry] } }] },
  'component of page': {
    pages: [
      {
        name: 'billing',
        components: [
          { type: 'stack', children: [{ type: 'text', visibility: { roles: [entry] } }] },
        ],
      },
    ],
  },
  'form "close"': { forms: [{ name: 'close', access: { require: [entry] } }] },
  'automation "pay"': {
    automations: [{ name: 'pay', triggers: [{ type: 'manual', requiredRole: entry }] }],
  },
  'automation "call"': {
    automations: [
      {
        name: 'call',
        triggers: [{ type: 'webhook', auth: { type: 'session', requiredRole: entry } }],
      },
    ],
  },
  'agent "helper"': { agents: [{ name: 'helper', permissions: { trigger: [entry] } }] },
})

const judge = (part: object, auth: object): readonly string[] =>
  validateOrganizationReferences({ name: 'cloud', auth, ...part } as unknown as App)

describe('validateOrganizationReferences', () => {
  for (const [place, part] of Object.entries(placements('organization:owner'))) {
    test(`accepts organization:owner in ${place}, and refuses it without auth.organizations`, () => {
      expect(judge(part, customers)).toEqual([])
      expect(judge(part, {})).toHaveLength(1)
      expect(judge(part, {})[0]).toContain('declares no auth.organizations')
    })
  }

  test('refuses any other role inside an organisation, wherever it stands', () => {
    for (const part of Object.values(placements('organization:admin'))) {
      expect(judge(part, customers)[0]).toContain('no role inside an organisation')
    }
  })

  test('leaves app roles, groups and ordinary text alone', () => {
    const part = {
      tables: [{ name: 'payments', permissions: { read: ['admin', 'group:finance'] } }],
      pages: [
        { name: 'home', access: 'all', components: [{ type: 'text', content: 'organization:x' }] },
      ],
    }
    expect(judge(part, {})).toEqual([])
  })
})
