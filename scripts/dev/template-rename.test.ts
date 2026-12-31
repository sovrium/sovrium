/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseRenameArgs, renderReport } from './template-rename'
import {
  editOverlayNames,
  importPlace,
  movedPath,
  planRename,
  relocate,
  type RenameContext,
  type RenameOptions,
} from './template-rename-plan'
import { restoreSortedRuns } from './template-rename-text'
import type { UndecidedReason } from './template-rename-text'

// Two invented tools: `Toolo`, and `Brew`, whose name is also an everyday word.
const VENDORS = [
  { name: 'Toolo', importTools: ['toolo'] },
  { name: 'Brew', importTools: ['brew'], onlyAs: ['brew.com'] },
  { name: 'Other', importTools: ['other'] },
]

const OVERLAYS = 'scripts/build/template-sources/overlays'
const CATALOGUE = 'scripts/build/template-sources/catalog.yaml'
const BASELINE = 'scripts/baselines/vendor-named-templates.json'
const STORIES = 'docs/user-stories/template-apps'

const overlayOf = (tool: string, extra = ''): string =>
  `# Stock for a small shop.\narchetype: tables-base\nname: '${tool} alternative'\n` +
  `importFrom: [${tool.toLowerCase()}]\n${extra}formerly: [${tool.toLowerCase()}]\njobs:\n  need: x\n`

type Files = Readonly<Record<string, string>>

const BASE: Files = {
  [CATALOGUE]:
    '# The order.\norder:\n  - hello\n  - toolo-alternative\n  - brew-alternative\n  - other-alternative\n\nhandWritten:\n  hello: {}\n',
  [BASELINE]: '[\n  "brew-alternative",\n  "other-alternative",\n  "toolo-alternative"\n]\n',
  [`${OVERLAYS}/toolo-alternative/overlay.yaml`]: overlayOf('Toolo', 'replaces: [bakery]\n'),
  [`${OVERLAYS}/toolo-alternative/template.yaml`]:
    'title: Stock\npositioning: A self-hosted alternative to Toolo.\nmigrate:\n  tool: Toolo\n  steps:\n    - Open Toolo and export.\nnotes: Unlike Toolo, one file.\n',
  [`${OVERLAYS}/brew-alternative/overlay.yaml`]: overlayOf('Brew'),
  [`${OVERLAYS}/other-alternative/overlay.yaml`]: overlayOf('Other', 'replaces: [kiosk, stall]\n'),
  'src/templates/toolo-alternative/app.yaml': 'name: app # toolo-alternative\n',
  'src/templates/brew-alternative/app.yaml': 'name: app\n',
  'src/templates/other-alternative/app.yaml': 'name: app\n',
  'specs/templates/toolo/toolo.spec.ts': "test('APP-TEMPLATE-TOOLO-001: it opens', () => {})\n",
  'specs/templates/brew/brew.spec.ts': 'const x = 1\n',
  'specs/templates/other/other.spec.ts': 'const x = 1\n',
  [`${STORIES}/toolo/stories.md`]: '# Toolo-alternative template\n',
  [`${STORIES}/brew/stories.md`]: '# Brew-alternative template\n',
  [`${STORIES}/other/stories.md`]: '# Other-alternative template\n',
}

const contextOf = (files: Files, absent: readonly string[] = []): RenameContext => {
  const all = Object.fromEntries(
    Object.entries({ ...BASE, ...files }).filter(([path]) => !absent.includes(path))
  )
  const tracked = Object.keys(all)
  return {
    order: ['hello', 'toolo-alternative', 'brew-alternative', 'other-alternative'],
    entries: {
      hello: {},
      'toolo-alternative': { importFrom: ['toolo'], replaces: ['bakery'], formerly: ['toolo'] },
      'brew-alternative': { importFrom: ['brew'], formerly: ['brew'] },
      'other-alternative': {
        importFrom: ['other'],
        replaces: ['kiosk', 'stall'],
        formerly: ['other'],
      },
    },
    vendors: VENDORS,
    tracked,
    exists: (path) => tracked.some((file) => file === path || file.startsWith(`${path}/`)),
    read: (path) => all[path],
  }
}

