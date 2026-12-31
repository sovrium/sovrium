/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Docs Config-Fence Drift checker.
 *
 * POSTURE: the detector's whole value is that it FIRES. A drift check nobody has
 * seen fail is not known to work — so most of what follows constructs the defect
 * and asserts it is caught, rather than asserting the happy path stays quiet.
 *
 * Five groups:
 *   1. VOCABULARY — the three schema-derived sets, and the floors that stop a
 *      shrunken one from silently narrowing the corpus.
 *   2. FENCE EXTRACTION — which fences are read, their line anchoring, and the
 *      `$ref` detection that keeps a documented feature from being accused.
 *   3. CLASSIFICATION — every class, and above all every ABSTENTION: the shapes
 *      that must NOT be placed, because a wrong placement invents a finding
 *      against a real property.
 *   4. DECODE + REPORT — the historical `tag:` defect in both fence shapes, the
 *      shell-prefix rewrite, the non-findings, and stale-exemption detection.
 *   5. LIVE-REPOSITORY CANARY — the real published corpus, decoded.
 */

import { describe, expect, test } from 'bun:test'
import { isPublicProsePath } from '../lib/docs-corpus'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  classifyFence,
  collectDocFiles,
  containsRef,
  decodeFence,
  decodeFenceFindings,
  extractFences,
  findStaleExemptions,
  formatFindings,
  loadSchemaVocabulary,
  locateKeyLine,
  NOT_APP_CONFIG,
  runCanary,
  runDocsConfigFenceDrift,
  scanDocs,
  splitReportBlocks,
  type Fence,
  type FenceFinding,
} from './check-docs-config-fences'

// =============================================================================
// Helpers
// =============================================================================

const VOCABULARY = loadSchemaVocabulary()

/** Classify a YAML fixture the way the scanner does. */
const classifyYaml = (yaml: string) => classifyFence(Bun.YAML.parse(yaml), VOCABULARY)

/** Decode a YAML fixture end-to-end, as one fence of an imaginary article. */
const findingFor = (yaml: string, source = 'src/docs/guides/x.md') =>
  decodeFence({ source, line: 1, language: 'yaml', body: yaml } satisfies Fence, classifyYaml(yaml))

const md = (body: string): string => body

// =============================================================================
// 1. Vocabulary
// =============================================================================

describe('loadSchemaVocabulary', () => {
  test('reads AppSchema top-level keys, not a hand-written list', () => {
    // Sampled across unrelated feature areas: a list that drifts would lose one
    // of these long before it lost all of them.
    for (const key of ['name', 'tables', 'pages', 'auth', 'design', 'automations', 'forms']) {
      expect(VOCABULARY.topLevelKeys.has(key)).toBe(true)
    }
  })

  test('derives the component type vocabulary through the recursive suspend', () => {
    // `pages[].components[]` is a `Schema.suspend` (components nest), so a walk
    // that does not force the thunk comes back EMPTY and every component array
    // silently stops being classified.
    expect(VOCABULARY.componentTypes.size).toBeGreaterThan(60)
    expect(VOCABULARY.componentTypes.has('text')).toBe(true)
    expect(VOCABULARY.componentTypes.has('table')).toBe(true)
  })

  test('derives the field type vocabulary', () => {
    expect(VOCABULARY.fieldTypes.has('single-line-text')).toBe(true)
    expect(VOCABULARY.fieldTypes.has('rollup')).toBe(true)
  })

  test('derives the action type vocabulary — the one that only makes it ABSTAIN', () => {
    // No shell exists for a bare action array. This set is derived purely so an
    // array of automation steps is never mistaken for table fields.
    expect(VOCABULARY.actionTypes.size).toBeGreaterThan(8)
    expect(VOCABULARY.actionTypes.has('email')).toBe(true)
  })

  test('the three vocabularies genuinely overlap — which is why abstention exists', () => {
    const componentAndField = [...VOCABULARY.componentTypes].filter((t) =>
      VOCABULARY.fieldTypes.has(t)
    )
    expect(componentAndField.length).toBeGreaterThan(0)
    // `email` is both an action type and a field type: the exact collision that
    // once placed an automation-step array at `tables[].fields[]`.
    expect(VOCABULARY.fieldTypes.has('email') && VOCABULARY.actionTypes.has('email')).toBe(true)
  })
})

// =============================================================================
// 2. Fence extraction
// =============================================================================

