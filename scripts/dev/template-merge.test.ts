/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keepList, parseMergeArgs, renderMerge } from './template-merge'
import {
  idRuns,
  parseKeepList,
  renumber,
  rewriteIds,
  specTitles,
  storySections,
} from './template-merge-ids'
import {
  joinOverlayNames,
  planMerge,
  type MergeContext,
  type MergeOptions,
} from './template-merge-plan'
import type { MergeReason } from './template-merge-text'

// `bakery` is a job that already took its name; `toolo-alternative` is folded into it.
const OVERLAYS = 'scripts/build/template-sources/overlays'
const CATALOGUE = 'scripts/build/template-sources/catalog.yaml'
const BASELINE = 'scripts/baselines/vendor-named-templates.json'
const STORIES = 'docs/user-stories/template-apps'
const SPECS = 'specs/templates'

const spec = (id: string, title: string): string => `test('${id}: ${title}', () => {})\n`
const story = (id: string, title: string, rows: readonly string[], more = ''): string =>
  `## ${id}: ${title}\n\n| Spec ID | Criterion |\n| ------- | --------- |\n` +
  rows.map((row) => `| ${row} | works |\n`).join('') +
  more

type Files = Readonly<Record<string, string>>

const BASE: Files = {
  [CATALOGUE]:
    'order:\n  - hello\n  - bakery\n  - toolo-alternative\n  - other-alternative\n\nhandWritten:\n  hello: {}\n',
  [BASELINE]: '[\n  "other-alternative",\n  "toolo-alternative"\n]\n',
  [`${OVERLAYS}/bakery/overlay.yaml`]:
    "# A shop.\nname: 'Bakery'\nimportFrom: [brew]\nformerly: [brew, brew-alternative]\njobs:\n  need: x\n",
  [`${OVERLAYS}/bakery/template.yaml`]: 'title: Stock\nmigrate:\n  tool: Brew\n',
  [`${OVERLAYS}/bakery/tree/app.yaml`]: 'name: bakery\n',
  [`${OVERLAYS}/bakery/tree/seed/users.yaml`]: '- a\n',
  [`${OVERLAYS}/toolo-alternative/overlay.yaml`]:
    "name: 'Toolo'\nimportFrom: [toolo]\nreplaces: [kiosk]\nformerly: [toolo]\n",
  [`${OVERLAYS}/toolo-alternative/template.yaml`]: 'title: Stock\nmigrate:\n  tool: Toolo\n',
  [`${OVERLAYS}/toolo-alternative/tree/app.yaml`]: 'name: toolo\n',
  [`${OVERLAYS}/toolo-alternative/tree/seed/users.yaml`]: '- a\n',
  [`${OVERLAYS}/toolo-alternative/tree/config/tables/loaves.yaml`]: 'name: loaves\n',
  [`${OVERLAYS}/other-alternative/overlay.yaml`]: 'importFrom: [other]\nformerly: [other]\n',
  'src/templates/bakery/app.yaml': 'name: bakery\n',
  'src/templates/toolo-alternative/app.yaml': 'name: app\n',
  'src/templates/other-alternative/app.yaml': 'name: app\n',
  [`${SPECS}/bakery/bakery.spec.ts`]:
    spec('APP-TEMPLATE-BAKERY-001', 'opens') +
    spec('APP-TEMPLATE-BAKERY-002', 'sells') +
    "test('APP-TEMPLATE-BAKERY-REGRESSION: all', () => {})\n",
  [`${SPECS}/bakery/oven.ts`]: 'export const oven = 1\n',
  [`${SPECS}/toolo/toolo.spec.ts`]:
    "import { shop } from './shop'\n" +
    spec('APP-TEMPLATE-TOOLO-001', 'opens') +
    "test('APP-TEMPLATE-TOOLO-REGRESSION: all', () => {})\n",
  [`${SPECS}/toolo/loaves.spec.ts`]:
    "import { shop } from './shop'\n" +
    spec('APP-TEMPLATE-TOOLO-002', 'bakes') +
    spec('APP-TEMPLATE-TOOLO-003', 'slices') +
    "test('APP-TEMPLATE-TOOLO-DAT-REGRESSION: all', () => {})\n",
  [`${SPECS}/toolo/shop.ts`]: 'export const shop = 1\n',
  [`${STORIES}/bakery/stories.md`]:
    '# Bakery\n\n---\n\n' +
    story('US-TEMPLATE-BAKERY-001', 'Opening', [
      'APP-TEMPLATE-BAKERY-001',
      'APP-TEMPLATE-BAKERY-002',
    ]) +
    '\n---\n',
  [`${STORIES}/toolo/stories.md`]:
    '# Toolo\n\nSee [the study](research/study.md).\n\n---\n\n' +
    story('US-TEMPLATE-TOOLO-001', 'Opening', ['APP-TEMPLATE-TOOLO-001']) +
    '\n---\n\n' +
    story(
      'US-TEMPLATE-TOOLO-002',
      'Baking',
      ['APP-TEMPLATE-TOOLO-002', 'APP-TEMPLATE-TOOLO-003', 'APP-TEMPLATE-TOOLO-DAT-REGRESSION'],
      '\n- Spec: `specs/templates/toolo/loaves.spec.ts`\n- Study: [here](research/study.md)\n'
    ),
  [`${STORIES}/toolo/research/study.md`]: '# Toolo\n\nBack to [the stories](../stories.md).\n',
  [`${STORIES}/other/stories.md`]: '# Other\n',
  [`${SPECS}/other/other.spec.ts`]: 'const x = 1\n',
}

