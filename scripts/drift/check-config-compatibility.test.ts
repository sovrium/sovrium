/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import {
  assembleProbes,
  PENDING_PROBES,
  PROBES,
  probesForRow,
} from '../lib/drift/config-compatibility-probes'
import { probeApp, probeConfig } from '../lib/drift/config-compatibility-probes/shapes'
import {
  duplicateRows,
  inWindow,
  MAIN_UPGRADE_GUIDE,
  newestSection,
  parseGuideRows,
  parseGuideSections,
  upgradeGuideFiles,
} from '../lib/drift/upgrade-guide'
import { CommandSpawnError, CommandTimeoutError } from '../lib/effect/command-service'
import {
  backticked,
  citesReplacement,
  classify,
  frozenVersions,
  judge,
  manifestFindings,
  parseRefusal,
  MIN_UPGRADE_SECTIONS,
  readGuides,
  readmeQuickStart,
  upgradeGuides,
  rerunSignalKilled,
  retryOnTimeout,
  signalKilled,
  unnamedReason,
  verdictForCommandError,
  type Verdict,
} from './check-config-compatibility'

/** Real `sovrium validate` output. */
const NAMED = `Error: Validation failed.

2 problems

rk.yaml
  Unknown property 'views' on component type 'table'
    at pages[0].components[0]
    \`views\` has been removed: a table component no longer switches between a grid, a board.
  Unknown property 'density'
    at pages[0].components[0].toolbar
    \`toolbar.density\` has been removed. Set the row height once with the grid’s \`rowHeight\`.
`

const BARE = `Error: Validation failed.

1 problem

rk.yaml
  Unknown property 'bogusKey' on component type 'table'
    at pages[0].components[0]
    Accepted here: type, props, responsive, dataSource
`

const SEMANTIC = `Error: Validation failed.

1 problem

app.yaml
  pages[0] 'pipeline': a page \`form\` no longer creates a table row with \`action: { type: crud, operation: create }\`. Declare the form in \`forms[]\` with \`submitTo.table\`.
`

describe('parseRefusal', () => {
  test('splits a report into headline + details, skipping file headings and counts', () => {
    const problems = parseRefusal(NAMED)
    expect(problems).toHaveLength(2)
    expect(problems[0]?.headline).toBe("Unknown property 'views' on component type 'table'")
    expect(problems[0]?.details).toHaveLength(2)
  })
})

describe('unnamedReason', () => {
  test('an unknown key WITH a migration line names its replacement', () => {
    expect(parseRefusal(NAMED).map(unnamedReason)).toEqual([undefined, undefined])
  })

  test('a bare unknown key, with only the accepted-keys list, does NOT', () => {
    expect(unnamedReason(parseRefusal(BARE)[0]!)).toContain('bare unknown-key refusal')
  })

  test('a semantic refusal saying what changed passes; one that says nothing does not', () => {
    expect(unnamedReason(parseRefusal(SEMANTIC)[0]!)).toBeUndefined()
    expect(
      unnamedReason({ headline: "pages[0]: field 'x' references unknown table 'y'", details: [] })
    ).toContain('no replacement is named')
  })
})

describe('classify', () => {
  test('exit 0 is valid; a refusal with no readable problem is broken, never named', () => {
    expect(classify(0, '').kind).toBe('valid')
    expect(classify(1, NAMED).kind).toBe('refused')
    expect(classify(1, 'Error: Failed to parse file: boom')).toMatchObject({
      kind: 'broken',
      cause: 'unparseable',
    })
  })

  test('a child ended by a signal, or by a 128+signum exit, is a crash, not unparseable output', () => {
    expect(classify(143, '', 'SIGTERM')).toMatchObject({ kind: 'broken', cause: 'crashed' })
    expect(classify(137, '')).toMatchObject({ kind: 'broken', cause: 'crashed' })
    const verdict = classify(143, '', 'SIGTERM')
    expect(verdict.kind === 'broken' && verdict.detail).toContain('signal SIGTERM')
  })

  test('a refusal stays a refusal even when a signal ended the child after printing it', () => {
    expect(classify(143, NAMED, 'SIGTERM').kind).toBe('refused')
  })
})

describe('verdictForCommandError', () => {
  test('a timeout and a spawn failure are told apart', () => {
    expect(
      verdictForCommandError(new CommandTimeoutError({ command: 'validate', timeoutMs: 60_000 }))
    ).toMatchObject({ kind: 'broken', cause: 'timed-out' })
    expect(verdictForCommandError(new CommandSpawnError({ command: 'validate' }))).toMatchObject({
      kind: 'broken',
      cause: 'spawn-failed',
    })
  })
})