describe('extractFences', () => {
  test('reads yaml, yml and json fences and skips every other language', () => {
    const fences = extractFences(
      'a.md',
      md(
        '```yaml\nname: a\n```\n\n```yml\nname: b\n```\n\n```json\n{}\n```\n\n' +
          '```bash\nls\n```\n\n```ts\nexport default {}\n```\n\n```\nplain\n```\n'
      )
    )
    expect(fences.map((f) => f.language)).toEqual(['yaml', 'yml', 'json'])
  })

  test('anchors each fence to the 1-based line of its opening delimiter', () => {
    const fences = extractFences('a.md', md('# Title\n\nintro\n\n```yaml\nname: a\n```\n'))
    expect(fences[0]?.line).toBe(5)
  })

  test('captures the body verbatim, so the key-line search sees what was published', () => {
    const fences = extractFences('a.md', md('```yaml\nname: a\nversion: 1.0.0\n```\n'))
    expect(fences[0]?.body).toBe('name: a\nversion: 1.0.0\n')
  })
})

describe('containsRef', () => {
  test('finds a $ref at the root, nested, and inside an array', () => {
    expect(containsRef({ $ref: './x.yaml' })).toBe(true)
    expect(containsRef({ tables: { $ref: './t.yaml' } })).toBe(true)
    expect(containsRef({ tables: [{ $ref: './t.yaml' }] })).toBe(true)
  })

  test('does not fire on ordinary config, or on a value that merely mentions $ref', () => {
    expect(containsRef({ name: 'a', pages: [{ path: '/' }] })).toBe(false)
    expect(containsRef({ description: 'use $ref to split a config' })).toBe(false)
  })
})

describe('locateKeyLine', () => {
  test('finds a plain mapping key, a list-item key, and a quoted key', () => {
    expect(locateKeyLine('components:\n  - type: text\n    tag: h1\n', 'tag')).toBe(3)
    expect(locateKeyLine('- type: text\n  tag: h1\n', 'type')).toBe(1)
    expect(locateKeyLine("'data-testid': x\n", 'data-testid')).toBe(1)
  })

  test('returns undefined rather than guessing when the key is not a mapping key', () => {
    expect(locateKeyLine('components:\n  - type: text\n', 'tag')).toBeUndefined()
  })

  test('does not match a key that only appears as a VALUE', () => {
    expect(locateKeyLine('label: tag\n', 'tag')).toBeUndefined()
  })
})

// =============================================================================
// 3. Classification — above all, the abstentions
// =============================================================================

