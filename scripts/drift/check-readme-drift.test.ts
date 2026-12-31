/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  claimHolds,
  detectEditorPromise,
  detectLicenceTerms,
  detectLicenceWording,
  detectRuntimeVersions,
  detectScripts,
  detectSecurityChangeDate,
  detectSuiteCounts,
  detectTemplateSlugs,
  evaluateReadme,
  formatOutcome,
  isVersionPrefix,
  readPackagePins,
  readSuiteMetrics,
  readTemplateSlugs,
  runReadmeDrift,
  type SuiteMetrics,
} from './check-readme-drift'

const METRICS: SuiteMetrics = {
  specFiles: 1100,
  totalTests: 12_035,
  specTests: 10_914,
  regressionTests: 1121,
  userStories: 1078,
  specIds: 11_717,
  fixme: 21,
}

const SPEC_PROGRESS = `
| Metric            | Value |
| ----------------- | ----- |
| Total Files       | 1100  |
| Total Tests       | 12035 |
| @spec Tests       | 10914 |
| @regression Tests | 1121  |
| ⏸️ Fixme          | 21    |

| Category                      | Count | Percentage |
| **Total User Stories**        | 1078  | -          |
| **Total Spec IDs**            | 11717 | -          |
`

describe('source readers', () => {
  test('reads every SPEC-PROGRESS metric, including the emoji-prefixed and bold rows', () => {
    const read = readSuiteMetrics(SPEC_PROGRESS)
    expect(read).toEqual({ ok: true, value: METRICS })
  })

  test('a missing SPEC-PROGRESS metric is a failure, never a silent pass', () => {
    const read = readSuiteMetrics(SPEC_PROGRESS.replace('| Total Tests       | 12035 |', ''))
    expect(read.ok).toBe(false)
    expect(read.ok ? '' : read.reason).toContain('"Total Tests"')
  })

  test('reads template slugs as the catalog keys and refuses an empty catalog', () => {
    const read = readTemplateSlugs('{"crm":{},"blog":{}}')
    expect(read.ok && [...read.value].sort()).toEqual(['blog', 'crm'])
    expect(readTemplateSlugs('{}').ok).toBe(false)
    expect(readTemplateSlugs('[]').ok).toBe(false)
    expect(readTemplateSlugs('not json').ok).toBe(false)
  })

  test('reads the Bun pin, the typescript pin (dependencies first) and the scripts', () => {
    const read = readPackagePins(
      JSON.stringify({
        packageManager: 'bun@1.4.2',
        scripts: { quality: 'x', 'test:unit': 'y' },
        dependencies: { typescript: '^6.0.3' },
      })
    )
    expect(read.ok && read.value.bunVersion).toBe('1.4.2')
    expect(read.ok && read.value.typescriptVersion).toBe('6.0.3')
    expect(read.ok && [...read.value.scripts].sort()).toEqual(['quality', 'test:unit'])
    expect(readPackagePins(JSON.stringify({ scripts: { a: 'b' } })).ok).toBe(false)
  })
})

describe('template-slug', () => {
  const slugs = new Set(['crm', 'blog'])

  test('flags a renamed template and passes a live one', () => {
    expect(detectTemplateSlugs('sovrium init --template crud --output x', slugs)).toHaveLength(1)
    expect(detectTemplateSlugs('sovrium init --template crm --output x', slugs)).toEqual([])
    expect(detectTemplateSlugs('sovrium init --template=crud', slugs)).toHaveLength(1)
  })

  test('reports the line number', () => {
    expect(detectTemplateSlugs('a\nb\nsovrium init --template crud', slugs)[0]?.line).toBe(3)
  })
})

describe('bun-run-script', () => {
  const scripts = new Set(['quality', 'test:unit', 'test:e2e'])

  test('flags an unknown script in both the `bun run` and the shorthand form', () => {
    expect(detectScripts('bun run qualty', scripts)).toHaveLength(1)
    expect(detectScripts('bun test:unti', scripts)).toHaveLength(1)
  })

  test('passes known scripts, file invocations and trailing punctuation', () => {
    expect(detectScripts('Run `bun run quality`.', scripts)).toEqual([])
    expect(detectScripts('bun test:unit and bun test:e2e', scripts)).toEqual([])
    expect(detectScripts('bun run src/cli/index.ts schema', scripts)).toEqual([])
    expect(detectScripts('bun run build.ts', scripts)).toEqual([])
  })
})