const options = (over: Partial<RenameOptions> = {}): RenameOptions => ({
  oldSlug: 'toolo-alternative',
  jobSlug: 'bakery',
  skip: [],
  dryRun: true,
  ...over,
})

const plan = (files: Files = {}, over: Partial<RenameOptions> = {}) =>
  planRename(options(over), contextOf(files))

/** One extra file's text once renamed; its own text when nothing in it changed. */
const renamed = (path: string, text: string, over: Partial<RenameOptions> = {}): string =>
  plan({ [path]: text }, over).edits.find((edit) => edit.path === path)?.text ?? text

/** The reasons listed for one extra file, as `line reason`. */
const listed = (
  path: string,
  text: string,
  over: Partial<RenameOptions> = {}
): readonly (readonly [number, UndecidedReason])[] =>
  plan({ [path]: text }, over)
    .undecided.filter((entry) => entry.path === path)
    .map(({ line, reason }) => [line, reason] as const)

/** The refusals of a rename, once it is known to plan nothing else. */
const refused = (over: Partial<RenameOptions>, files: Files = {}, absent: string[] = []) => {
  const result = planRename(options(over), contextOf(files, absent))
  expect(result.moves).toEqual([])
  expect(result.edits).toEqual([])
  return result.refusals.join('\n')
}

describe('parseRenameArgs', () => {
  test('two slugs, a dry run and repeated skips', () => {
    expect(
      parseRenameArgs(['a-alternative', 'b', '--skip', './x.md', '--dry-run', '--skip', 'docs/y/'])
    ).toEqual({
      options: { oldSlug: 'a-alternative', jobSlug: 'b', skip: ['x.md', 'docs/y'], dryRun: true },
    })
  })

  test('a missing slug, a third one, an unknown flag and a bare --skip are errors', () => {
    expect(parseRenameArgs(['a'])).toHaveProperty('error')
    expect(parseRenameArgs(['a', 'b', 'c'])).toHaveProperty('error')
    expect(parseRenameArgs(['a', 'b', '--force'])).toEqual({ error: 'unknown flag --force' })
    expect(parseRenameArgs(['a', 'b', '--skip', '--dry-run'])).toHaveProperty('error')
  })
})

describe('the moves', () => {
  test('the four directories, then the storyline spec', () => {
    expect(plan().moves).toEqual([
      { from: `${OVERLAYS}/toolo-alternative`, to: `${OVERLAYS}/bakery` },
      { from: 'src/templates/toolo-alternative', to: 'src/templates/bakery' },
      { from: 'specs/templates/toolo', to: 'specs/templates/bakery' },
      { from: `${STORIES}/toolo`, to: `${STORIES}/bakery` },
      { from: 'specs/templates/bakery/toolo.spec.ts', to: 'specs/templates/bakery/bakery.spec.ts' },
    ])
  })

  test('a file is written where the moves put it', () => {
    const { moves } = plan()
    expect(movedPath('specs/templates/toolo/toolo.spec.ts', moves)).toBe(
      'specs/templates/bakery/bakery.spec.ts'
    )
    expect(movedPath('specs/templates/toolo/helper.ts', moves)).toBe(
      'specs/templates/bakery/helper.ts'
    )
    expect(movedPath('specs/templates/toolo-more/x.ts', moves)).toBe(
      'specs/templates/toolo-more/x.ts'
    )
  })
})

