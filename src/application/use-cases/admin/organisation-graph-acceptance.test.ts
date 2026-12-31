/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { partitionAcceptedFindings, staleAcceptanceWarnings } from './organisation-graph-acceptance'
import { deriveFindings } from './organisation-graph-findings'
import { resourceTargets } from './organisation-graph-projection'
import type { App } from '@/domain/models/app'

const decision = (overrides: Record<string, unknown>): unknown => ({
  id: 'ADR-004',
  title: 'Prospects ask for a quote',
  status: 'accepted',
  date: '2026-11-20',
  deciders: ['Léa Fontaine'],
  context: 'c',
  decision: 'd',
  consequences: 'e',
  ...overrides,
})

/** A storefront: an open quote form, an open price list, and an open stock table. */
const storefront = (decisions: readonly unknown[]): App =>
  ({
    name: 'storefront',
    tables: [
      { id: 1, name: 'price-list', permissions: { read: 'authenticated' }, fields: [] },
      { id: 2, name: 'stock', permissions: { read: 'authenticated' }, fields: [] },
      {
        id: 3,
        name: 'notes',
        permissions: { read: 'authenticated' },
        rowLevelPermissions: {
          read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
        },
        fields: [],
      },
    ],
    forms: [{ id: 1, name: 'quote-request', path: '/quote', fields: [] }],
    decisions,
  }) as unknown as App

const findingsOf = (app: App) => deriveFindings(resourceTargets(app), [], [])

describe('open-rung-read and own rows', () => {
  test('When a read row rule names the current user Then the table raises no open read', () => {
    const subjects = findingsOf(storefront([]))
      .filter((finding) => finding.kind === 'open-rung-read')
      .map((finding) => finding.subjects[0])
    expect(subjects).toEqual(['price-list', 'stock'])
  })
})

describe('partitionAcceptedFindings', () => {
  test('When an accepted decision accepts two findings Then they are listed apart, naming it', () => {
    const app = storefront([
      decision({
        accepts: [
          { finding: 'public-write', form: 'quote-request' },
          { finding: 'open-rung-read', table: 'price-list' },
        ],
      }),
    ])
    const { findings, acceptedFindings } = partitionAcceptedFindings(app, findingsOf(app))
    expect(findings.map((finding) => finding.subjects[0])).toEqual(['stock'])
    expect(acceptedFindings.map((finding) => finding.acceptedBy)).toEqual([
      { decision: 'ADR-004', title: 'Prospects ask for a quote' },
      { decision: 'ADR-004', title: 'Prospects ask for a quote' },
    ])
  })

  test('When the accepting decision is superseded Then it accepts nothing', () => {
    const app = storefront([
      decision({ status: 'superseded', accepts: [{ finding: 'open-rung-read', table: 'stock' }] }),
    ])
    const { acceptedFindings } = partitionAcceptedFindings(app, findingsOf(app))
    expect(acceptedFindings).toEqual([])
  })

  test('When the kind matches but the resource kind differs Then nothing is accepted', () => {
    const app = storefront([decision({ accepts: [{ finding: 'open-rung-read', form: 'stock' }] })])
    const { acceptedFindings } = partitionAcceptedFindings(app, findingsOf(app))
    expect(acceptedFindings).toEqual([])
  })

  test('When two accepted decisions accept one finding Then the first declared is named', () => {
    const app = storefront([
      decision({ id: 'ADR-001', accepts: [{ finding: 'open-rung-read', table: 'stock' }] }),
      decision({ id: 'ADR-002', accepts: [{ finding: 'open-rung-read', table: 'stock' }] }),
    ])
    const { acceptedFindings } = partitionAcceptedFindings(app, findingsOf(app))
    expect(acceptedFindings.map((finding) => finding.acceptedBy.decision)).toEqual(['ADR-001'])
  })
})

describe('staleAcceptanceWarnings', () => {
  test('When an acceptance names a missing resource or an unraised finding Then each is warned once', () => {
    const app = storefront([
      decision({
        accepts: [
          { finding: 'public-write', form: 'quote-request' },
          { finding: 'public-write', form: 'brochure-request' },
          { finding: 'open-rung-read', table: 'notes' },
        ],
      }),
    ])
    expect(staleAcceptanceWarnings(app)).toEqual([
      'Decision ADR-004 accepts public-write on form "brochure-request", but this config raises no such finding: the form is not declared, or its permissions no longer cause it.',
      'Decision ADR-004 accepts open-rung-read on table "notes", but this config raises no such finding: the table is not declared, or its permissions no longer cause it.',
    ])
  })

  test('When the stale acceptance sits on a proposed decision Then nothing is warned', () => {
    const app = storefront([
      decision({ status: 'proposed', accepts: [{ finding: 'public-write', form: 'brochure' }] }),
    ])
    expect(staleAcceptanceWarnings(app)).toEqual([])
  })
})