describe('classifyFence', () => {
  test('a keyed object of only top-level keys, with `name`, is a full app', () => {
    expect(classifyYaml('name: my-app\nversion: 1.0.0\n').kind).toBe('full-app')
  })

  test('the same without `name` is a fragment, wrapped with a synthetic name', () => {
    const placement = classifyYaml('design:\n  colors:\n    primary: "#fff"\n')
    expect(placement.kind).toBe('app-fragment')
    expect((placement.config as { name: string }).name).toBe('docs-fence')
  })

  test('an object with ANY non-top-level key is unclassified, never force-fitted', () => {
    // An API response body. Placing it would report every one of its keys as an
    // unknown app property — pages of confident nonsense.
    expect(classifyYaml('records: []\npagination: { page: 1 }\n').kind).toBe('unclassified')
  })

  test('an empty object is unclassified (vacuously "all keys are top-level")', () => {
    expect(classifyFence({}, VOCABULARY).kind).toBe('unclassified')
  })

  test('an array of component types is placed as one page`s components', () => {
    const placement = classifyYaml('- type: text\n  content: hi\n')
    expect(placement.kind).toBe('components-array')
    expect(placement.pathPrefix).toBe('pages[0].components')
  })

  test('an array of NAMED field types is placed as one table`s fields', () => {
    // `single-line-text`, deliberately: `email` is ALSO an automation action
    // type, so an array of those correctly abstains (see below).
    const placement = classifyYaml('- name: title\n  type: single-line-text\n')
    expect(placement.kind).toBe('fields-array')
    expect(placement.pathPrefix).toBe('tables[0].fields')
  })

  test('ABSTAINS on an array whose types are both component AND field types', () => {
    // `code` and `progress` are declared in both vocabularies. Placing such an
    // array is a coin flip, and the losing side reports a real property as
    // unknown at a position the author never wrote.
    expect(classifyYaml('- name: a\n  type: code\n- name: b\n  type: progress\n').kind).toBe(
      'ambiguous'
    )
  })

  test('ABSTAINS on an automation-step array', () => {
    // `{ name, type: email, operator: send, props }` was placed at
    // tables[].fields[] and its perfectly valid `operator` reported as an
    // unknown FIELD property. An invented finding, not a missed one.
    const placement = classifyYaml(
      '- name: orderConfirmation\n  type: email\n  operator: send\n  props:\n    to: a@b.c\n'
    )
    expect(placement.kind).toBe('ambiguous')
    expect(placement.config).toBeUndefined()
  })

  test('an array of pure action types is unclassified — there is no step shell', () => {
    expect(classifyYaml('- name: fetch\n  type: http\n  operator: get\n').kind).toBe('unclassified')
  })

  test('an array whose elements lack a string `type` is unclassified', () => {
    expect(classifyYaml('- [Free, "$0"]\n- [Pro, "$29"]\n').kind).toBe('unclassified')
    expect(classifyYaml('- label: Home\n  href: /\n').kind).toBe('unclassified')
  })

  test('an unnamed array of field types is NOT placed as fields', () => {
    // A field always carries a name. Without that guard, a bare array of
    // `{ type: code }` blocks lands in the table-field position.
    expect(classifyYaml('- type: code\n  content: x\n').kind).not.toBe('fields-array')
  })

  test('a $ref fence is never decoded, whatever else it looks like', () => {
    // Otherwise a perfectly valid `tables:` fragment gets its documented `$ref`
    // key reported as unknown — an accusation against a real feature that
    // `ref-resolver.ts` resolves before the decode ever runs.
    const placement = classifyYaml('tables:\n  - $ref: ./tables/contacts.yaml\n')
    expect(placement.kind).toBe('ref-bearing')
    expect(placement.config).toBeUndefined()
  })

  test('an empty array and a scalar are unclassified', () => {
    expect(classifyFence([], VOCABULARY).kind).toBe('unclassified')
    expect(classifyFence('true', VOCABULARY).kind).toBe('unclassified')
    expect(classifyFence(null, VOCABULARY).kind).toBe('unclassified')
  })
})

// =============================================================================
// 4. Decode and report
// =============================================================================

describe('decodeFence', () => {
  test('FIRES on the historical `tag:` defect in a keyed fragment', () => {
    const finding = findingFor('components:\n  - type: text\n    tag: h1\n')
    expect(finding?.property).toBe('tag')
    expect(finding?.path).toBe('components[0]')
  })

  test('FIRES on the same defect in a bare component array, path shell-stripped', () => {
    const finding = findingFor('- type: text\n  tag: h1\n')
    expect(finding?.property).toBe('tag')
    // NOT `pages[0].components[0]` — the shell this script invented is stripped,
    // so the reader is pointed at the article and not at the synthetic page.
    expect(finding?.path).toBe('[0]')
    expect(finding?.report.some((l) => l.includes('pages[0]'))).toBe(false)
  })

  test('FIRES on an unknown field property in a bare field array', () => {
    const finding = findingFor('- name: title\n  type: single-line-text\n  maxLenght: 40\n')
    expect(finding?.property).toBe('maxLenght')
    expect(finding?.path).toBe('[0]')
  })

  test('anchors the finding to the line of the offending key, not the fence', () => {
    const finding = findingFor('components:\n  - type: text\n    tag: h1\n')
    // fence line 1 + key on body line 3.
    expect(finding?.line).toBe(4)
  })

  test('falls back to the fence line when the key cannot be located in the body', () => {
    const finding = decodeFence(
      { source: 'a.md', line: 12, language: 'json', body: '{"components":[{"type":"text"}]}' },
      classifyFence({ components: [{ type: 'text', tag: 'h1' }] }, VOCABULARY)
    )
    expect(finding?.line).toBe(12)
  })

  test('carries the decoder`s own accepted-key list into the report', () => {
    const finding = findingFor('components:\n  - type: text\n    tag: h1\n')
    expect(finding?.report.join('\n')).toContain('Accepted here:')
    expect(finding?.report.join('\n')).toContain('element')
  })

  test('is SILENT on a valid fragment', () => {
    expect(findingFor('components:\n  - type: text\n    element: h1\n')).toBeUndefined()
  })

  test('is SILENT on an INCOMPLETE fragment — a Missing field is not misinformation', () => {
    // Docs fences are deliberately partial. Reporting "your fragment is a
    // fragment" hundreds of times buries the one class this check exists for,
    // and a check people learn to skip is worse than none.
    expect(findingFor('pages:\n  - name: home\n')).toBeUndefined()
    expect(findingFor('tables:\n  - name: contacts\n')).toBeUndefined()
  })

  test('is SILENT on a bad VALUE — that is the vocabulary check`s half', () => {
    expect(findingFor('components:\n  - type: text\n    element: marquee\n')).toBeUndefined()
  })

  test('returns nothing for a placement that carries no config', () => {
    expect(
      decodeFence({ source: 'a.md', line: 1, language: 'yaml', body: '' }, { kind: 'ambiguous' })
    ).toBeUndefined()
  })

  test('builds the allow-list key as `source|path`', () => {
    const finding = findingFor('components:\n  - type: text\n    tag: h1\n', 'src/docs/guides/z.md')
    expect(finding?.key).toBe('src/docs/guides/z.md|components[0]')
  })
})