const contextOf = (files: Files = {}, over: Partial<MergeContext> = {}): MergeContext => {
  const all: Files = { ...BASE, ...files }
  const tracked = Object.keys(all)
  return {
    order: ['hello', 'bakery', 'toolo-alternative', 'other-alternative'],
    entries: {
      hello: {},
      bakery: { importFrom: ['brew'], formerly: ['brew', 'brew-alternative'] },
      'toolo-alternative': { importFrom: ['toolo'], replaces: ['kiosk'], formerly: ['toolo'] },
      'other-alternative': { importFrom: ['other'], formerly: ['other'] },
    },
    vendors: [
      { name: 'Toolo', importTools: ['toolo'] },
      { name: 'Brew', importTools: ['brew'] },
      { name: 'Other', importTools: ['other'] },
    ],
    tracked,
    exists: (path) => tracked.some((file) => file === path || file.startsWith(`${path}/`)),
    read: (path) => all[path],
    same: (a, b) => all[a] === all[b],
    dirty: [],
    ...over,
  }
}

const options = (over: Partial<MergeOptions> = {}): MergeOptions => ({
  folded: 'toolo-alternative',
  target: 'bakery',
  keep: 'all',
  skip: [],
  dryRun: true,
  ...over,
})

const plan = (files: Files = {}, over: Partial<MergeOptions> = {}) =>
  planMerge(options(over), contextOf(files))

const textOf = (result: ReturnType<typeof plan>, path: string): string | undefined =>
  result.edits.find((edit) => edit.path === path)?.text

const merged = (path: string, text: string, over: Partial<MergeOptions> = {}): string =>
  textOf(plan({ [path]: text }, over), path) ?? text

const listed = (
  path: string,
  text: string,
  over: Partial<MergeOptions> = {}
): readonly (readonly [number, MergeReason])[] =>
  plan({ [path]: text }, over)
    .undecided.filter(({ before }) => before.path === path)
    .map(({ before, reason }) => [before.line, reason] as const)

/** The refusals of a merge, once it is known to plan nothing else. */
const refused = (
  over: Partial<MergeOptions>,
  files: Files = {},
  context: Partial<MergeContext> = {}
): string => {
  const result = planMerge(options(over), contextOf(files, context))
  expect(result.moves).toEqual([])
  expect(result.removals).toEqual([])
  expect(result.edits).toEqual([])
  return result.refusals.join('\n')
}

const BAKING = new Set([
  'US-TEMPLATE-TOOLO-002',
  'APP-TEMPLATE-TOOLO-002',
  'APP-TEMPLATE-TOOLO-003',
])