describe('the template sources', () => {
  test('the overlay gains the old slug and loses the job slug, nothing else moves', () => {
    const edit = plan().edits.find(({ path }) => path.endsWith('toolo-alternative/overlay.yaml'))
    expect(edit?.text).toBe(
      overlayOf('Toolo').replace('formerly: [toolo]', 'formerly: [toolo, toolo-alternative]')
    )
  })

  test('a job slug another overlay replaces leaves that list only', () => {
    const { edits } = plan({}, { jobSlug: 'kiosk' })
    expect(edits.find(({ path }) => path.endsWith('other-alternative/overlay.yaml'))?.text).toBe(
      overlayOf('Other', 'replaces: [stall]\n')
    )
    expect(
      edits.find(({ path }) => path.endsWith('toolo-alternative/overlay.yaml'))?.text
    ).toContain('replaces: [bakery]\nformerly: [toolo, toolo-alternative]')
  })

  test('a list written one name per line, and an overlay with no former name', () => {
    expect(
      editOverlayNames('name: x\nreplaces:\n  - a\n  - b\ntopics: [t]\njobs: {}\n', {
        addFormer: 'old',
        dropReplaced: 'a',
      })
    ).toEqual({ text: 'name: x\nreplaces: [b]\ntopics: [t]\nformerly: [old]\njobs: {}\n' })
  })

  test('a shape it cannot edit is an error, never a silent no-op', () => {
    expect(
      editOverlayNames('{ name: x, replaces: [a], topics: [t] }\n', { dropReplaced: 'a' })
    ).toHaveProperty('error')
  })

  test('the catalogue keeps its order and comments; the ratchet drops the slug', () => {
    const { edits } = plan()
    expect(edits.find(({ path }) => path === CATALOGUE)?.text).toBe(
      BASE[CATALOGUE]?.replace('- toolo-alternative', '- bakery')
    )
    expect(edits.find(({ path }) => path === BASELINE)?.text).toBe(
      '[\n  "brew-alternative",\n  "other-alternative"\n]\n'
    )
  })

  test('the ready mark and the import page follow the template to its new name', () => {
    for (const ready of [
      'ready: [brew-alternative, toolo-alternative]\n',
      'ready:\n  - toolo-alternative # passed\n  - brew-alternative\n',
      'ready: []\n',
    ]) {
      const catalogue = `${BASE[CATALOGUE]}\n${ready}\nbringIn:\n  brew-alternative: /kegs\n  toolo-alternative: /bring-in\n`
      expect(renamed(CATALOGUE, catalogue)).toBe(
        catalogue.replaceAll('toolo-alternative', 'bakery')
      )
    }
  })

  test('an import page named after the template is renamed with the page itself', () => {
    const rows = 'bringIn:\n  toolo-alternative: /toolo-alternative/new\n'
    const page = `${OVERLAYS}/toolo-alternative/tree/pages/new.yaml`
    const { edits } = plan({
      [CATALOGUE]: `${BASE[CATALOGUE]}${rows}`,
      [page]: 'path: /toolo-alternative/new\n',
    })
    expect(edits.find(({ path }) => path === CATALOGUE)?.text).toEndWith('  bakery: /bakery/new\n')
    expect(edits.find(({ path }) => path === page)?.text).toBe('path: /bakery/new\n')
  })

  test('a catalogue row the edit would leave under the old name is refused', () => {
    // A line that calls the name an old one is held for a person, the row on it too.
    for (const [key, rows] of [
      ['ready', 'ready:\n  - toolo-alternative # the former stock app\n'],
      ['bringIn', 'bringIn:\n  toolo-alternative: /bring-in # the old page\n'],
    ] as const) {
      expect(refused({}, { [CATALOGUE]: `${BASE[CATALOGUE]}\n${rows}` })).toContain(
        `\`${key}\` is written in a shape`
      )
    }
  })
})