describe('retryOnTimeout', () => {
  /** A run that answers the given verdicts in turn, counting its calls. */
  const scripted = (verdicts: readonly Verdict[]) => {
    const state = { calls: 0 }
    const run = Effect.sync(() => {
      const verdict = verdicts[Math.min(state.calls, verdicts.length - 1)] as Verdict
      state.calls += 1
      return { verdict }
    })
    return { state, run }
  }
  const timedOut: Verdict = { kind: 'broken', cause: 'timed-out', detail: 'did not finish' }

  test('a timeout is retried once, and a clean second run clears it', async () => {
    const { state, run } = scripted([timedOut, { kind: 'valid' }])
    const result = await Effect.runPromise(retryOnTimeout(run))
    expect(result.verdict.kind).toBe('valid')
    expect(state.calls).toBe(2)
  })

  test('a second timeout stays red and says it was retried', async () => {
    const { state, run } = scripted([timedOut, timedOut])
    const result = await Effect.runPromise(retryOnTimeout(run))
    expect(result.verdict).toMatchObject({ kind: 'broken', cause: 'timed-out' })
    expect(result.verdict.kind === 'broken' && result.verdict.detail).toContain('retried once')
    expect(state.calls).toBe(2)
  })

  test('a crash, a spawn failure or unparseable output is never retried', async () => {
    for (const cause of ['crashed', 'spawn-failed', 'unparseable'] as const) {
      const { state, run } = scripted([{ kind: 'broken', cause, detail: 'x' }, { kind: 'valid' }])
      const result = await Effect.runPromise(retryOnTimeout(run))
      expect(result.verdict).toMatchObject({ kind: 'broken', cause })
      expect(state.calls).toBe(1)
    }
  })
})

describe('judge', () => {
  const frozen = { label: 'f', path: 'f', expect: 'valid-or-named' } as const
  test('a frozen config may be refused only with every problem named', () => {
    expect(judge(frozen, classify(1, NAMED), NAMED)).toBeUndefined()
    expect(judge(frozen, classify(1, BARE), BARE)).toContain('without naming the replacement')
  })

  test('a live config must be valid', () => {
    expect(judge({ ...frozen, expect: 'valid' }, classify(1, NAMED), NAMED)).toContain('VALID')
  })

  test('the canary passes only when the bare refusal is SEEN', () => {
    const canary = { ...frozen, expect: 'canary' } as const
    expect(judge(canary, classify(1, BARE), BARE)).toBeUndefined()
    expect(judge(canary, classify(1, NAMED), NAMED)).toContain('CANARY')
  })

  test('a pending probe passes while its key is accepted, and fails once it is refused', () => {
    const pending = { ...frozen, expect: 'pending' } as const
    expect(judge(pending, classify(0, 'Valid configuration: compat-probe'), '')).toBeUndefined()
    expect(judge(pending, classify(1, NAMED), NAMED)).toContain('no row for it')
  })

  test('a broken verdict fails every entry, naming its cause', () => {
    const timeout = verdictForCommandError(
      new CommandTimeoutError({ command: 'validate', timeoutMs: 60_000 })
    )
    expect(judge(frozen, timeout, '')).toContain('the child timed out')
    expect(judge(frozen, classify(143, '', 'SIGTERM'), '')).toContain('the child crashed')
    expect(judge(frozen, classify(1, 'boom'), 'boom')).toContain('cannot read')
    expect(
      judge(frozen, verdictForCommandError(new CommandSpawnError({ command: 'v' })), '')
    ).toContain('could not be spawned')
  })

  test('a probe whose removed key is accepted fails', () => {
    const probe = { ...frozen, expect: 'refused-citing' } as const
    expect(judge(probe, classify(0, ''), '')).toContain('ACCEPTED')
  })
})

const row = (replaceWith: string) => ({ removed: 'x', replaceWith })

describe('citesReplacement', () => {
  test('a token counts exact, by its last segment, or as a prefix of a cited key', () => {
    expect(citesReplacement(row('The grid’s `rowHeight`'), NAMED)).toBe(true)
    expect(citesReplacement(row('`forms[].onSuccess`'), 'its `onSuccess` lives there')).toBe(true)
    expect(citesReplacement(row('`forms[].fields[]`'), 'use `forms[].fields[].visibleWhen`')).toBe(
      true
    )
    expect(citesReplacement(row('`kanban`'), 'nothing relevant')).toBe(false)
    // A row whose replacement is "nothing" is satisfied by the migration check.
    expect(citesReplacement(row('Nothing — give each its own heading'), '')).toBe(true)
  })

  test('a `key: value` token is cited whole, or by its two halves backticked apart', () => {
    const separator = row('`type: separator`')
    expect(citesReplacement(separator, 'rename the `type` to `separator`')).toBe(true)
    expect(citesReplacement(separator, 'use `type: separator`')).toBe(true)
    // One half alone cites nothing.
    expect(citesReplacement(separator, 'rename the `type`')).toBe(false)
    // A `<placeholder>` in the row matches any cited token of that shape.
    expect(
      citesReplacement(
        row('`design.components.<its new name>`'),
        'is now `design.components.empty`'
      )
    ).toBe(true)
    expect(citesReplacement(row('`design.components.<its new name>`'), 'is now `design`')).toBe(
      false
    )
    // A cited pair also cites each half a row names on its own.
    expect(citesReplacement(row('`align` on a `bubble`'), 'use `align: start`')).toBe(true)
  })

  test('a retired operator is cited only through a backticked replacement', () => {
    const pdf = row('`document/generatePdf`: `template: { inline }` and `data`')
    expect(citesReplacement(pdf, 'step "pdf": use `document/generatePdf` instead.')).toBe(true)
    // The same words, unbackticked, cite nothing: prose is not a code span.
    expect(citesReplacement(pdf, 'step "pdf": use document/generatePdf instead.')).toBe(false)
  })

  test('backticked reads every code span', () => {
    expect(backticked('a `b` and `c.d`')).toEqual(['b', 'c.d'])
  })
})