describe('parseMergeArgs', () => {
  test('one folded slug, its target, a keep list, repeated skips', () => {
    expect(
      parseMergeArgs([
        'a-b',
        '--into',
        'c',
        '--keep',
        'k.txt',
        '--skip',
        './x.md',
        '--skip',
        'docs/',
        '--dry-run',
      ])
    ).toEqual({
      options: { folded: 'a-b', target: 'c', keep: 'k.txt', skip: ['x.md', 'docs'], dryRun: true },
    })
  })

  test('a missing target, a second slug, an unknown flag, a bare or repeated value are errors', () => {
    expect(parseMergeArgs(['a'])).toHaveProperty('error')
    expect(parseMergeArgs(['--into', 'c'])).toHaveProperty('error')
    expect(parseMergeArgs(['a', 'b', '--into', 'c'])).toEqual({
      error: 'one folded slug per run, got a, b',
    })
    expect(parseMergeArgs(['a', '--into', 'c', '--force'])).toEqual({
      error: 'unknown flag --force',
    })
    expect(parseMergeArgs(['a', '--into', '--dry-run'])).toHaveProperty('error')
    expect(parseMergeArgs(['a', '--into', 'b', '--into', 'c'])).toHaveProperty('error')
  })
})

describe('the ids', () => {
  test('survivors take the numbers after the highest of their family, in their old order', () => {
    const map = renumber(
      ['APP-TEMPLATE-TOOLO-009', 'APP-TEMPLATE-TOOLO-002', 'US-TEMPLATE-TOOLO-001'],
      new Map([['APP-TEMPLATE-BAKERY', 41]]),
      'toolo',
      'bakery'
    )
    expect([...map]).toEqual([
      ['APP-TEMPLATE-TOOLO-002', 'APP-TEMPLATE-BAKERY-042'],
      ['APP-TEMPLATE-TOOLO-009', 'APP-TEMPLATE-BAKERY-043'],
      ['US-TEMPLATE-TOOLO-001', 'US-TEMPLATE-BAKERY-001'],
    ])
    expect(idRuns(map)).toHaveLength(3)
  })

  test('consecutive ids print as one run', () => {
    const map = renumber(
      ['APP-TEMPLATE-TOOLO-007', 'APP-TEMPLATE-TOOLO-008', 'APP-TEMPLATE-TOOLO-009'],
      new Map([['APP-TEMPLATE-BAKERY', 98]]),
      'toolo',
      'bakery'
    )
    expect(idRuns(map)).toEqual(['APP-TEMPLATE-TOOLO-007..009 -> APP-TEMPLATE-BAKERY-099..101'])
  })

  test('a line is rewritten whole, or held for the id that cannot be', () => {
    const map = new Map([
      ['APP-TEMPLATE-TOOLO-048', 'APP-TEMPLATE-BAKERY-003'],
      ['US-TEMPLATE-TOOLO-002', 'US-TEMPLATE-BAKERY-004'],
    ])
    const of = (line: string) => rewriteIds(line, map, 'toolo')
    expect(of('`APP-TEMPLATE-TOOLO-048` and [x](s.md#us-template-toolo-002-baking)')).toEqual({
      line: '`APP-TEMPLATE-BAKERY-003` and [x](s.md#us-template-bakery-004-baking)',
      count: 2,
    })
    expect(of('APP-TEMPLATE-TOOLO-048, APP-TEMPLATE-TOOLO-001')).toEqual({ hold: 'droppedId' })
    expect(of('APP-TEMPLATE-TOOLO-REGRESSION')).toEqual({ hold: 'regression' })
    expect(of('APP-TEMPLATE-TOOLO-*')).toEqual({ hold: 'idRange' })
    for (const short of [' to 050', ' and 049', ', -049', '`, 050', '..050']) {
      expect(of(`APP-TEMPLATE-TOOLO-048${short}`)).toEqual({ hold: 'idRange' })
    }
    // Another template whose name opens the same way is not this one.
    expect(of('APP-TEMPLATE-TOOLOS-048')).toEqual({ line: 'APP-TEMPLATE-TOOLOS-048', count: 0 })
  })

  test('titles are read from @spec tests, not from steps', () => {
    const text =
      "test.fixme(\n  'APP-TEMPLATE-TOOLO-004: waits',\n)\nawait test.step('APP-TEMPLATE-TOOLO-005: no', f)\n"
    expect(specTitles(text, 'toolo')).toEqual([{ id: 'APP-TEMPLATE-TOOLO-004', title: 'waits' }])
  })

  test('a story section ends before the rule that parts it from the next', () => {
    const [first, second] = storySections(BASE[`${STORIES}/toolo/stories.md`] ?? '', 'toolo')
    expect(first?.lines.at(-1)).toBe('| APP-TEMPLATE-TOOLO-001 | works |')
    expect(second?.specs).toEqual(['APP-TEMPLATE-TOOLO-002', 'APP-TEMPLATE-TOOLO-003'])
  })
})