describe('the references', () => {
  test('the slug as a whole token, whatever holds it', () => {
    expect(
      renamed(
        'docs/a.md',
        '[`toolo-alternative`](src/templates/toolo-alternative) toolo-alternative/x'
      )
    ).toBe('[`bakery`](src/templates/bakery) bakery/x')
    expect(renamed('src/a.json', '"list-window template:toolo-alternative x.y"')).toBe(
      '"list-window template:bakery x.y"'
    )
    expect(renamed('src/a.ts', 'my-toolo-alternative toolo-alternative-2')).toBe(
      'my-toolo-alternative toolo-alternative-2'
    )
  })

  test('the slug spelled with the capitals of the tool, a title keeping its capital', () => {
    expect(
      renamed('docs/a.md', '# Toolo-alternative template\nthe Toolo-alternative template')
    ).toBe('# Bakery template\nthe bakery template')
  })

  test('its paths and ids, never the bare name', () => {
    expect(
      renamed(
        'docs/a.md',
        'specs/templates/toolo/toolo.spec.ts specs/templates/toolo/x.ts template-apps/toolo templates/toolo/y.spec.ts'
      )
    ).toBe(
      'specs/templates/bakery/bakery.spec.ts specs/templates/bakery/x.ts template-apps/bakery templates/bakery/y.spec.ts'
    )
    expect(
      renamed('docs/a.md', 'APP-TEMPLATE-TOOLO-VEW-001 US-TEMPLATE-TOOLO APP-TEMPLATE-TOOLOS-1')
    ).toBe('APP-TEMPLATE-BAKERY-VEW-001 US-TEMPLATE-BAKERY APP-TEMPLATE-TOOLOS-1')
    const bare = "import { toolo } from './toolo' // src/templates/toolo CLI-IMPORT-TOOLO-001 Toolo"
    expect(renamed('src/a.ts', bare)).toBe(bare)
  })

  test('a spec name two files carry is rewritten only where it is ours', () => {
    const files = {
      'specs/cli/import/toolo.spec.ts': 'const x = 1\n',
      'docs/a.md': 'see `toolo.spec.ts`\n`APP-TEMPLATE-TOOLO-001` (`toolo.spec.ts`)',
    }
    const result = plan(files)
    expect(result.edits.find(({ path }) => path === 'docs/a.md')?.text).toBe(
      'see `toolo.spec.ts`\n`APP-TEMPLATE-BAKERY-001` (`bakery.spec.ts`)'
    )
    expect(result.undecided.find(({ path }) => path === 'docs/a.md')?.reason).toBe('specName')
    expect(renamed('docs/a.md', 'see `toolo.spec.ts`')).toBe('see `bakery.spec.ts`')
  })

  test('a relative link follows the stories; a link in a dated record is listed', () => {
    expect(renamed(`${STORIES}/index.md`, '[a](toolo/stories.md) [b](../toolo/x.md)')).toBe(
      '[a](bakery/stories.md) [b](../toolo/x.md)'
    )
    const dated = `${STORIES}/programme/2026-11-24/notes.md`
    expect(renamed(dated, '[a](../../toolo/stories.md)')).toBe('[a](../../toolo/stories.md)')
    expect(listed(dated, '[a](../../toolo/stories.md)')).toEqual([[1, 'link']])
  })

  test('a decision record: its ids and paths follow, its prose does not', () => {
    expect(
      renamed(
        'docs/user-stories/decisions.md',
        'toolo-alternative is new. APP-TEMPLATE-TOOLO-001, specs/templates/toolo/'
      )
    ).toBe('toolo-alternative is new. APP-TEMPLATE-BAKERY-001, specs/templates/bakery/')
  })

  test('a sorted list stays sorted, an unsorted one keeps its order, commas stay in place', () => {
    expect(renamed('eslint/a.ts', "  'hello',\n  'toolo-alternative',\n  'zebra'\n")).toBe(
      "  'bakery',\n  'hello',\n  'zebra'\n"
    )
    expect(restoreSortedRuns(["'b',", "'a'"], ["'c',", "'a'"])).toEqual(["'c',", "'a'"])
  })

  test('a comment in a column stays in its column', () => {
    expect(
      renamed('docs/a.md', 'list                      # a\nx toolo-alternative       # b')
    ).toBe('list                      # a\nx bakery                  # b')
  })
})