describe('the upgrade guide tables', () => {
  const guides = readGuides()
  const oldest = frozenVersions()[0]
  const rows = parseGuideRows(guides, oldest)
  const sections = guides.flatMap(parseGuideSections)

  test('FLOOR: the newest section is probed, and so is every section from the oldest frozen release on', () => {
    // Derived from the corpus on disk, never a literal count: a release that
    // removes one key, or none, must not fail this floor.
    expect(oldest).toBeDefined()
    const newest = newestSection(sections)
    expect(newest).toBeDefined()
    expect(inWindow(newest!, oldest)).toBe(true)
    const windowed = sections.filter((section) => inWindow(section, oldest))
    expect(rows).toEqual(windowed.flatMap((section) => section.rows))
    expect(rows.length).toBeGreaterThan(0)
    // Every windowed heading names its versions: none is admitted by default.
    expect(windowed.filter((section) => section.from === undefined)).toEqual([])
  })

  test('FLOOR: every upgrade-*.md page is read, the main guide first', () => {
    const pages = upgradeGuides()
    expect(pages[0]?.endsWith(`/${MAIN_UPGRADE_GUIDE}`)).toBe(true)
    expect(pages.length).toBe(guides.length)
    // The notes are split one page per release: two pages is the pre-split shape.
    expect(pages.length).toBeGreaterThan(2)
    expect(sections.length).toBeGreaterThanOrEqual(MIN_UPGRADE_SECTIONS)
  })

  test('every row has a probe, every probe has a row, and no row is listed twice', () => {
    expect(
      rows.filter((row) => probesForRow(row.removed) === undefined).map((r) => r.removed)
    ).toEqual([])
    expect([...PROBES.keys()].filter((key) => !rows.some((r) => r.removed === key))).toEqual([])
    expect(duplicateRows(rows)).toEqual([])
  })
})

describe('pending probes', () => {
  test('a left cell is never both a probe and a pending probe', () => {
    expect(() => assembleProbes([[...PROBES], [...PENDING_PROBES]])).not.toThrow()
  })

  test('a pending probe is an app probe whose two sides differ', () => {
    for (const probes of PENDING_PROBES.values()) {
      for (const probe of probes) {
        expect(probe.place).toBe('app')
        expect(JSON.stringify(probe.refused)).not.toBe(JSON.stringify(probe.valid))
      }
    }
  })
})

describe('probeConfig', () => {
  test('a component probe places its component on the probe page', () => {
    const config = probeConfig({ valid: { type: 'table' }, refused: { type: 'x' } }, 'refused')
    expect(config).toEqual(probeApp({ type: 'x' }))
  })

  test('an app probe merges its top-level keys over an app with an empty page', () => {
    const automations = [{ name: 'a' }]
    const config = probeConfig({ place: 'app', valid: {}, refused: { automations } }, 'refused')
    expect(config['automations']).toEqual(automations)
    expect(config['pages']).toEqual([{ name: 'home', path: '/', components: [] }])
    expect(config['tables']).toEqual(probeApp()['tables'])
  })

  test('the retired action operators are probed as automation fragments', () => {
    for (const key of ['`file/generatePdf`', '`file/generateXlsx`']) {
      const [probe] = PROBES.get(key) ?? []
      expect(probe?.place).toBe('app')
      const refused = JSON.stringify(probe?.refused)
      expect(refused).toContain('"type":"file"')
      expect(JSON.stringify(probe?.valid)).toContain('"type":"document"')
    }
  })
})