describe('the keep list', () => {
  test('one id opens a line, the rest of it is a note', () => {
    expect(parseKeepList('# mine\n\nUS-TEMPLATE-TOOLO-002  Baking\n')).toEqual({
      keep: new Set(['US-TEMPLATE-TOOLO-002']),
    })
    expect(parseKeepList('Baking\n')).toHaveProperty('error')
  })

  test('the printed list is one the command reads back, and keeps everything', () => {
    const parsed = parseKeepList(keepList(plan()).join('\n'))
    if ('error' in parsed) throw new Error(parsed.error)
    expect(plan({}, { keep: parsed.keep }).ids).toEqual(plan().ids)
  })

  test('an unknown id, a regression and a spec without its story are refused', () => {
    expect(refused({ keep: new Set(['APP-TEMPLATE-TOOLO-099']) })).toContain('no spec or story')
    expect(refused({ keep: new Set(['APP-TEMPLATE-TOOLO-DAT-REGRESSION']) })).toContain('rebuilt')
    expect(refused({ keep: new Set(['APP-TEMPLATE-TOOLO-002']) })).toContain(
      'its story US-TEMPLATE-TOOLO-002 does not'
    )
  })

  test('nobody having answered is a dry run only', () => {
    expect(plan({}, { keep: undefined }).refusals).toEqual([])
    expect(refused({ keep: undefined, dryRun: false })).toContain('nobody has said')
  })
})

describe('the names', () => {
  test('every name and import tool of both opens the target', () => {
    expect(plan().names).toEqual({
      importFrom: ['brew', 'toolo'],
      replaces: ['kiosk'],
      formerly: ['brew', 'brew-alternative', 'toolo', 'toolo-alternative'],
    })
    expect(textOf(plan(), `${OVERLAYS}/bakery/overlay.yaml`)).toBe(
      "# A shop.\nname: 'Bakery'\nimportFrom: [brew, toolo]\nreplaces: [kiosk]\n" +
        'formerly: [brew, brew-alternative, toolo, toolo-alternative]\njobs:\n  need: x\n'
    )
  })

  test('a list in a shape the edit does not know is refused', () => {
    const joined = joinOverlayNames(
      '{ name: Bakery, formerly: [brew] }\n',
      'formerly: [toolo]\n',
      'toolo-alternative'
    )
    expect(joined).toHaveProperty('error')
  })

  test('an old name only the catalogue knows would open nothing: refused', () => {
    const entries = {
      ...contextOf().entries,
      'toolo-alternative': { formerly: ['toolo', 'tooly'] },
    }
    expect(refused({}, {}, { entries })).toContain('`tooly` opens `toolo-alternative` today')
  })

  test('the order row and the vendor baseline entry go', () => {
    expect(textOf(plan(), CATALOGUE)).toBe(
      'order:\n  - hello\n  - bakery\n  - other-alternative\n\nhandWritten:\n  hello: {}\n'
    )
    expect(JSON.parse(textOf(plan(), BASELINE) ?? '')).toEqual(['other-alternative'])
  })
})