describe('what is left alone', () => {
  test('snapshots, captures, history, dated records and generated files', () => {
    const text = 'toolo-alternative\n'
    const files = Object.fromEntries(
      [
        'scripts/baselines/config-corpus/0.51/toolo-alternative.yaml',
        'scripts/baselines/config-corpus.json',
        'scripts/baselines/import-sources/toolo/1/facts.md',
        'CHANGELOG.public.md',
        'docs/reviews/2026-11-24/a.md',
        'src/x/y.generated.ts',
        'SPEC-PROGRESS.md',
        'src/templates/catalog.json',
      ].map((path) => [path, text])
    )
    const result = plan(files)
    expect(result.edits.filter(({ path }) => path in files)).toEqual([])
    const left = result.leftAlone.flatMap((group) => group.files)
    expect(left).toEqual(expect.arrayContaining(Object.keys(files)))
    expect(result.leftAlone.every(({ reason }) => reason.length > 0)).toBe(true)
    expect(result.edits.some(({ path }) => path.startsWith('src/templates/'))).toBe(false)
  })

  test('the gate that refuses vendor names, and its tests, keep the names they refuse', () => {
    const files = {
      'scripts/lib/template-vendors.test.ts': "vendorInSlug('toolo-alternative')\n",
      'scripts/drift/check-competitor-names.ts': "const EXCUSED = new Set(['toolo-alternative'])\n",
      'scripts/drift/check-competitor-names.test.ts': "surfaces({ slug: 'toolo-alternative' })\n",
    }
    const result = plan({
      ...files,
      'scripts/drift/check-other.ts': "const a = 'toolo-alternative'",
    })
    expect(result.edits.filter(({ path }) => path in files)).toEqual([])
    expect(result.edits.some(({ path }) => path === 'scripts/drift/check-other.ts')).toBe(true)
    expect(
      result.leftAlone.find(({ reason }) => reason.startsWith('names a vendor on purpose'))?.files
    ).toEqual(Object.keys(files))
  })

  test('a skipped file is not edited, and every line owed there is given', () => {
    const files = { 'docs/held.md': 'one\n`toolo-alternative`\nthe toolo template\n' }
    const result = plan(files, { skip: ['docs/held.md'] })
    expect(result.edits.some(({ path }) => path === 'docs/held.md')).toBe(false)
    expect(result.skipped).toEqual([
      {
        path: 'docs/held.md',
        lines: [
          { line: 2, text: '`toolo-alternative`' },
          { line: 3, text: 'the toolo template' },
        ],
      },
    ])
  })
})