describe('manifestFindings', () => {
  test('flags an edited, an unknown and a missing frozen file', () => {
    const findings = manifestFindings(
      ['0.31/a.yaml', '0.31/b.yaml'],
      {
        '0.31/a.yaml': 'aaa',
        '0.31/c.yaml': 'ccc',
      },
      (file) => (file === '0.31/a.yaml' ? 'changed' : 'x')
    )
    expect(findings.join('\n')).toContain('0.31/a.yaml: EDITED')
    expect(findings.join('\n')).toContain('0.31/b.yaml: not in the manifest')
    expect(findings.join('\n')).toContain('0.31/c.yaml: in the manifest but missing')
  })

  test('POSITIVE CONTROL: matching digests produce nothing', () => {
    expect(manifestFindings(['0.31/a.yaml'], { '0.31/a.yaml': 'aaa' }, () => 'aaa')).toEqual([])
  })
})

describe('readmeQuickStart', () => {
  test('reads the first yaml fence', () => {
    expect(readmeQuickStart('x\n```yaml\nname: a\n```\n```yaml\nname: b\n```')).toBe('name: a\n')
    expect(readmeQuickStart('no fence')).toBeUndefined()
  })
})

describe('rerunSignalKilled', () => {
  const killed: Verdict = { kind: 'broken', cause: 'crashed', detail: 'killed by signal SIGKILL' }
  const unparseable: Verdict = { kind: 'broken', cause: 'unparseable', detail: 'nothing' }
  const run = (
    results: readonly { readonly label: string; readonly verdict: Verdict }[],
    second: Verdict
  ) => {
    const reruns: string[] = []
    const effect = rerunSignalKilled(results, (first) =>
      Effect.sync(() => {
        reruns.push(first.label)
        return { label: first.label, verdict: second }
      })
    )
    return { reruns, effect }
  }

  test('only a signal-killed child is re-run, and a clean re-run clears it', async () => {
    const { reruns, effect } = run(
      [
        { label: 'a', verdict: { kind: 'valid' } },
        { label: 'b', verdict: killed },
        { label: 'c', verdict: unparseable },
      ],
      { kind: 'valid' }
    )
    const results = await Effect.runPromise(effect)
    expect(reruns).toEqual(['b'])
    expect(results.map((r) => r.verdict.kind)).toEqual(['valid', 'valid', 'broken'])
    expect(results.filter(signalKilled)).toHaveLength(0)
  })

  test('a child killed again stays red and says it was re-run', async () => {
    const { effect } = run([{ label: 'b', verdict: killed }], killed)
    const [result] = await Effect.runPromise(effect)
    expect(result?.verdict).toMatchObject({ kind: 'broken', cause: 'crashed' })
    expect(result?.verdict.kind === 'broken' && result.verdict.detail).toContain('killed again')
  })

  test('a refusal on the re-run is judged like any refusal, never cleared', async () => {
    const refused: Verdict = { kind: 'refused', problems: [] }
    const { effect } = run([{ label: 'b', verdict: killed }], refused)
    const [result] = await Effect.runPromise(effect)
    expect(result?.verdict.kind).toBe('refused')
  })
})

const fixture = (names: readonly string[]): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-upgrade-guides-'))
  for (const name of names) writeFileSync(join(dir, name), '# x\n')
  return dir
}

describe('upgradeGuideFiles', () => {
  test('puts the main guide first, then every other upgrade page in name order', () => {
    const dir = fixture(['upgrade-0-49.md', MAIN_UPGRADE_GUIDE, 'upgrade-0-31.md', 'other.md'])
    try {
      expect(upgradeGuideFiles(dir).map((path) => basename(path))).toEqual([
        MAIN_UPGRADE_GUIDE,
        'upgrade-0-31.md',
        'upgrade-0-49.md',
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('CANARY: throws when the main guide is missing, never reads as an empty guide', () => {
    const dir = fixture(['upgrade-0-49.md'])
    try {
      expect(() => upgradeGuideFiles(dir)).toThrow(/upgrade-rollback\.md is missing/)
      expect(() => upgradeGuideFiles(join(dir, 'absent'))).toThrow(/is missing/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('newestSection picks the highest release across pages, whatever the page order', () => {
    const sections = [
      ...parseGuideSections('## Upgrading from 0.47 to 0.48: a\n'),
      ...parseGuideSections('## Upgrading from 0.50 to 0.51: b\n'),
      ...parseGuideSections('## Upgrading from something else\n'),
    ]
    expect(newestSection(sections)?.from).toBe('0.50')
    expect(newestSection([])).toBeUndefined()
  })

  test('a row moved to a new page keeps the duplicate check across pages', () => {
    const table = '| Removed | Replace with |\n| --- | --- |\n| `a` | `b` |\n'
    const rows = parseGuideRows(
      [
        `## Upgrading from 0.47 to 0.48: x\n${table}`,
        `## Upgrading from 0.47 to 0.48: y\n${table}`,
      ],
      undefined
    )
    expect(duplicateRows(rows)).toEqual(['`a`'])
  })
})