describe('the ready mark and the import page', () => {
  const ORDER = 'order:\n  - hello\n  - bakery\n  - toolo-alternative\n  - other-alternative\n'
  const folded = (rows: string) => {
    const result = plan({ [CATALOGUE]: `${ORDER}${rows}` })
    expect(result.refusals).toEqual([])
    expect(textOf(result, CATALOGUE)).toStartWith(ORDER.replace('  - toolo-alternative\n', ''))
    return {
      rows: textOf(result, CATALOGUE)?.slice(ORDER.length - '  - toolo-alternative\n'.length),
      notes: result.catalogue.join('\n'),
    }
  }

  test('the folded template leaves the ready list, and gives its mark to nobody', () => {
    for (const [before, after] of [
      ['ready: [toolo-alternative, bakery]\n', 'ready: [bakery]\n'],
      ['ready: [toolo-alternative] # none\n', 'ready: [] # none\n'],
      ['ready:\n  - bakery\n  - toolo-alternative\n', 'ready:\n  - bakery\n'],
      ['ready:\n  - toolo-alternative\n', 'ready: []\n'],
    ] as const) {
      expect(folded(before)).toEqual({
        rows: after,
        notes: expect.stringContaining('gives `bakery` no mark'),
      })
    }
    expect(folded('ready: []\n')).toEqual({ rows: 'ready: []\n', notes: '' })
    expect(folded('ready: [bakery]\n')).toEqual({ rows: 'ready: [bakery]\n', notes: '' })
  })

  test('the target keeps its own import page, and the folded one’s goes', () => {
    const { rows, notes } = folded(
      'bringIn:\n  toolo-alternative: /loaves\n  # Its own.\n  bakery: /bring-in\n'
    )
    expect(rows).toBe('bringIn:\n  # Its own.\n  bakery: /bring-in\n')
    expect(notes).toContain('`bakery` keeps /bring-in')
  })

  test('a target with no import page takes the folded one’s', () => {
    const { rows, notes } = folded(
      'bringIn:\n  other-alternative: /x\n  toolo-alternative: /loaves\n'
    )
    expect(rows).toBe('bringIn:\n  other-alternative: /x\n  bakery: /loaves\n')
    expect(notes).toContain('refuses it until `bakery` has that page')
  })

  test('the report says what became of both', () => {
    const rows = 'ready: [toolo-alternative]\nbringIn:\n  toolo-alternative: /loaves\n'
    const report = renderMerge(plan({ [CATALOGUE]: `${ORDER}${rows}` }), options())
    expect(report).toContain('gives `bakery` no mark')
    expect(report).toContain('/loaves')
  })

  test('a shape the edit does not know is refused, naming the key', () => {
    for (const [key, rows] of [
      ['ready', 'ready:\n  [bakery, toolo-alternative]\n'],
      ['bringIn', 'bringIn: { toolo-alternative: /loaves }\n'],
    ] as const) {
      expect(refused({}, { [CATALOGUE]: `${ORDER}${rows}` })).toContain(
        `\`${key}\` is written in a shape`
      )
    }
    // One the edit would break outright names the file.
    expect(refused({}, { [CATALOGUE]: `${ORDER}ready: [\n  toolo-alternative,\n]\n` })).toContain(
      `${CATALOGUE} is written in a shape`
    )
  })
})