describe('what a person decides', () => {
  test('the job slug as a retired name: kept as written, and listed', () => {
    const map = "const RETIRED = {\n  bakery: 'toolo-alternative',\n}\n"
    expect(renamed('specs/a.ts', map)).toBe(map)
    expect(listed('specs/a.ts', map)).toEqual([[2, 'retired']])
    const table = '| bakery, shop | toolo-alternative |\n| `bakery` | **toolo-alternative** |'
    expect(renamed('docs/a.md', table)).toBe(table)
    expect(listed('docs/a.md', table)).toEqual([
      [1, 'retired'],
      [2, 'retired'],
    ])
    expect(listed('docs/b.md', 'the former `bakery` template drew it')).toEqual([[1, 'formerJob']])
  })

  test('the job word in a sentence beside the slug is not a retired name', () => {
    expect(renamed('docs/a.md', '- **toolo-alternative**: a bakery and its stock')).toBe(
      '- **bakery**: a bakery and its stock'
    )
  })

  test('a job slug that was never retired is not looked for', () => {
    expect(
      listed('specs/a.ts', "  repairs: 'toolo-alternative',\n", { jobSlug: 'repairs' })
    ).toEqual([])
  })

  test('a table of former names is rewritten, and owes a row', () => {
    const path = 'specs/a.ts'
    expect(renamed(path, "  toolo: 'toolo-alternative',\n")).toBe("  toolo: 'bakery',\n")
    expect(listed(path, "  toolo: 'toolo-alternative',\n")).toEqual([[1, 'former']])
  })

  test('a line about old names keeps the old slug', () => {
    const line = "const old = ['toolo-alternative']"
    expect(renamed('src/a.test.ts', line)).toBe(line)
    expect(listed('src/a.test.ts', line)).toEqual([[1, 'oldName']])
  })

  test('the slug inside a longer word, and an id prefix already taken', () => {
    expect(listed('src/a.ts', 'const TOOLO_ALTERNATIVE = 1')).toEqual([[1, 'embedded']])
    expect(listed('docs/a.md', 'APP-TEMPLATE-BAKERY-001')).toEqual([[1, 'idInUse']])
  })

  test('outside its directories, only lines about the template', () => {
    const text = [
      'Toolo alternative',
      'a self-hosted alternative to Toolo',
      'the toolo template',
      'sovrium import --from toolo',
      'Toolo returns a date as text',
      "const TOOLS = ['toolo', 'other']",
      '  toolo: {',
      "    slug: 'toolo-alternative',",
      "await expectTemplate(page, 'toolo')",
      "templateForImportTool(catalog, 'toolo')",
    ].join('\n')
    expect(listed('specs/a.ts', text)).toEqual([
      [1, 'speaks'],
      [2, 'speaks'],
      [3, 'speaks'],
      [7, 'key'],
      [9, 'key'],
    ])
    expect(plan({ 'specs/a.ts': text }).importFacts.lines).toBeGreaterThanOrEqual(4)
  })

  test('inside its directories, every mention but the import facts', () => {
    const manifest = `${OVERLAYS}/toolo-alternative/template.yaml`
    expect(listed(manifest, BASE[manifest] ?? '')).toEqual([
      [2, 'speaks'],
      [7, 'own'],
    ])
    const stories = [
      'It proves the Toolo way of working',
      'sovrium import fetch toolo:<host>',
      'export TOOLO_TOKEN=x for Toolo',
      'No spec calls Toolo.',
      'a Toolo database lands beside it',
    ].join('\n')
    expect(listed(`${STORIES}/toolo/stories.md`, stories)).toEqual([[1, 'own']])
  })

  test('every entry of a `migrate` list is an import fact, wherever its dashes are', () => {
    const path = `${OVERLAYS}/toolo-alternative/template.yaml`
    for (const dash of ['', '  ']) {
      const text =
        `title: Stock\nmigrate:\n${dash}- tool: Toolo\n${dash}  steps:\n${dash}    - Open Toolo.\n` +
        `# The second tool.\n${dash}- tool: Brew\n${dash}  notes: |\n${dash}    Unlike Toolo, one file.\n\n` +
        'assistant: Ask about Toolo.\n'
      const lines = text.split('\n')
      const inPlace = importPlace(path, lines)
      expect(lines.flatMap((_, index) => (inPlace(index) ? [index + 1] : []))).toEqual([
        2, 3, 4, 5, 6, 7, 8, 9, 10,
      ])
      expect(listed(path, text)).toEqual([[11, 'own']])
    }
  })

  test('the study of the tool is one count', () => {
    const result = plan({ [`${STORIES}/toolo/research/study.md`]: 'Toolo has grids\nToolo, again' })
    expect(result.studyLines).toBe(2)
    expect(result.undecided.some(({ path }) => path.includes('research'))).toBe(false)
  })

  test('a tool named with an everyday word is found as a tool, not as the word', () => {
    const text = [
      'Brew a pot, then brew another.',
      'No tea left to brew.',
      'where Brew keeps its runs',
      "SECRET: 'brew-template-secret'",
      'the brew template',
      "test.step('X-001: brew template')",
    ].join('\n')
    const over = { oldSlug: 'brew-alternative', jobSlug: 'automations' }
    expect(listed(`${STORIES}/brew/stories.md`, text, over)).toEqual([
      [5, 'speaks'],
      [6, 'speaks'],
      [3, 'own'],
      [4, 'own'],
    ])
    expect(renamed('src/a.ts', 'brew the tea', over)).toBe('brew the tea')
  })
})

describe('relocate', () => {
  const entry = {
    path: 'a.ts',
    line: 5,
    reason: 'own' as const,
    text: 'x',
    source: '| Toolo  | b |',
  }

  test('a line keeps its text when the formatter moved it, and takes its new number', () => {
    expect(relocate([entry], () => 'one\ntwo\n| Toolo | b |\n')[0]?.line).toBe(3)
  })

  test('a file that was not written, or a line that is gone, keeps its number', () => {
    expect(relocate([entry], () => undefined)[0]?.line).toBe(5)
    expect(relocate([entry], () => 'nothing')[0]?.line).toBe(5)
  })
})