describe('splitReportBlocks', () => {
  test('opens a block at each two-space line and keeps the deeper lines with it', () => {
    const blocks = splitReportBlocks([
      "  Missing key 'path'",
      '    at pages[0]',
      "  Unknown property 'tag' on component type 'text'",
      '    at pages[0].components[0]',
      '    Accepted here: type, content',
      "  Unknown property 'zzz' on component type 'text'",
      '    at pages[0].components[1]',
    ])
    expect(blocks.map((b) => b.length)).toEqual([2, 3, 2])
    expect(blocks[2]?.[0]).toContain("'zzz'")
  })

  test('drops lines that precede the first block opener', () => {
    expect(splitReportBlocks(['    orphan', '  Opener'])).toEqual([['  Opener']])
  })
})

describe('decodeFenceFindings', () => {
  test('yields one finding per reported unknown property, each with its own block', () => {
    const yaml = 'components:\n  - type: text\n    tag: h1\n  - type: text\n    zzz: 2\n'
    const findings = decodeFenceFindings(
      { source: 'src/docs/guides/x.md', line: 1, language: 'yaml', body: yaml },
      classifyYaml(yaml)
    )
    // How MANY the decoder reports per run is its decision (first issue, or
    // all of them); what this pins is that every one it reports is a finding
    // and that no finding carries a sibling's block.
    expect(findings.length).toBeGreaterThan(0)
    expect(findings[0]?.property).toBe('tag')
    for (const finding of findings) {
      expect(['tag', 'zzz']).toContain(finding.property)
      expect(finding.report.filter((l) => l.startsWith('  Unknown property'))).toHaveLength(1)
    }
  })
})

describe('runCanary', () => {
  test('passes against the live schema and the live reporter', () => {
    expect(() => runCanary(VOCABULARY)).not.toThrow()
  })

  test('THROWS when the classifier stops placing the fragment shape', () => {
    // Simulate the silent-coverage-loss failure: an empty component vocabulary
    // is what a broken `Schema.suspend` walk produces.
    expect(() =>
      runCanary({ ...VOCABULARY, componentTypes: new Set(), fieldTypes: new Set() })
    ).toThrow(/canary \(bare component array\)/)
  })

  test('THROWS when the top-level key set no longer contains `components`', () => {
    const crippled = new Set([...VOCABULARY.topLevelKeys].filter((k) => k !== 'components'))
    expect(() => runCanary({ ...VOCABULARY, topLevelKeys: crippled })).toThrow(
      /classified as 'unclassified', not 'app-fragment'/
    )
  })
})

