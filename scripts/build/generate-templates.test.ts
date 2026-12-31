/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { resolveTemplateSlug } from '@/cli/commands/init/template-aliases'
import { decodeTemplateCatalog, templateForImportTool } from '@/cli/commands/templates-catalog'
import { formatText } from '../lib/format'
import {
  formatCatalogJson,
  generateTemplates,
  templateGeneratedAssets,
  TEMPLATE_SOURCES_DIR,
  TEMPLATES_FIX,
  TEMPLATES_GENERATOR,
  TemplateSourcesError,
} from './generate-templates'
import type { ImportVocabulary } from './generate-templates'

const REPO = resolve(import.meta.dir, '..', '..')
const scratch = mkdtempSync(join(tmpdir(), 'sovrium-generate-templates-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A real, decodable manifest, so the synthetic trees exercise the real decoder. */
const BARE_MANIFEST = readFileSync(join(REPO, 'src/templates/hello-world/template.yaml'), 'utf8')

const manifestFrom = (...tools: readonly string[]): string =>
  `${BARE_MANIFEST}migrate:\n${tools.map((tool) => `  - tool: ${tool}\n    steps: ['Export it.']\n`).join('')}`

/** The same, saying how to come from every tool the synthetic overlays claim. */
const MANIFEST = manifestFrom('Airtable', 'Baserow', 'Typeform')

const VOCABULARY: ImportVocabulary = {
  tools: ['airtable', 'baserow', 'typeform', 'csv'],
  fetchSources: [
    { scheme: 'airtable', tool: 'airtable' },
    { scheme: 'baserow', tool: 'baserow' },
    { scheme: 'typeform', tool: 'typeform' },
  ],
}

/** The PNG signature, a binary the generator must copy byte for byte. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff])

type Files = Readonly<Record<string, string | Buffer>>

let counter = 0
const treeOf = (files: Files): string => {
  counter += 1
  const root = join(scratch, `tree-${counter}`)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

const S = TEMPLATE_SOURCES_DIR

/** The vendor list every synthetic tree carries: `Tool`, which no import reads, and three that do. */
const VENDORS = {
  [`${S}/vendors.yaml`]:
    'vendors:\n  - name: Tool\n  - name: Airtable\n    importTools: [airtable]\n' +
    '  - name: Baserow\n    importTools: [baserow]\n  - name: Typeform\n    importTools: [typeform]\n' +
    'fileFormats: [csv]\n',
}

const catalogYaml = (order: readonly string[], handWritten = ''): string =>
  `order:\n${order.map((slug) => `  - ${slug}\n`).join('')}handWritten:${handWritten === '' ? ' {}' : `\n${handWritten}`}\n`

/** Valid jobs, as one YAML flow mapping. */
const JOBS =
  "{ need: sell, en: { name: 'Contacts', does: 'Follow each contact.' }, fr: { name: 'Contacts', does: 'Suis chaque contact.' } }"

const HELLO_JOBS =
  "{ en: { name: 'Blank page', does: 'Start from one page.' }, fr: { name: 'Page vierge', does: 'Pars d’une page.' } }"

const HELLO = `  hello:\n    name: 'Hello'\n    jobs: ${HELLO_JOBS}\n    description: 'The starter.'\n    category: 'starter'\n    topics: ['sovrium', 'starter']\n`

const overlayYaml = (fields: Readonly<Record<string, string>> = {}): string =>
  Object.entries({
    archetype: 'tables-base',
    name: "'Tool alternative'",
    description: "'A replacement for Tool.'",
    category: 'tables',
    topics: '[sovrium, tables]',
    jobs: JOBS,
    ...fields,
  })
    .map(([key, value]) => `${key}: ${value}\n`)
    .join('')

/** A minimal valid source tree: one archetype, one overlay, one handWritten entry. */
const validTree = (extra: Files = {}, overlay: Readonly<Record<string, string>> = {}): Files => ({
  [`${S}/catalog.yaml`]: catalogYaml(['hello', 'airtable'], HELLO),
  ...VENDORS,
  [`${S}/archetypes/tables-base/tree/app.yaml`]: 'name: __TOOL__\r\n',
  [`${S}/archetypes/tables-base/tree/config/tables/items.yaml`]: 'name: items # __TOOL__\n',
  [`${S}/archetypes/tables-base/tree/config/pages/home.yaml`]: 'path: /\n',
  [`${S}/archetypes/tables-base/tree/public/logo.png`]: PNG,
  [`${S}/overlays/airtable/overlay.yaml`]: overlayYaml({
    importFrom: '[airtable]',
    replaces: '[crm]',
    formerly: '[old-airtable]',
    drop: '[config/pages/home.yaml]',
    substitutions: "{ __TOOL__: 'Airtable', __TO: 'never' }",
    ...overlay,
  }),
  [`${S}/overlays/airtable/template.yaml`]: MANIFEST,
  [`${S}/overlays/airtable/tree/config/tables/items.yaml`]: 'name: records # __TOOL__\n',
  ...extra,
})

const readTree = (root: string, paths: readonly string[]): Readonly<Record<string, string>> =>
  Object.fromEntries(
    paths.map((path) => [path, readFileSync(join(root, path)).toString('base64')] as const)
  )

const refusal = async (files: Files): Promise<string> => {
  try {
    await generateTemplates({ root: treeOf(files), vocabulary: VOCABULARY })
  } catch (error) {
    expect(error).toBeInstanceOf(TemplateSourcesError)
    return (error as Error).message
  }
  throw new Error('expected a refusal')
}

describe('generateTemplates — composition', () => {
  test('composes archetype ⊕ overlay − drop, substitutes text, copies binaries and the manifest', async () => {
    const root = treeOf(validTree())
    const report = await generateTemplates({ root, vocabulary: VOCABULARY })
    const out = (path: string) => readFileSync(join(root, 'src/templates/airtable', path))
    // The substitution keys apply in sorted order: `__TO` before `__TOOL__`, so
    // `__TOOL__` is rewritten to `neverOL__`, which proves the order is fixed.
    expect(out('app.yaml').toString()).toBe('name: neverOL__\n')
    expect(out('config/tables/items.yaml').toString()).toBe('name: records # neverOL__\n')
    expect(out('public/logo.png').equals(PNG)).toBe(true)
    expect(out('template.yaml').toString()).toBe(MANIFEST)
    expect(existsSync(join(root, 'src/templates/airtable/config/pages/home.yaml'))).toBe(false)
    expect(report.overlays).toEqual(['airtable'])
    expect(JSON.parse(readFileSync(join(root, 'src/templates/catalog.json'), 'utf8'))).toEqual({
      hello: {
        name: 'Hello',
        description: 'The starter.',
        category: 'starter',
        topics: ['sovrium', 'starter'],
        jobs: {
          en: { name: 'Blank page', does: 'Start from one page.' },
          fr: { name: 'Page vierge', does: 'Pars d’une page.' },
        },
      },
      airtable: {
        name: 'Tool alternative',
        description: 'A replacement for Tool.',
        category: 'tables',
        topics: ['sovrium', 'tables'],
        archetype: 'tables-base',
        importFrom: ['airtable'],
        replaces: ['crm'],
        formerly: ['old-airtable'],
        jobs: {
          need: 'sell',
          en: { name: 'Contacts', does: 'Follow each contact.' },
          fr: { name: 'Contacts', does: 'Suis chaque contact.' },
        },
      },
    })
    // The handWritten entry's jobs move to its last key, as every overlay's.
    expect(readFileSync(join(root, 'src/templates/catalog.json'), 'utf8')).toContain(
      '"topics": ["sovrium", "starter"],\n    "jobs": {'
    )
  })

  test('leaves formerly out of the catalogue when the overlay lists none', async () => {
    const root = treeOf(validTree({}, { formerly: '[]' }))
    await generateTemplates({ root, vocabulary: VOCABULARY })
    const catalog = JSON.parse(readFileSync(join(root, 'src/templates/catalog.json'), 'utf8'))
    expect(Object.keys(catalog.airtable)).not.toContain('formerly')
  })

  test('two runs produce identical bytes, and the second writes nothing', async () => {
    const first = treeOf(validTree())
    const second = treeOf(validTree())
    await generateTemplates({ root: first, vocabulary: VOCABULARY })
    await generateTemplates({ root: second, vocabulary: VOCABULARY })
    const again = await generateTemplates({ root: second, vocabulary: VOCABULARY })
    const outputs = templateGeneratedAssets(first).map((row) => row.file)
    expect(outputs.length).toBeGreaterThan(1)
    expect(readTree(second, outputs)).toEqual(readTree(first, outputs))
    expect(again.written).toEqual([])
    expect(again.deleted).toEqual([])
  })

  test('deletes stale output but keeps the design records and runtime data', async () => {
    const out = 'src/templates/airtable'
    const root = treeOf(
      validTree({
        [`${out}/old/stale.yaml`]: 'x',
        [`${out}/DESIGN.md`]: 'design',
        [`${out}/PRODUCT.md`]: 'product',
        [`${out}/.impeccable/design.json`]: '{}',
        [`${out}/.sovrium/app.db`]: 'db',
      })
    )
    const report = await generateTemplates({ root, vocabulary: VOCABULARY })
    expect(report.deleted).toEqual([`${out}/old/stale.yaml`])
    expect(existsSync(join(root, out, 'old'))).toBe(false)
    for (const kept of ['DESIGN.md', 'PRODUCT.md', '.impeccable/design.json', '.sovrium/app.db']) {
      expect(existsSync(join(root, out, kept))).toBe(true)
    }
    expect(templateGeneratedAssets(root).map((row) => row.file)).not.toContain(`${out}/DESIGN.md`)
  })

  test('zero overlays leaves every hand-written tree alone and writes only the catalogue', async () => {
    const root = treeOf({
      ...VENDORS,
      [`${S}/catalog.yaml`]: catalogYaml(['hello'], HELLO),
      'src/templates/hello/app.yaml': 'name: hello\n',
    })
    const report = await generateTemplates({ root, vocabulary: VOCABULARY })
    expect(report.written).toEqual(['src/templates/catalog.json'])
    expect(readFileSync(join(root, 'src/templates/hello/app.yaml'), 'utf8')).toBe('name: hello\n')
  })
})

/** Two overlays, both named for a job: `crm` and `survey`, each with the given fields. */
const jobNamedTree = (
  crm: Readonly<Record<string, string>>,
  survey: Readonly<Record<string, string>> = {}
): Files => ({
  ...VENDORS,
  [`${S}/catalog.yaml`]: catalogYaml(['hello', 'crm', 'survey'], HELLO),
  [`${S}/archetypes/tables-base/tree/app.yaml`]: 'name: app\n',
  [`${S}/overlays/crm/overlay.yaml`]: overlayYaml({ name: "'CRM'", ...crm }),
  [`${S}/overlays/crm/template.yaml`]: MANIFEST,
  [`${S}/overlays/survey/overlay.yaml`]: overlayYaml({ name: "'Survey'", ...survey }),
  [`${S}/overlays/survey/template.yaml`]: MANIFEST,
})

/** The generated catalogue, read by the engine's own decoder. */
const generatedCatalog = async (files: Files) => {
  const root = treeOf(files)
  await generateTemplates({ root, vocabulary: VOCABULARY })
  return Effect.runSync(
    decodeTemplateCatalog(readFileSync(join(root, 'src/templates/catalog.json'), 'utf8'))
  )
}

describe('generateTemplates — templates named for the job', () => {
  test('one overlay may be the destination of several import tools', async () => {
    const catalog = await generatedCatalog(
      jobNamedTree({ importFrom: '[airtable, baserow]' }, { importFrom: '[typeform]' })
    )
    expect(catalog['crm']?.importFrom).toEqual(['airtable', 'baserow'])
    expect(templateForImportTool(catalog, 'airtable')).toBe('crm')
    expect(templateForImportTool(catalog, 'baserow')).toBe('crm')
    expect(templateForImportTool(catalog, 'typeform')).toBe('survey')
  })

  test('a tool of a several-tool overlay still belongs to that overlay alone', async () => {
    expect(
      await refusal(
        jobNamedTree({ importFrom: '[airtable, baserow]' }, { importFrom: '[typeform, baserow]' })
      )
    ).toContain('claim the same import tool: baserow')
  })

  test('several old slugs resolve to the one template they merged into', async () => {
    const old = ['airtable-alternative', 'baserow-alternative', 'tool-alternative']
    const catalog = await generatedCatalog(jobNamedTree({ formerly: `[${old.join(', ')}]` }))
    expect(catalog['crm']?.formerly).toEqual(old)
    for (const former of old) {
      expect(resolveTemplateSlug(catalog, former)).toEqual({ slug: 'crm', renamedFrom: former })
    }
    expect(resolveTemplateSlug(catalog, 'crm')).toEqual({ slug: 'crm' })
  })

  test('a retired name comes back once no replaces list holds it', async () => {
    // Held by another overlay's list or by its own, the refusal names the list.
    expect(await refusal(jobNamedTree({}, { replaces: '[crm, blog]' }))).toContain(
      'still a live template: crm (in replaces of overlays/survey)'
    )
    expect(await refusal(jobNamedTree({ replaces: '[crm]' }))).toContain(
      'crm (in replaces of overlays/crm)'
    )
    const catalog = await generatedCatalog(jobNamedTree({}, { replaces: '[blog]' }))
    expect(resolveTemplateSlug(catalog, 'crm')).toEqual({ slug: 'crm' })
    expect(resolveTemplateSlug(catalog, 'blog')).toBeUndefined()
  })
})

/** The valid tree, `catalog.yaml` ending with these lines and `airtable` having two pages. */
const markedTree = (facts: string, extra: Files = {}): Files =>
  validTree(
    {
      [`${S}/catalog.yaml`]: `${catalogYaml(['hello', 'airtable'], HELLO)}${facts}\n`,
      [`${S}/overlays/airtable/tree/app.yaml`]:
        'name: app\npages:\n  - $ref: ./config/pages/bring-in.yaml\n  - $ref: ./config/pages/item.yaml\n  - name: home\n    path: /\n',
      [`${S}/overlays/airtable/tree/config/pages/bring-in.yaml`]: 'path: /bring-in\n',
      [`${S}/overlays/airtable/tree/config/pages/item.yaml`]: 'path: /items/:id\n',
      [`${S}/overlays/airtable/tree/config/pages/unused.yaml`]: 'path: /unused\n',
      ...extra,
    },
    { substitutions: '{}' }
  )

describe('generateTemplates — the ready mark and the import page', () => {
  test('both are written into the entry, before its jobs, and nowhere when not set', async () => {
    const marked = await generatedCatalog(
      markedTree('ready: [airtable]\nbringIn: { airtable: /bring-in }')
    )
    expect(marked['airtable']).toMatchObject({ ready: true, bringIn: '/bring-in' })
    expect(Object.keys(marked['airtable'] ?? {}).slice(-3)).toEqual(['ready', 'bringIn', 'jobs'])
    expect(Object.keys(marked['hello'] ?? {})).not.toContain('ready')
    for (const facts of ['', 'ready: []\nbringIn: {}']) {
      const keys = Object.keys((await generatedCatalog(markedTree(facts)))['airtable'] ?? {})
      expect(keys).not.toContain('ready')
      expect(keys).not.toContain('bringIn')
    }
  })

  test('a page written inline in app.yaml is one of its pages', async () => {
    const catalog = await generatedCatalog(markedTree('bringIn: { airtable: / }'))
    expect(catalog['airtable']?.bringIn).toBe('/')
  })

  test('a hand-written template offered by need carries them too, its pages read from its tree', async () => {
    const hello = HELLO.replace(HELLO_JOBS, JOBS)
    const facts = 'ready: [hello]\nbringIn: { hello: /start }\n'
    const files = (path: string): Files =>
      markedTree('', {
        [`${S}/catalog.yaml`]: `${catalogYaml(['hello', 'airtable'], hello)}${facts}`,
        'src/templates/hello/app.yaml': `name: hello\npages:\n  - path: ${path}\n`,
      })
    const catalog = await generatedCatalog(files('/start'))
    expect(catalog['hello']).toMatchObject({ ready: true, bringIn: '/start' })
    expect(await refusal(files('/'))).toContain('gives hello the page /start')
  })

  test.each([
    ['a mark for an unknown template', 'ready: [ghost]', 'ready names ghost, which is no template'],
    ['a mark for one with no need', 'ready: [hello]', 'ready names hello, whose jobs name no need'],
    ['a mark given twice', 'ready: [airtable, airtable]', 'ready lists airtable twice'],
    ['a page for an unknown template', 'bringIn: { ghost: / }', 'bringIn names ghost, which is no'],
    ['a page for one with no need', 'bringIn: { hello: / }', 'bringIn names hello, whose jobs'],
    ['a page it does not have', 'bringIn: { airtable: /nope }', 'gives airtable the page /nope'],
    ['a file no page list names', 'bringIn: { airtable: /unused }', 'the page /unused'],
    ['a page with a parameter', "bringIn: { airtable: '/items/:id' }", 'the page /items/:id'],
    ['a mark that is no list', 'ready: airtable', 'ready must be a list of strings'],
    ['a page that is no path', 'bringIn: { airtable: 3 }', 'must map template slugs to page paths'],
  ])('refuses %s, naming the slug', async (_label, facts, message) => {
    expect(await refusal(markedTree(facts))).toContain(message)
  })

  test('refuses either written inside a handWritten entry, where nothing checks it', async () => {
    const files = markedTree('', {
      [`${S}/catalog.yaml`]: catalogYaml(['hello', 'airtable'], `${HELLO}    ready: true\n`),
    })
    expect(await refusal(files)).toContain('handWritten.hello holds ready or bringIn')
  })
})

/** Jobs with one language's field replaced, as a YAML flow mapping. */
const jobsWith = (language: 'en' | 'fr', field: 'name' | 'does', text: string): string => {
  const words = {
    en: { name: 'Contacts', does: 'Follow each contact.' },
    fr: { name: 'Contacts', does: 'Suis chaque contact.' },
  }
  const changed = { ...words, [language]: { ...words[language], [field]: text } }
  return JSON.stringify({ need: 'sell', ...changed })
}

/** The valid tree, its overlay claiming these tools and its manifest being this one. */
const claiming = (importFrom: string, manifest: string): Files =>
  validTree({ [`${S}/overlays/airtable/template.yaml`]: manifest }, { importFrom })

describe('generateTemplates — refusals', () => {
  test('a slug that is not kebab-case', async () => {
    const files = validTree({
      [`${S}/catalog.yaml`]: catalogYaml(['hello', 'Air_table'], HELLO),
      [`${S}/overlays/Air_table/overlay.yaml`]: overlayYaml(),
      [`${S}/overlays/Air_table/template.yaml`]: MANIFEST,
    })
    expect(await refusal(files)).toContain('kebab-case')
  })

  test('an archetype with no tree', async () => {
    expect(await refusal(validTree({}, { archetype: 'forms' }))).toContain(
      'archetypes/forms/tree/ does not exist'
    )
  })

  test('an archetype outside the vocabulary', async () => {
    expect(await refusal(validTree({}, { archetype: 'kanban' }))).toContain('archetype must be')
  })

  test('a replaced slug listed twice', async () => {
    const files = validTree({
      [`${S}/catalog.yaml`]: catalogYaml(['hello', 'airtable', 'baserow'], HELLO),
      [`${S}/overlays/baserow/overlay.yaml`]: overlayYaml({ replaces: '[crm]' }),
      [`${S}/overlays/baserow/template.yaml`]: MANIFEST,
    })
    expect(await refusal(files)).toContain('replaced twice: crm')
  })

  test('a replaced slug that is still live', async () => {
    expect(await refusal(validTree({}, { replaces: '[hello]' }))).toContain(
      'still a live template: hello'
    )
  })

  test('a formerly slug that is not kebab-case', async () => {
    expect(await refusal(validTree({}, { formerly: '[Old_Airtable]' }))).toContain(
      'kebab-case: Old_Airtable'
    )
  })

  test('a formerly slug that is still live', async () => {
    expect(await refusal(validTree({}, { formerly: '[hello]' }))).toContain(
      'formerly slug is still a live template: hello'
    )
  })

  test('a formerly slug in two overlays', async () => {
    const files = validTree({
      [`${S}/catalog.yaml`]: catalogYaml(['hello', 'airtable', 'baserow'], HELLO),
      [`${S}/overlays/baserow/overlay.yaml`]: overlayYaml({ formerly: '[old-airtable]' }),
      [`${S}/overlays/baserow/template.yaml`]: MANIFEST,
    })
    expect(await refusal(files)).toContain('claimed by two overlays: old-airtable')
  })

  test('a formerly slug that is also replaced', async () => {
    expect(await refusal(validTree({}, { formerly: '[crm]' }))).toContain(
      'also a replaced slug: crm'
    )
  })

  test('an importFrom tool sovrium import does not read', async () => {
    expect(await refusal(validTree({}, { importFrom: '[spreadsheet-pro]' }))).toContain(
      'spreadsheet-pro'
    )
  })

  test('two overlays claiming one tool', async () => {
    const files = validTree({
      [`${S}/catalog.yaml`]: catalogYaml(['hello', 'airtable', 'baserow'], HELLO),
      [`${S}/overlays/baserow/overlay.yaml`]: overlayYaml({ importFrom: '[airtable]' }),
      [`${S}/overlays/baserow/template.yaml`]: MANIFEST,
    })
    expect(await refusal(files)).toContain('claim the same import tool: airtable')
  })

  test('a tool of importFrom the manifest does not say how to come from', async () => {
    expect(await refusal(claiming('[airtable, baserow]', manifestFrom('Airtable')))).toBe(
      'overlays/airtable: importFrom holds baserow, but template.yaml does not say how to come from it. ' +
        'Add a migrate entry with tool: Baserow and its steps (one entry per tool, as a list when there are several).'
    )
    expect(await refusal(claiming('[airtable]', BARE_MANIFEST))).toContain('with tool: Airtable')
    // No vendor owns a file format, so it goes by its own name.
    expect(await refusal(claiming('[csv]', MANIFEST))).toContain('with tool: csv')
  })

  test('one mapping, a file format and an entry no importFrom claims all pass', async () => {
    const single = `${BARE_MANIFEST}migrate:\n  tool: Airtable\n  steps: ['Export it.']\n`
    for (const files of [
      claiming('[airtable]', single),
      claiming('[csv]', manifestFrom('CSV')),
      claiming('[airtable]', manifestFrom('Airtable', 'Some Other Tool')),
      claiming('[]', manifestFrom('Airtable')),
    ]) {
      await generateTemplates({ root: treeOf(files), vocabulary: VOCABULARY })
    }
  })

  test('an unowned fetch scheme, once catalog.yaml requires every scheme owned', async () => {
    const files = validTree({
      [`${S}/catalog.yaml`]: `${catalogYaml(['hello', 'airtable'], HELLO)}requireFetchOwners: true\n`,
    })
    const message = await refusal(files)
    expect(message).toContain('baserow (baserow)')
    expect(message).toContain('typeform (typeform)')
  })

  test('unowned fetch schemes pass while the catalogue is partial, and with zero overlays', async () => {
    await generateTemplates({ root: treeOf(validTree()), vocabulary: VOCABULARY })
    const empty = treeOf({
      ...VENDORS,
      [`${S}/catalog.yaml`]: `${catalogYaml(['hello'], HELLO)}requireFetchOwners: true\n`,
    })
    await generateTemplates({ root: empty, vocabulary: VOCABULARY })
  })

  test('a manifest that does not decode', async () => {
    const files = validTree({ [`${S}/overlays/airtable/template.yaml`]: 'title: only a title\n' })
    expect(await refusal(files)).toContain('manifest shape')
  })

  test('an order that is not the overlays plus the handWritten entries', async () => {
    const missing = await refusal(
      validTree({ [`${S}/catalog.yaml`]: catalogYaml(['hello'], HELLO) })
    )
    expect(missing).toContain('Not in order: airtable')
    const extra = await refusal(
      validTree({ [`${S}/catalog.yaml`]: catalogYaml(['hello', 'airtable', 'ghost'], HELLO) })
    )
    expect(extra).toContain('Neither an overlay nor handWritten: ghost')
  })

  test('an unknown overlay key, and a drop naming nothing', async () => {
    expect(await refusal(validTree({}, { colour: 'red' }))).toContain('unknown key(s): colour')
    expect(await refusal(validTree({}, { drop: '[nope.yaml]' }))).toContain('drop names nothing')
  })

  test('an overlay with no jobs, and a handWritten entry with none', async () => {
    const overlay = await refusal(validTree({}, { jobs: '~' }))
    expect(overlay).toContain('overlays/airtable: has no jobs')
    const bare = HELLO.replace(`    jobs: ${HELLO_JOBS}\n`, '')
    const handWritten = await refusal(
      validTree({ [`${S}/catalog.yaml`]: catalogYaml(['hello', 'airtable'], bare) })
    )
    expect(handWritten).toContain('catalog.yaml handWritten.hello: has no jobs')
  })

  test('a need outside the closed list', async () => {
    const jobs = JSON.stringify({ ...JSON.parse(jobsWith('en', 'name', 'Contacts')), need: 'shop' })
    expect(await refusal(validTree({}, { jobs }))).toContain(
      'overlays/airtable: jobs.need "shop" is not one of sell, hire, plan, collect-answers, keep-track, automate, publish'
    )
  })

  test('jobs missing a language, or with an unknown key', async () => {
    const noFrench = JSON.stringify({ en: { name: 'Contacts', does: 'Follow each contact.' } })
    expect(await refusal(validTree({}, { jobs: noFrench }))).toContain('jobs.fr must be a mapping')
    const extra = JSON.stringify({ ...JSON.parse(jobsWith('en', 'name', 'Contacts')), de: {} })
    expect(await refusal(validTree({}, { jobs: extra }))).toContain('unknown key(s): de')
  })

  test.each([
    ['a name over 32 characters', 'en', 'name', 'A name far too long for a gallery', 'over 32'],
    [
      'a sentence over 110 characters',
      'en',
      'does',
      `${'Follow each contact '.repeat(6)}.`,
      'over 110',
    ],
    ['a sentence without a full stop', 'fr', 'does', 'Suis chaque contact', 'full stop'],
    ['a digit', 'en', 'does', 'Follow 3 contacts.', 'digit or a currency sign'],
    ['a currency sign', 'fr', 'name', 'Ventes en €', 'digit or a currency sign'],
    ['a pound sign', 'en', 'does', 'Bill in £.', 'digit or a currency sign'],
    ['a dollar sign', 'en', 'name', 'Sales in $', 'digit or a currency sign'],
    ['a tool name', 'en', 'does', 'Replace Tool for your contacts.', 'names the tool Tool'],
    ['vous', 'fr', 'does', 'Suivez vos contacts.', 'address the reader as tu'],
    ['Votre, capitalised', 'fr', 'name', 'Votre équipe', 'address the reader as tu'],
    ['an empty name', 'en', 'name', ' ', 'must be a non-empty string'],
  ] as const)(
    'refuses %s, naming the slug and the field',
    async (_label, language, field, text, rule) => {
      const message = await refusal(validTree({}, { jobs: jobsWith(language, field, text) }))
      expect(message).toContain(`overlays/airtable: jobs.${language}.${field}`)
      expect(message).toContain(rule)
    }
  )

  test('a tool name is a whole, case-sensitive word; French vous is a whole word', async () => {
    const names = [
      ['en', 'does', 'Tooling and toolkits, for the tool you use.'],
      ['fr', 'does', 'Suis chaque contact, et son vousvoiement.'],
      ['fr', 'name', 'Vosges'],
      ['fr', 'does', 'Prends un rendez-vous.'],
    ] as const
    for (const [language, field, text] of names) {
      await generateTemplates({
        root: treeOf(validTree({}, { jobs: jobsWith(language, field, text) })),
        vocabulary: VOCABULARY,
      })
    }
    // The vendor list binds every entry, the hand-written ones included.
    const toolInStarter = HELLO.replace("'Start from one page.'", "'Start from one Tool page.'")
    expect(
      await refusal(
        validTree({ [`${S}/catalog.yaml`]: catalogYaml(['hello', 'airtable'], toolInStarter) })
      )
    ).toContain('handWritten.hello: jobs.en.does names the tool Tool')
  })

  test('a tool name with a Unicode letter beside it is not a whole word', async () => {
    await generateTemplates({
      root: treeOf(validTree({}, { jobs: jobsWith('fr', 'does', 'Suis chaque Toolé.') })),
      vocabulary: VOCABULARY,
    })
    expect(
      await refusal(validTree({}, { jobs: jobsWith('fr', 'does', 'Suis chaque «Tool».') }))
    ).toContain('names the tool Tool')
  })

  test('a vendor list that is missing or malformed', async () => {
    const { [`${S}/vendors.yaml`]: _list, ...without } = validTree()
    expect(await refusal(without)).toContain('vendors.yaml is missing')
    expect(await refusal(validTree({ [`${S}/vendors.yaml`]: 'vendors: []\n' }))).toContain(
      'non-empty list'
    )
  })

  test('a refused run writes nothing', async () => {
    const root = treeOf(validTree({}, { archetype: 'forms' }))
    await expect(generateTemplates({ root, vocabulary: VOCABULARY })).rejects.toThrow()
    expect(existsSync(join(root, 'src/templates'))).toBe(false)
  })
})

describe('the real catalogue', () => {
  test('catalog.yaml regenerates catalog.json byte for byte, in the formatter shape', () => {
    const committed = readFileSync(join(REPO, 'src/templates/catalog.json'), 'utf8')
    const parsed: unknown = JSON.parse(committed)
    expect(formatCatalogJson(parsed)).toBe(committed)
    const formatted = formatText(
      JSON.stringify(parsed, null, 2),
      join(REPO, 'src/templates/catalog.json')
    )
    expect(formatCatalogJson(parsed)).toBe(formatted)
  }, 30_000)

  test('a list too long for one line breaks one item per line, as the formatter does', () => {
    const value = {
      'a-template-with-a-long-name': {
        name: 'Long',
        topics: Array.from({ length: 9 }, (_, i) => `topic-number-${i}`),
        importFrom: ['x'],
        empty: [],
        headless: true,
      },
    }
    expect(formatCatalogJson(value)).toBe(
      formatText(JSON.stringify(value, null, 2), join(REPO, 'src/templates/catalog.json'))
    )
    expect(formatCatalogJson(value)).toContain('"topics": [\n')
  }, 30_000)

  test('the drift rows end with the catalogue, all on this generator', () => {
    const rows = templateGeneratedAssets(REPO)
    expect(rows.at(-1)?.file).toBe('src/templates/catalog.json')
    expect(
      rows.every((row) => row.generator === TEMPLATES_GENERATOR && row.fixCommand === TEMPLATES_FIX)
    ).toBe(true)
  })
})