describe('the refusals', () => {
  test('an old slug that is unknown, already renamed or hand-written', () => {
    expect(refused({ oldSlug: 'nope' })).toContain('`nope` is not a template')
    expect(refused({ oldSlug: 'toolo' })).toContain('a former name of `toolo-alternative`')
    expect(refused({ oldSlug: 'hello' })).toContain('has no overlay')
  })

  test('a job slug that is not a job name', () => {
    expect(refused({ jobSlug: 'My_Shop' })).toContain('not kebab-case')
    expect(refused({ jobSlug: 'other-stock' })).toContain('named after Other')
    expect(refused({ jobSlug: 'stock-alternative' })).toContain('says what the template replaces')
    expect(refused({ jobSlug: 'my-alternatives' })).toContain('says what the template replaces')
  })

  test('each of the four target directories, when it exists', () => {
    for (const taken of [
      `${OVERLAYS}/bakery`,
      'src/templates/bakery',
      'specs/templates/bakery',
      `${STORIES}/bakery`,
    ]) {
      expect(refused({}, { [`${taken}/x.md`]: '' })).toContain(`${taken} already exists`)
    }
  })

  test('a source directory that is missing', () => {
    expect(refused({}, {}, ['specs/templates/toolo/toolo.spec.ts'])).toContain(
      'specs/templates/ holds no directory of `toolo-alternative`'
    )
  })

  test('a live target is a merge, with the steps it needs', () => {
    const context = contextOf({})
    const result = planRename(options(), { ...context, order: [...context.order, 'bakery'] })
    expect(result.refusals).toEqual([
      '`bakery` is already a template: this is a merge, not a rename',
    ])
    expect(result.mergeSteps.length).toBeGreaterThan(5)
    expect(renderReport(result, options())).toContain('What the merge needs, in order:')
    expect(result.edits).toEqual([])
  })

  test('a skip that is a typo, that moves, or that the rename cannot do without', () => {
    expect(refused({ skip: ['docs/nope.md'] })).toContain('no such tracked path')
    expect(refused({ skip: [`${STORIES}/toolo/stories.md`] })).toContain('moves')
    expect(refused({ skip: [CATALOGUE] })).toContain('not one without that file')
    expect(refused({ jobSlug: 'kiosk', skip: [`${OVERLAYS}/other-alternative`] })).toContain(
      'holds `kiosk`'
    )
  })
})

describe('renderReport', () => {
  test('a dry run says so, and names files where they are', () => {
    const text = renderReport(plan(), options())
    expect(text).toContain('dry run, nothing written')
    expect(text).toContain('bun run build:templates')
    expect(text).toContain('bun run build:licenses')
    expect(text).toContain(`${OVERLAYS}/toolo-alternative/template.yaml:2:`)
  })

  test('a real run names files where they went', () => {
    const files = { [`${STORIES}/toolo/notes.md`]: 'the former `bakery` template drew it' }
    const text = renderReport(plan(files), options({ dryRun: false }))
    expect(text).toContain(`${OVERLAYS}/bakery/template.yaml:2:`)
    expect(text).toContain(`${STORIES}/bakery/notes.md:1`)
    expect(text).not.toContain(`${STORIES}/toolo/notes.md:1`)
  })

  test('only a real run ends with how to commit what it left', () => {
    const real = renderReport(plan(), options({ dryRun: false }))
    const closing = real.slice(real.indexOf('Before you commit:'))
    expect(closing).toContain('git reset -q -- scripts src specs && git commit')
    expect(closing).toContain('nobody else commits in this worktree')
    expect(closing).toContain('`Competitor Name Drift` fails')
    expect(closing).toContain('cargo test --manifest-path desktop/src-tauri/Cargo.toml --locked')
    expect(renderReport(plan(), options())).not.toContain('Before you commit:')
    expect(
      renderReport(plan({}, { jobSlug: 'My_Shop' }), options({ dryRun: false }))
    ).not.toContain('Before you commit:')
  })
})