describe('runtime-version', () => {
  test('isVersionPrefix compares components, not strings', () => {
    expect(isVersionPrefix('1.4', '1.4.2')).toBe(true)
    expect(isVersionPrefix('1.4.2', '1.4.2')).toBe(true)
    expect(isVersionPrefix('1.3', '1.4.2')).toBe(false)
    expect(isVersionPrefix('1.4.20', '1.4.2')).toBe(false)
    expect(isVersionPrefix('1.42', '1.4.2')).toBe(false)
  })

  test('flags a stale Bun badge and a stale TypeScript mention', () => {
    const readme = 'badge/runtime-Bun_1.3-f472b6 and TypeScript 5.9'
    const findings = detectRuntimeVersions(readme, '1.4.2', '6.0.3')
    expect(findings.map((f) => f.message.split(' ')[0])).toEqual(['Bun', 'TypeScript'])
  })

  test('passes current versions and version-free mentions', () => {
    const readme = 'runtime-Bun_1.4-f472b6, TypeScript-6.0, requires neither Node nor Bun.'
    expect(detectRuntimeVersions(readme, '1.4.2', '6.0.3')).toEqual([])
  })
})

describe('suite-count', () => {
  test('claimHolds: exact, strict floor, floor, approximate', () => {
    expect(claimHolds('exact', 1100, 1100)).toBe(true)
    expect(claimHolds('exact', 908, 1100)).toBe(false)
    expect(claimHolds('floor-strict', 1000, 1100)).toBe(true)
    expect(claimHolds('floor-strict', 1100, 1100)).toBe(false)
    expect(claimHolds('floor', 1100, 1100)).toBe(true)
    expect(claimHolds('approx', 12_000, 12_035)).toBe(true)
    expect(claimHolds('approx', 8000, 12_035)).toBe(false)
  })

  test('lower bounds that hold pass, so the README survives the suite growing', () => {
    const readme =
      'more than 1,000 Playwright spec files holding more than 12,000 end-to-end\ntests, traced to over 1,000 user stories'
    expect(detectSuiteCounts(readme, METRICS)).toEqual([])
  })

  test('a lower bound the suite no longer meets fails', () => {
    expect(detectSuiteCounts('more than 2,000 spec files', METRICS)).toHaveLength(1)
  })

  test('a stale exact figure fails in prose and in the old table form', () => {
    expect(detectSuiteCounts('with 7,933 end-to-end tests', METRICS)).toHaveLength(1)
    expect(detectSuiteCounts('| Spec files | 908 |', METRICS)).toHaveLength(1)
    expect(detectSuiteCounts('32 tracked `test.fixme()` placeholders', METRICS)).toHaveLength(1)
  })

  test('a current exact figure passes', () => {
    expect(detectSuiteCounts('1,100 spec files and 21 placeholders', METRICS)).toEqual([])
    expect(detectSuiteCounts('| Spec files | 1,100 |', METRICS)).toEqual([])
  })

  test('a count with no generated source is refused outright', () => {
    const findings = detectSuiteCounts('826 unit test files, ~10,300 test cases', METRICS)
    expect(findings.length).toBeGreaterThanOrEqual(2)
    expect(findings.every((f) => f.message.includes('no generated source'))).toBe(true)
  })

  test('numbers attached to other nouns are not suite counts', () => {
    expect(detectSuiteCounts('PostgreSQL 15+ and $10k+/month for 20+ SaaS tools', METRICS)).toEqual(
      []
    )
  })
})

describe('licence-wording', () => {
  test('flags every forbidden spelling, English and French', () => {
    expect(detectLicenceWording('The open-source alternative to Airtable.')).toHaveLength(1)
    expect(detectLicenceWording('Sovrium is Open Source software.')).toHaveLength(1)
    expect(detectLicenceWording('Un logiciel libre.')).toHaveLength(1)
    expect(detectLicenceWording('Du code ouvert.')).toHaveLength(1)
  })

  test('has no exception: even the licence-direction sentence fails', () => {
    expect(
      detectLicenceWording('A move to **full open source sooner** is\nunder active evaluation.')
    ).toHaveLength(1)
  })

  test('source-available passes', () => {
    expect(detectLicenceWording('The source-available alternative to Airtable.')).toEqual([])
  })
})

