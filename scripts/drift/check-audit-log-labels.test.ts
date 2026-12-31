/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  evaluateLabelDrift,
  findLabelDrift,
  readLabelInputs,
  readMirrors,
  runAuditLogLabels,
  unknownLabelKeys,
  type LabelInputs,
  type Mirror,
} from './check-audit-log-labels'

const tables = {
  en: { 'k.a': 'A', 'k.b': 'B', 'k.user': 'Account', 'k.api': 'API', 'k.ok': 'OK' },
  fr: { 'k.a': 'A', 'k.b': 'B', 'k.user': 'Compte', 'k.api': 'API', 'k.ok': 'OK' },
}

const mirror = (
  domain: Mirror['domain'],
  where: string,
  labels: Record<string, string>
): Mirror => ({
  domain,
  where,
  labels,
})

/** A small, fully labelled tree; each test breaks one thing in it. */
const healthy = (overrides: Partial<LabelInputs> = {}): LabelInputs => ({
  domains: { action: ['a', 'b'], resource: ['user'], transport: ['api'], result: ['ok'] },
  mirrors: [
    mirror('action', 'the Action column', { a: '$t:k.a', b: '$t:k.b' }),
    mirror('action', 'the action filter', { a: '$t:k.a', b: '$t:k.b' }),
    mirror('resource', 'the Resource column', { user: '$t:k.user' }),
    mirror('resource', 'the resource filter', { user: '$t:k.user' }),
    mirror('transport', 'the Transport column', { api: '$t:k.api' }),
    mirror('result', 'the Result column', { ok: '$t:k.ok' }),
  ],
  ...tables,
  ...overrides,
})

const messages = (inputs: LabelInputs): readonly string[] =>
  findLabelDrift(inputs).map((f) => f.message)

describe('Audit Log Label Drift', () => {
  test(
    "green on the tree: every catalogued action is labelled on main's console",
    () => {
      expect(runAuditLogLabels().ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'reads the seven label maps of the real page, none of them empty',
    () => {
      const inputs = readLabelInputs()
      expect(inputs.mirrors.map((m) => m.domain)).toEqual([
        'action',
        'action',
        'resource',
        'resource',
        'transport',
        'transport',
        'result',
      ])
      for (const m of inputs.mirrors) expect(Object.keys(m.labels).length).toBeGreaterThan(0)
      expect(inputs.domains.action.length).toBeGreaterThan(50)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a healthy tree has no finding', () => {
    expect(findLabelDrift(healthy())).toEqual([])
  })

  test('red: a catalogued action with no label in the filter names the action, the map and the fix', () => {
    const inputs = healthy({ domains: { ...healthy().domains, action: ['a', 'b', 'c'] } })
    const findings = messages({
      ...inputs,
      mirrors: inputs.mirrors.map((m) =>
        m.where === 'the Action column' ? { ...m, labels: { ...m.labels, c: '$t:k.a' } } : m
      ),
    })
    expect(findings).toEqual([expect.stringContaining('action `c`')])
    expect(findings[0]).toContain('has no label in the action filter')
    const outcome = evaluateLabelDrift(findLabelDrift(inputs))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('product-surface-pilot')
    expect(outcome.report).toContain('src/admin/config/i18n/console.ts')
    expect(outcome.report).toContain('src/admin/config/i18n/fr-console.ts')
    expect(outcome.report).toContain('no ignore list')
  })

  test('red: the two action maps fall out of step on a key the catalogue does not hold', () => {
    const inputs = healthy()
    const findings = messages({
      ...inputs,
      mirrors: inputs.mirrors.map((m) =>
        m.where === 'the Action column' ? { ...m, labels: { ...m.labels, legacy: '$t:k.a' } } : m
      ),
    })
    expect(findings).toEqual([
      expect.stringContaining(
        'label `legacy` is in another action map of the page but not in the action filter'
      ),
    ])
  })

  test('red: a label key missing from French names the French file', () => {
    const { 'k.b': _dropped, ...frWithoutB } = tables.fr
    const findings = messages(healthy({ fr: frWithoutB }))
    expect(findings.length).toBe(2) // both action maps name `k.b`
    expect(findings[0]).toContain('missing from the French (src/admin/config/i18n/fr-console.ts)')
    const both = messages(healthy({ en: {}, fr: {} }))
    expect(both[0]).toContain('English (src/admin/config/i18n/console.ts) and the French')
  })

  test('red: a literal label is refused, since the console is bilingual', () => {
    const inputs = healthy()
    const findings = messages({
      ...inputs,
      mirrors: inputs.mirrors.map((m) =>
        m.domain === 'result' ? { ...m, labels: { ok: 'Success' } } : m
      ),
    })
    expect(findings).toEqual([expect.stringContaining('not a bare `$t:` key')])
  })

  test('the other domains are held too: a new transport or resource type with no label is red', () => {
    const base = healthy()
    expect(messages(healthy({ domains: { ...base.domains, transport: ['api', 'cli'] } }))).toEqual([
      expect.stringContaining('transport `cli`'),
    ])
    expect(
      messages(healthy({ domains: { ...base.domains, resource: ['user', 'audit'] } })).length
    ).toBe(2)
  })

  test('a label for no catalogued value is reported, not failed', () => {
    const inputs = healthy()
    const extra = {
      ...inputs,
      mirrors: inputs.mirrors.map((m) =>
        m.domain === 'action' ? { ...m, labels: { ...m.labels, old: '$t:k.a' } } : m
      ),
    }
    expect(findLabelDrift(extra)).toEqual([])
    expect(unknownLabelKeys(extra)).toEqual(['action `old`'])
  })

  test('a restructured page throws rather than reading nothing', () => {
    expect(() => readMirrors({ sections: [] })).toThrow(/expected exactly one .* found 0/)
  })

  test('a floor stops an unread catalogue from passing', () => {
    expect(() => runAuditLogLabels(healthy())).toThrow(/catalogued audit action/)
  })
})