describe('the files', () => {
  test('everything kept: the specs move in, a taken name gets a number', () => {
    expect(plan().moves).toEqual([
      { from: `${SPECS}/toolo/toolo.spec.ts`, to: `${SPECS}/bakery/bakery-2.spec.ts` },
      { from: `${SPECS}/toolo/loaves.spec.ts`, to: `${SPECS}/bakery/loaves.spec.ts` },
      { from: `${SPECS}/toolo/shop.ts`, to: `${SPECS}/bakery/shop.ts` },
      { from: `${STORIES}/toolo/research`, to: `${STORIES}/bakery/research/toolo` },
    ])
    expect(plan().removals).toEqual([
      `${OVERLAYS}/toolo-alternative`,
      'src/templates/toolo-alternative',
      `${STORIES}/toolo/stories.md`,
    ])
  })

  test('a spec file moves for one survivor, with its helper; the others go', () => {
    const result = plan({}, { keep: BAKING })
    expect(result.moves.map(({ from }) => from)).toEqual([
      `${SPECS}/toolo/loaves.spec.ts`,
      `${SPECS}/toolo/shop.ts`,
      `${STORIES}/toolo/research`,
    ])
    expect(result.removals).toContain(`${SPECS}/toolo/toolo.spec.ts`)
  })

  test('nothing kept: every spec and helper goes, the study stays', () => {
    const result = plan({}, { keep: new Set() })
    expect(result.moves.map(({ from }) => from)).toEqual([`${STORIES}/toolo/research`])
    expect(result.removals).toContain(`${SPECS}/toolo/shop.ts`)
    expect(result.ids.size).toBe(0)
  })

  test('a helper whose name is taken is refused, never written over', () => {
    expect(refused({}, { [`${SPECS}/bakery/shop.ts`]: '' })).toContain('shop.ts already exists')
  })

  test('surviving stories follow the target’s own, their ids and links with them', () => {
    const text = textOf(plan({}, { keep: BAKING }), `${STORIES}/bakery/stories.md`) ?? ''
    expect(text.startsWith(BASE[`${STORIES}/bakery/stories.md`]?.trimEnd() ?? '-')).toBe(true)
    expect(text).toContain('## US-TEMPLATE-BAKERY-002: Baking')
    expect(text).toContain('| APP-TEMPLATE-BAKERY-003 | works |')
    expect(text).toContain('| APP-TEMPLATE-BAKERY-DAT-REGRESSION | works |')
    expect(text).toContain('`specs/templates/bakery/loaves.spec.ts`')
    expect(text).toContain('[here](research/toolo/study.md)')
    expect(text).not.toContain(
      'Opening\n\n| Spec ID | Criterion |\n| ------- | --------- |\n| APP-TEMPLATE-TOOLO'
    )
  })

  test('the blank lines and rules that end the target’s stories make way for one rule', () => {
    const path = `${STORIES}/bakery/stories.md`
    const own = (BASE[path] ?? '').replace(/\n---\n$/, '').trimEnd()
    const joined = (end: string): string =>
      textOf(plan({ [path]: `${own}${end}` }, { keep: BAKING }), path) ?? ''
    const expected = joined('')
    expect(expected).toContain(`${own}\n\n---\n\n## US-TEMPLATE-BAKERY-002: Baking`)
    for (const end of ['\n', '\n---', '\n\n---  \n', '\n \n --- \n\n---\n']) {
      expect(joined(end)).toBe(expected)
    }
    // Long repetitive endings take linear time, and a line of words stops them.
    for (const run of ['\n'.repeat(20_000), '\n---'.repeat(20_000), '\n \n---\n'.repeat(20_000)]) {
      expect(joined(run)).toBe(expected)
      expect(joined(`${run}\nThe end`)).toContain(`${run}\nThe end\n\n---\n\n## US-`)
    }
  })

  test('a file that moves deeper keeps its links', () => {
    expect(textOf(plan(), `${STORIES}/bakery/research/toolo/study.md`)).toContain(
      '[the stories](../../stories.md)'
    )
  })

  test('a regression the target already has keeps its old id and is listed', () => {
    const result = plan()
    expect(textOf(result, `${SPECS}/bakery/bakery-2.spec.ts`)).toContain(
      'APP-TEMPLATE-TOOLO-REGRESSION'
    )
    expect(result.undecided).toContainEqual(
      expect.objectContaining({
        before: { path: `${SPECS}/toolo/toolo.spec.ts`, line: 3 },
        after: { path: `${SPECS}/bakery/bakery-2.spec.ts`, line: 3 },
        reason: 'regression',
      })
    )
  })

  test('the content of the two overlays is compared, never moved', () => {
    expect(plan().content).toEqual({
      onlyFolded: ['tree/config/tables/loaves.yaml'],
      differs: ['tree/app.yaml'],
      same: 1,
      migrate: { added: ['Toolo'], kept: [] },
    })
  })
})

describe('the "Coming from" entries', () => {
  const manifest = `${OVERLAYS}/bakery/template.yaml`
  const theirs = `${OVERLAYS}/toolo-alternative/template.yaml`

  test('the folded ones follow the target’s own, their references with them', () => {
    const result = plan({
      [theirs]: 'title: Stock\nmigrate:\n  tool: Toolo\n  steps:\n    - init toolo-alternative\n',
    })
    expect(textOf(result, manifest)).toBe(
      'title: Stock\nmigrate:\n  - tool: Brew\n  - tool: Toolo\n    steps:\n      - init bakery\n'
    )
  })

  test('a line to read is given where it is today, then where it goes', () => {
    const result = plan({
      [theirs]: 'title: Stock\nmigrate:\n  tool: Toolo\n  notes: The Toolo template has more.\n',
    })
    expect(result.undecided).toContainEqual(
      expect.objectContaining({
        before: expect.objectContaining({ path: theirs, line: 4 }),
        after: { path: manifest, line: 5 },
        reason: 'speaks',
      })
    )
  })

  test('a tool the target explains already keeps the target’s words', () => {
    const result = plan({ [theirs]: 'migrate:\n  tool: brew\n  steps: [other]\n' })
    expect(textOf(result, manifest)).toBeUndefined()
    expect(result.content.migrate).toEqual({ added: [], kept: ['brew'] })
    const text = renderMerge(result, options({ dryRun: false }), 'abc123')
    expect(text).toContain('Already told by the target, left as it is: brew.')
    expect(text).toContain(`git show abc123:${theirs}`)
  })

  test('a shape the edit does not know is refused, and so is a peer holding the file', () => {
    expect(refused({}, { [manifest]: 'migrate: { tool: Brew }\n' })).toContain(
      `${manifest}: its \`migrate\` is written in a shape this command cannot edit`
    )
    expect(refused({ skip: [manifest] })).toContain('not one without that file')
  })
})

