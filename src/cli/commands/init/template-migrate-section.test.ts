/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { migrateEntries, migrateSections } from './template-migrate-section'

const ACME = { tool: 'Acme', fetch: 'acme:<id>', steps: ['Export a token'], notes: 'Views too.\n' }
const BOLT = { tool: 'Bolt', steps: ['Save the file'] }

describe('migrateEntries', () => {
  test('gives a list whichever form was written, and nothing without a block', () => {
    expect(migrateEntries(undefined)).toEqual([])
    expect(migrateEntries(ACME)).toEqual([ACME])
    expect(migrateEntries([ACME, BOLT])).toEqual([ACME, BOLT])
  })
})

describe('migrateSections', () => {
  test('renders nothing without a migrate block', () => {
    expect(migrateSections({})).toEqual([])
  })

  test('numbers the steps in order, then the notes, then the one-command start', () => {
    const sections = migrateSections({
      migrate: {
        tool: 'Acme',
        fetch: 'acme:<id>',
        steps: ['Export a token', 'Run `sovrium import fetch acme:<id>`'],
        notes: 'Views are reported.\nScripts too.\n',
      },
    })
    expect(sections).toEqual([
      {
        heading: 'Coming from Acme',
        body: [
          '1. Export a token',
          '2. Run `sovrium import fetch acme:<id>`',
          '',
          'Views are reported.',
          'Scripts too.',
          '',
          'To start from nothing in one command: `sovrium init <dir> --from acme:<id>`',
          '',
        ].join('\n'),
      },
    ])
  })

  test('indents a multi-line step under its number and omits absent parts', () => {
    const [section] = migrateSections({
      migrate: { tool: 'Acme', steps: ['First line\nsecond'] },
    })
    expect(section?.body).toBe('1. First line\n   second\n')
  })

  test('renders one section per tool in the order of the list, each complete on its own', () => {
    expect(migrateSections({ migrate: [BOLT, ACME] })).toEqual([
      { heading: 'Coming from Bolt', body: '1. Save the file\n' },
      {
        heading: 'Coming from Acme',
        body: '1. Export a token\n\nViews too.\n\nTo start from nothing in one command: `sovrium init <dir> --from acme:<id>`\n',
      },
    ])
  })
})