describe('licence-terms', () => {
  test('flags a restated Change Date or successor licence', () => {
    expect(detectLicenceTerms('Automatically converts to **Apache 2.0** later.')).toHaveLength(1)
    expect(detectLicenceTerms('The Change Date is in LICENSE.md.')).toHaveLength(1)
  })

  test('naming the licence and linking it passes', () => {
    expect(
      detectLicenceTerms('source-available under the [Business Source License 1.1](LICENSE.md)')
    ).toEqual([])
  })
})

describe('security-change-date', () => {
  test('flags a Change Date sentence that copies a date', () => {
    const found = detectSecurityChangeDate(
      'The licence converts to Apache 2.0 on the Change Date (2030-08-01) in [LICENSE.md](LICENSE.md).'
    )
    expect(found.map((f) => [f.file, f.message.includes('year or date')])).toEqual([
      ['SECURITY.md', true],
    ])
  })

  test('flags a Change Date sentence that does not cite LICENSE.md', () => {
    expect(detectSecurityChangeDate('It converts on its Change Date.')).toHaveLength(1)
  })

  test('the citing sentence, hard-wrapped, passes', () => {
    expect(
      detectSecurityChangeDate(
        'the\nBSL 1.1 license converts to Apache 2.0 on the Change Date stated in [LICENSE.md](LICENSE.md), with\nno action required from anyone.'
      )
    ).toEqual([])
  })

  test('a date in a NEIGHBOURING sentence is not attributed to the Change Date', () => {
    expect(
      detectSecurityChangeDate(
        'Reported in 2026. It converts on the Change Date stated in [LICENSE.md](LICENSE.md).'
      )
    ).toEqual([])
  })
})

describe('editor-promise', () => {
  test('flags a promised visual config editor wherever it is placed', () => {
    expect(detectEditorPromise('managed hosting + a hosted visual/AI config editor')).toHaveLength(
      1
    )
    expect(detectEditorPromise('a visual config editor')).toHaveLength(1)
    expect(detectEditorPromise('The desktop app has a visual config editor.')).toHaveLength(1)
  })

  test('flags an AI editor placed on the server, at /_admin, in the browser or over HTTP', () => {
    expect(detectEditorPromise('Your server ships an AI configuration editor.')).toHaveLength(1)
    expect(detectEditorPromise('Open the AI chat editor at `/_admin`.')).toHaveLength(1)
    expect(detectEditorPromise('An AI config editor over HTTP for every instance.')).toHaveLength(1)
    expect(detectEditorPromise('Use the AI config editor in the browser.')).toHaveLength(1)
  })

  test('passes the AI chat editor of the desktop app (ADR-092)', () => {
    expect(
      detectEditorPromise(
        'The free desktop app is an AI chat editor: chat on the left, your live app on the right.'
      )
    ).toEqual([])
    expect(detectEditorPromise('an AI config editor')).toEqual([])
  })

  test('passes the canonical ban sentence, whose AI mention is negated', () => {
    expect(
      detectEditorPromise(
        'There is no visual config editor, and no AI config editor outside the desktop app or on the server.'
      )
    ).toEqual([])
  })

  test('passes the canonical Cloud sentence, whose mention is negated', () => {
    expect(
      detectEditorPromise(
        'Sovrium Cloud sells managed hosting — the hosted config-editing plane — and the\nself-hosted product never ships a visual or AI config editor.'
      )
    ).toEqual([])
  })

  test('a negation in an EARLIER sentence does not launder a promise', () => {
    expect(detectEditorPromise('No lock-in. Cloud adds a visual config editor.')).toHaveLength(1)
  })
})

describe('evaluation and outcome', () => {
  test('findings come back sorted by line and render with the path and rule', () => {
    const findings = evaluateReadme({
      readme: 'The open-source tool\nsovrium init --template crud',
      templateSlugs: new Set(['crm']),
      scripts: new Set(['quality']),
      bunVersion: '1.4.2',
      typescriptVersion: '6.0.3',
      metrics: METRICS,
    })
    expect(findings.map((f) => f.rule)).toEqual(['licence-wording', 'template-slug'])
    const outcome = formatOutcome(findings)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('README.md:2  [template-slug]')
  })

  test('no findings is a pass', () => {
    expect(formatOutcome([]).ok).toBe(true)
  })

  test('an unreadable source fails the run', () => {
    const outcome = runReadmeDrift('/nonexistent-root-for-readme-drift')
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('[unreadable]')
  })

  test('the real README passes against the real sources', () => {
    const outcome = runReadmeDrift()
    expect(outcome.report).toContain('passed')
    expect(outcome.ok).toBe(true)
  })
})
