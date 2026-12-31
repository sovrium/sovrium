/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { fakeGh } from '../lib/fake-gh'
import { declaredLabels, loadTaxonomy, type Taxonomy } from '../lib/issue-taxonomy'
import {
  keptArchivedLabels,
  opArgs,
  planLabelSync,
  syncLabels,
  undeclaredLabels,
  type ExistingLabel,
} from './sync-labels'

const taxonomy = loadTaxonomy()
const declared: readonly ExistingLabel[] = declaredLabels(taxonomy)

describe('planLabelSync', () => {
  test('an empty repository gets every declared label created', () => {
    const plan = planLabelSync(taxonomy, [], { prune: false })
    expect(plan.every((op) => op.kind === 'create')).toBe(true)
    expect(plan).toHaveLength(declared.length)
  })

  test('a repository already in sync needs nothing', () => {
    expect(planLabelSync(taxonomy, declared, { prune: true })).toEqual([])
  })

  test('a legacy label with one target is renamed, so issues keep it', () => {
    const existing = declared.filter((l) => l.name !== 'feature:config-option')
    const plan = planLabelSync(
      taxonomy,
      [...existing, { name: 'config', color: 'ffffff', description: '' }],
      {
        prune: false,
      }
    )
    expect(plan).toEqual([expect.objectContaining({ kind: 'rename', from: 'config' })])
    expect(opArgs('o/r', plan[0]!)).toEqual(
      expect.arrayContaining(['edit', 'config', '--name', 'feature:config-option'])
    )
  })

  test('a changed colour is an edit; names compare case-insensitively', () => {
    const existing = declared.map((l) =>
      l.name === 'status:ready'
        ? { ...l, color: '000000' }
        : l.name === 'help wanted'
          ? { ...l, name: 'Help Wanted' }
          : l
    )
    const kinds = planLabelSync(taxonomy, existing, { prune: false }).map((op) => op.kind)
    expect(kinds).toEqual(['edit', 'edit'])
  })

  test('undeclared labels are deleted only under prune', () => {
    const existing = [...declared, { name: 'wontfix', color: 'ffffff', description: '' }]
    expect(planLabelSync(taxonomy, existing, { prune: false })).toEqual([])
    expect(undeclaredLabels(taxonomy, existing)).toEqual(['wontfix'])
    expect(planLabelSync(taxonomy, existing, { prune: true })).toEqual([
      { kind: 'delete', name: 'wontfix' },
    ])
  })
})

describe('syncLabels', () => {
  const routes = [
    [['label', 'list'], JSON.stringify([{ name: 'bug', color: 'd73a4a', description: '' }])],
  ] as const

  test('a dry run reads the label list and writes nothing', async () => {
    const fake = fakeGh(routes)
    const plan = await Effect.runPromise(
      syncLabels(fake.gh, taxonomy, { apply: false, prune: true })
    )
    expect(plan.length).toBeGreaterThan(40)
    expect(fake.calls).toHaveLength(1)
    expect(fake.writes()).toEqual([])
  })

  test('--apply performs every planned operation', async () => {
    const fake = fakeGh(routes)
    const plan = await Effect.runPromise(
      syncLabels(fake.gh, taxonomy, { apply: true, prune: true })
    )
    expect(fake.writes()).toHaveLength(plan.length)
    expect(fake.writes()).toContainEqual([
      'label',
      'delete',
      'bug',
      '--repo',
      'sovrium/sovrium',
      '--yes',
    ])
  })
})

describe('archived labels', () => {
  const archived: readonly ExistingLabel[] = [
    { name: 'old-process', color: 'aabbcc', description: '' },
    { name: 'old-process:stuck', color: '112233', description: 'Kept as history' },
  ]
  const withArchive: Taxonomy = { ...taxonomy, archived }

  test('a repository in sync plus its archived labels plans nothing, even under prune', async () => {
    const existing = [...declared, ...archived]
    const fake = fakeGh([[['label', 'list'], JSON.stringify(existing)]])
    const plan = await Effect.runPromise(
      syncLabels(fake.gh, withArchive, { apply: true, prune: true })
    )
    expect(plan).toEqual([])
    expect(fake.writes()).toEqual([])
    expect(undeclaredLabels(withArchive, existing)).toEqual([])
    expect(keptArchivedLabels(existing, archived)).toEqual(archived.map((l) => l.name))
  })

  test('an archived label is never edited, even when its colour differs', () => {
    const drifted = archived.map((l) => ({ ...l, color: '000000', description: 'z' }))
    expect(planLabelSync(withArchive, [...declared, ...drifted], { prune: true })).toEqual([])
  })

  test('a missing archived label is not recreated', () => {
    expect(planLabelSync(withArchive, declared, { prune: true })).toEqual([])
  })

  test('without the archive the same labels are undeclared and pruned', () => {
    const existing = [...declared, ...archived]
    expect(undeclaredLabels(taxonomy, existing)).toHaveLength(archived.length)
    expect(planLabelSync(taxonomy, existing, { prune: true }).map((op) => op.kind)).toEqual(
      archived.map(() => 'delete')
    )
  })
})