describe('the lines elsewhere', () => {
  test('ids, paths and slugs follow', () => {
    const doc = 'docs/x.md'
    expect(merged(doc, 'APP-TEMPLATE-TOOLO-002 in specs/templates/toolo/loaves.spec.ts\n')).toBe(
      'APP-TEMPLATE-BAKERY-004 in specs/templates/bakery/loaves.spec.ts\n'
    )
    expect(merged(doc, 'See `src/templates/toolo-alternative/app.yaml`.\n')).toBe(
      'See `src/templates/bakery/app.yaml`.\n'
    )
    expect(merged('docs/user-stories/x.md', '[t](template-apps/toolo/stories.md)\n')).toBe(
      '[t](template-apps/bakery/stories.md)\n'
    )
  })

  test('a name leaves the list the target is already in', () => {
    const list = "const X = [\n  'bakery',\n  'other-alternative',\n  'toolo-alternative',\n]\n"
    expect(merged('eslint/x.ts', list)).toBe(
      "const X = [\n  'bakery',\n  'other-alternative',\n]\n"
    )
    expect(merged('x.json', '[\n  "bakery",\n  "toolo-alternative"\n]\n')).toBe(
      '[\n  "bakery"\n]\n'
    )
  })

  test('alone in its list, the name becomes the target', () => {
    expect(merged('eslint/x.ts', "const X = [\n  'toolo-alternative',\n]\n")).toBe(
      "const X = [\n  'bakery',\n]\n"
    )
  })

  test('an entry about the folded template is a person’s to join', () => {
    for (const line of [
      '| `toolo-alternative` | Toolo |',
      '- **toolo-alternative**: a shop.',
      '  "toolo-alternative": {',
      "    slug: 'toolo-alternative',",
    ]) {
      expect(merged('docs/x.md', line)).toBe(line)
      expect(listed('docs/x.md', line)).toEqual([[1, 'entry']])
    }
  })

  test('a line that would say the target twice is left', () => {
    const both = 'Pick `bakery` or `toolo-alternative`.'
    expect(merged('docs/x.md', both)).toBe(both)
    expect(listed('docs/x.md', both)).toEqual([[1, 'twin']])
    const repeated =
      'init --template bakery   # Brew\ninit --template toolo-alternative   # Toolo\n'
    expect(listed('docs/x.md', repeated)).toEqual([[2, 'twin']])
  })

  test('a file or an id that does not survive is left and listed', () => {
    const gone = 'src/templates/toolo-alternative/config/tables/loaves.yaml'
    expect(listed('docs/x.md', gone)).toEqual([[1, 'gone']])
    const only = { keep: BAKING }
    expect(listed('docs/x.md', 'APP-TEMPLATE-TOOLO-001', only)).toEqual([[1, 'droppedId']])
    expect(listed('docs/x.md', 'specs/templates/toolo/toolo.spec.ts', only)).toEqual([[1, 'gone']])
  })

  test('a decision record keeps its words, its ids and paths follow', () => {
    const path = 'docs/user-stories/decisions.md'
    expect(merged(path, 'The toolo-alternative template, `APP-TEMPLATE-TOOLO-002`.\n')).toBe(
      'The toolo-alternative template, `APP-TEMPLATE-BAKERY-004`.\n'
    )
  })

  test('nothing of the folded template is left unsaid', () => {
    const result = plan({
      'docs/x.md':
        'toolo-alternative\nAPP-TEMPLATE-TOOLO-001 to 003\nspecs/templates/toolo/no.ts\n',
    })
    const said = new Set(result.undecided.map(({ after }) => `${after.path}:${after.line}`))
    const unsaid = result.edits
      .filter(({ path }) => path !== `${OVERLAYS}/bakery/overlay.yaml`)
      .flatMap(({ path, text }) =>
        text
          .split('\n')
          .flatMap((line, index) =>
            /toolo-alternative|TEMPLATE-TOOLO|templates\/toolo|template-apps\/toolo/.test(line) &&
            !said.has(`${path}:${index + 1}`)
              ? [`${path}:${index + 1}: ${line}`]
              : []
          )
      )
    expect(unsaid).toEqual([])
  })
})