describe('findStaleExemptions', () => {
  const exemptions: ReadonlyMap<string, string> = new Map([
    ['src/docs/guides/a.md|auth', 'a webhook auth block, not AppSchema.auth'],
    ['src/docs/guides/gone.md|auth', 'an article that no longer exists'],
  ])

  test('reports an exemption whose fence stopped producing a finding', () => {
    const stale = findStaleExemptions(exemptions, new Set(), new Set(['src/docs/guides/a.md']))
    expect(stale.map((s) => s.key)).toContain('src/docs/guides/a.md|auth')
    expect(stale[0]?.reason).toMatch(/suppressed nothing/)
  })

  test('names a missing source distinctly, so the fix is obvious', () => {
    const stale = findStaleExemptions(exemptions, new Set(), new Set())
    const gone = stale.find((s) => s.key.includes('gone.md'))
    expect(gone?.reason).toMatch(/not among the scanned docs/)
  })

  test('stays quiet for an exemption that is still doing work', () => {
    const stale = findStaleExemptions(
      exemptions,
      new Set(['src/docs/guides/a.md|auth']),
      new Set(['src/docs/guides/a.md', 'src/docs/guides/gone.md'])
    )
    expect(stale.map((s) => s.key)).toEqual(['src/docs/guides/gone.md|auth'])
  })

  test('an empty allow-list is vacuously clean', () => {
    expect(findStaleExemptions(new Map(), new Set(), new Set())).toEqual([])
  })
})

describe('formatFindings', () => {
  const finding: FenceFinding = {
    source: 'src/docs/guides/x.md',
    line: 17,
    kind: 'app-fragment',
    property: 'tag',
    path: 'components[0]',
    key: 'src/docs/guides/x.md|components[0]',
    report: ["  Unknown property 'tag'", '    at components[0]'],
  }

  test('the clean report says so unambiguously', () => {
    expect(formatFindings([], [])).toMatch(/no drift/)
  })

  test('a finding names the file, the line and the decoder`s own text', () => {
    const report = formatFindings([finding], [])
    expect(report).toContain('src/docs/guides/x.md:17')
    expect(report).toContain("Unknown property 'tag'")
  })

  test('a finding tells the reader the re-run-until-clean convergence rule', () => {
    // Without it, a maintainer fixes one property, re-runs, sees a NEW finding
    // in the same fence and concludes the check is flapping. The decoder, not
    // this check, decides how many mistakes one run reports.
    expect(formatFindings([finding], [])).toMatch(/re-run after fixing until clean/)
  })

  test('stale exemptions are reported even when there are no findings', () => {
    const report = formatFindings([], [{ key: 'a.md|auth', reason: 'suppressed nothing.' }])
    expect(report).toContain('STALE NOT_APP_CONFIG ENTRIES (1)')
    expect(report).toContain('a.md|auth')
  })
})

// =============================================================================
// 5. Live-repository canary
// =============================================================================

describe('live published corpus', () => {
  test('every NOT_APP_CONFIG key is well-formed and justified', () => {
    for (const [key, justification] of NOT_APP_CONFIG) {
      expect(key.split('|')).toHaveLength(2)
      expect(key.startsWith('src/')).toBe(true)
      // A justification is the whole point of the map-over-a-comment shape: an
      // entry no one can defend is an entry that should not exist.
      expect(justification.length).toBeGreaterThan(40)
    }
  })

  test('the documentation root is found — fragments AND cross-cutting articles', async () => {
    // One root. Both
    // halves of the manual are asserted separately, because a walk that silently
    // stopped reaching one of them reports exactly what a clean walk reports.
    const files = await collectDocFiles()
    expect(files.length).toBeGreaterThan(190)
    expect(files.some((f) => f.endsWith('.docs.md'))).toBe(true)
    expect(files.some((f) => f.startsWith('src/docs/'))).toBe(true)
  })

  test('the `src/` half admits fragments, articles and skills, and nothing else', async () => {
    // The filter is a DECLARATION: an internal note dropped beside a schema is
    // not an article, and admitting it would put unpublished prose through the
    // published-docs gates. The Agent Skills are public prose too (ADR-035 A2),
    // their evals/ are not.
    const fromSrc = (await collectDocFiles()).filter((f) => f.startsWith('src/'))
    expect(fromSrc.length).toBeGreaterThan(0)
    expect(fromSrc.filter((f) => !isPublicProsePath(f))).toEqual([])
    expect(fromSrc.some((f) => f.startsWith('src/skills/'))).toBe(true)
  })

  test(
    'the real corpus is classified, and a real majority of it is DECODED',
    async () => {
      const scan = await scanDocs(VOCABULARY)
      // Every fence lands in exactly one class — nothing is silently skipped.
      const classified = Object.values(scan.census).reduce((a, b) => a + b, 0)
      expect(classified).toBe(scan.fenceCount)
      expect(scan.decodedCount).toBeGreaterThan(260)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the real published docs decode clean',
    async () => {
      const outcome = await runDocsConfigFenceDrift()
      expect(outcome.report).toMatch(/no drift/)
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
