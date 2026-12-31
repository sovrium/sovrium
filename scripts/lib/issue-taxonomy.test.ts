/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from './drift/walk'
import {
  AGENT_BRIEF_IDS,
  archivedFindings,
  declaredLabels,
  LABELS_PATH,
  loadForms,
  loadTaxonomy,
  parseForm,
  parseIssueSections,
  parseTaxonomy,
  renderIssueBody,
  TaxonomyError,
} from './issue-taxonomy'

/**
 * The FIXED field-id contract. The report-URL builder and the CLI specs build
 * prefilled URLs against these ids; renaming one here is a breaking change for
 * every link the engine prints.
 */
const TAIL = [...AGENT_BRIEF_IDS, 'validated', 'ai-drafted']
const CONTRACT: Record<string, readonly string[]> = {
  bug: [
    'version',
    'last-good-version',
    'install-channel',
    'database',
    'os',
    'domain',
    'bug-kind',
    'repro-config',
    'steps',
    'expected',
    'actual',
    'logs',
    'frequency',
    'workaround',
    ...TAIL,
  ],
  'feature-config-option': [
    'domain',
    'problem',
    'schema-node',
    'sketch',
    'defaults',
    'audience',
    'docs-impact',
    ...TAIL,
  ],
  'feature-engine-primitive': [
    'domain',
    'problem',
    'why-not-composable',
    'runtime-surface',
    'security-impact',
    'performance-impact',
    ...TAIL,
  ],
  'feature-recipe': ['domain', 'use-case', 'primitives', 'gap', 'delivery', ...TAIL],
  task: ['domain', 'goal', 'scope', 'definition-of-done', ...TAIL],
}

describe('labels.yml', () => {
  test('parses, with every required axis and a prefix colour each', () => {
    const taxonomy = loadTaxonomy()
    expect(taxonomy.types).toEqual(['Bug', 'Feature', 'Task'])
    expect(Object.keys(taxonomy.axes['domain']?.values ?? {})).toContain('toolchain')
    const names = declaredLabels(taxonomy).map((l) => l.name)
    expect(names).toContain('status:needs-triage')
    expect(names).toContain('dependencies')
    expect(new Set(names).size).toBe(names.length)
  })

  test('the install channels match the documented distribution', () => {
    expect(loadForms().bug.fields.find((f) => f.id === 'install-channel')?.options).toEqual([
      'Binary',
      'Desktop app',
      'Docker',
      'Homebrew',
      'Scoop',
      'Built from source',
    ])
  })

  test('a malformed file throws instead of reading as empty', () => {
    expect(() => parseTaxonomy('types: [Bug]\naxes: {}\n')).toThrow(TaxonomyError)
    expect(() => parseTaxonomy('just a string')).toThrow(TaxonomyError)
  })

  test('the legacy labels map onto the new taxonomy', () => {
    const { legacyMap } = loadTaxonomy()
    expect(legacyMap['config']?.labels).toEqual(['feature:config-option'])
    expect(legacyMap['deferred']?.labels).toEqual(['source:release-deferred'])
    expect(legacyMap['bug']?.type).toBe('Bug')
    expect(legacyMap['question']?.discussion).toBe(true)
    expect(legacyMap['community']?.tracking).toBe('Community apps')
  })
})

describe('issue forms', () => {
  const forms = loadForms()

  for (const [kind, ids] of Object.entries(CONTRACT)) {
    test(`${kind}.yml carries exactly the contract field ids, in order`, () => {
      expect(forms[kind as keyof typeof forms].fields.map((f) => f.id)).toEqual([...ids])
    })
  }

  test('a duplicate id is refused', () => {
    const text =
      'name: x\nbody:\n  - type: input\n    id: a\n    attributes: { label: A }\n  - type: input\n    id: a\n    attributes: { label: B }\n'
    expect(() => parseForm('x.yml', text)).toThrow(TaxonomyError)
  })
})

describe('issue bodies', () => {
  test('render the form shape GitHub writes, and parse back', () => {
    const form = loadForms().task
    const body = renderIssueBody(form, {
      domain: 'docs',
      goal: 'Document the flag',
      'ai-drafted': true,
    })
    const sections = parseIssueSections(body)
    expect([...sections.keys()]).toEqual(form.fields.map((f) => f.label))
    expect(sections.get('Domain')).toBe('docs')
    expect(sections.get('Scope')).toBe('_No response_')
    expect(sections.get('AI assistance')).toBe('- [X] This report was drafted with an AI assistant')
  })

  test('a rendered textarea is fenced in its language', () => {
    const body = renderIssueBody(loadForms().bug, { 'repro-config': 'name: demo' })
    expect(parseIssueSections(body).get('Minimal configuration')).toBe('```yaml\nname: demo\n```')
  })
})

const readLabels = (): string => readFileSync(join(REPO_ROOT, LABELS_PATH), 'utf-8')

const withArchived = (block: string) => parseTaxonomy(`${readLabels()}\narchived:${block}`)
const entry = (name: string): string =>
  `\n  - name: ${name}\n    color: '111111'\n    description: ''`

describe('the archived section', () => {
  test('is empty today, and parses with empty descriptions', () => {
    expect(loadTaxonomy().archived).toEqual([])
    const taxonomy = withArchived(entry('gone'))
    expect(taxonomy.archived).toEqual([{ name: 'gone', color: '111111', description: '' }])
    expect(archivedFindings(taxonomy)).toEqual([])
  })

  test('fails closed when malformed', () => {
    expect(() => withArchived(' nope')).toThrow('archived must be a list')
    expect(() => withArchived("\n  - name: x\n    color: 'XYZ'")).toThrow(
      'archived[0] needs name, color'
    )
  })

  test('an archived label may not also be live', () => {
    const findings = archivedFindings(
      withArchived(['Domain:Tables', 'config', 'old', 'OLD'].map(entry).join(''))
    ).join('\n')
    expect(findings).toContain('"Domain:Tables" is also an active label')
    expect(findings).toContain('"config" is also named by legacyMap')
    expect(findings).toContain('"OLD" is declared twice')
  })
})