describe('the refusals', () => {
  test('a folded slug that is no template, or no longer one', () => {
    expect(refused({ folded: 'nope' })).toContain('`nope` is not a template')
    expect(refused({ folded: 'toolo' })).toContain('a former name of `toolo-alternative`')
    expect(refused({ folded: 'hello' })).toContain('has no overlay')
  })

  test('a target that does not exist yet says which command makes it', () => {
    expect(refused({ target: 'kitchen' })).toContain('bun run template:rename <slug> kitchen')
    expect(refused({ target: 'brew' })).toContain('a former name of `bakery`')
  })

  test('a fold into itself, or into a template still named after its tool', () => {
    expect(refused({ target: 'toolo-alternative' })).toContain('cannot be folded into itself')
    expect(refused({ target: 'other-alternative' })).toContain('named after Other')
  })

  test('uncommitted work that would go with the template', () => {
    expect(refused({}, {}, { dirty: [`${SPECS}/toolo/new.spec.ts`] })).toContain('uncommitted')
  })

  test('a skip that is unknown, that goes, or that the merge needs', () => {
    expect(refused({ skip: ['docs/nope.md'] })).toContain('no such tracked path')
    expect(refused({ skip: [`${SPECS}/toolo`] })).toContain('goes')
    expect(refused({ skip: [CATALOGUE] })).toContain('not one without that file')
  })

  test('a skipped file is left as it is and its lines are listed', () => {
    const result = plan({ 'docs/x.md': 'a\nAPP-TEMPLATE-TOOLO-002\n' }, { skip: ['docs/x.md'] })
    expect(textOf(result, 'docs/x.md')).toBeUndefined()
    expect(result.skipped).toEqual([
      { path: 'docs/x.md', lines: [{ line: 2, text: 'APP-TEMPLATE-TOOLO-002' }] },
    ])
  })
})

describe('renderMerge', () => {
  test('a dry run with no answer says so and ends with the list to choose from', () => {
    const text = renderMerge(plan({}, { keep: undefined }), options({ keep: undefined }))
    expect(text).toContain('(dry run, nothing written)')
    expect(text).toContain('Nobody has said which specs and stories survive')
    expect(text.trimEnd().split('\n').at(-1)).toBe('APP-TEMPLATE-TOOLO-003  slices')
    expect(text).not.toContain('Before you commit:')
  })

  test('it names what a person owes: the content, the added steps to re-read, the regressions', () => {
    const text = renderMerge(plan(), options({ dryRun: false }), 'abc123')
    expect(text).toContain(`git show abc123:${OVERLAYS}/toolo-alternative/<path>`)
    expect(text).toContain('Added the entry of: Toolo.')
    expect(text).toContain('still speak of the demo of `toolo-alternative`')
    expect(text).toContain(`Rebuild the @regression of:\n  ${SPECS}/bakery/bakery-2.spec.ts`)
    expect(text).toContain('check-sql-read-shape.ts --update-baseline')
    expect(text).toContain('Before you commit:')
    expect(text).toContain('cargo test --manifest-path desktop/src-tauri/Cargo.toml --locked')
  })

  test('a refusal writes nothing and says so', () => {
    const text = renderMerge(plan({}, { target: 'kitchen' }), options({ target: 'kitchen' }))
    expect(text).toStartWith(
      'template:merge toolo-alternative into kitchen: refused, nothing written.'
    )
  })
})
