/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { THIRD_PARTY_TRADEMARK_NOTICE } from '@/cli/commands/init/template-mirror'
import { IMPORT_SOURCE_TOOLS } from '@/domain/models/import/import-source'
import { REPO_ROOT } from '../lib/drift/walk'
import { CATALOG_PATH, TEMPLATES_ROOT } from '../lib/template-root'
import {
  importToolCoverage,
  parseTemplateVendors,
  TEMPLATE_VENDORS_FILE,
} from '../lib/template-vendors'
import {
  baselineKey,
  COMPETITOR_NAME_CANARIES,
  containsNotice,
  imitationPattern,
  isAppFile,
  namePattern,
  namingFindings,
  scanFile,
  shippedTemplates,
  TEMPLATE_NAMING_CANARIES,
  unlistedMigrateTools,
  upcomingNamingFindings,
} from './check-competitor-names'
import type { NamedTemplate } from './check-competitor-names'

/** The real list, so the names and their prose forms under test are the shipped ones. */
const VENDOR_LIST = parseTemplateVendors(
  readFileSync(join(REPO_ROOT, TEMPLATE_VENDORS_FILE), 'utf8')
)
const { vendors: VENDORS } = VENDOR_LIST
const PATTERNS = {
  imitation: imitationPattern(VENDORS),
  name: namePattern(VENDORS),
  vendors: VENDORS,
}
const rules = (path: string, text: string): readonly string[] =>
  scanFile(path, text, PATTERNS).map((finding) => finding.rule)

const inArticle = (text: string): readonly string[] => rules('src/docs/guides/a.md', text)

describe('scanFile', () => {
  test('refuses the open alternative in any casing and the open-source variant', () => {
    expect(rules('README.md', 'The Open Alternative to Notion')).toEqual(['open-alternative'])
    expect(rules('README.md', 'an open-source alternative')).toEqual(['open-alternative'])
    expect(rules('README.md', 'a self-hosted alternative to Notion')).toEqual([])
  })

  test('refuses imitation wording before or after a tool name, and nothing else', () => {
    for (const text of [
      'a clone of Airtable',
      'A copy of the Notion workspace',
      'Same as Airtable',
      'works JUST LIKE n8n',
      'identical to Google Sheets',
      'our Notion clone',
      'two Airtable clones',
    ])
      expect(rules('src/docs/guides/a.md', text)).toEqual(['imitation'])
    expect(rules('src/docs/guides/a.md', 'just like a spreadsheet')).toEqual([])
    expect(rules('src/docs/guides/a.md', 'same as Airtables')).toEqual([])
  })

  test('refuses a tool name in a template app file, never in its positioning or a comment', () => {
    expect(rules('src/templates/x/seed/a.yaml', 'name: Notion import')).toEqual(['app-file-name'])
    expect(rules('src/templates/x/app.yaml', 'name: Airtable')).toEqual(['app-file-name'])
    expect(rules('src/templates/x/template.yaml', 'tool: Notion')).toEqual([])
    expect(rules('src/templates/x/config/a.yaml', '  # from Notion')).toEqual([])
    expect(
      rules('scripts/build/template-sources/overlays/x/tree/config/a.yaml', 'text: n8n')
    ).toEqual(['app-file-name'])
  })

  test('matches an everyday-word tool name only in its domain form', () => {
    expect(rules('src/templates/x/config/a.yaml', 'label: Make invoice')).toEqual([])
    expect(rules('src/templates/x/config/a.yaml', 'label: Tally the votes')).toEqual([])
    expect(rules('src/templates/x/config/a.yaml', 'url: https://www.Make.com')).toEqual([
      'app-file-name',
    ])
    expect(rules('README.md', 'just like tally.so')).toEqual(['imitation'])
  })

  test('refuses a vendor in a demo host, and leaves a job-named host and an import fact alone', () => {
    expect(inArticle('Try https://google-forms.demo.sovrium.com/x')).toEqual(['demo-host'])
    expect(inArticle('Try acme-alternative.demo.sovrium.com')).toEqual(['demo-host'])
    expect(inArticle('Coming from Tally? Try https://registrations.demo.sovrium.com')).toEqual([])
    expect(inArticle('sovrium import fetch notion --out ./notion')).toEqual([])
  })

  test('reports the line number and the trimmed text', () => {
    const [finding] = scanFile('README.md', 'one\n  an open alternative  \n', PATTERNS)
    expect(finding).toEqual({
      rule: 'open-alternative',
      path: 'README.md',
      line: 2,
      text: 'an open alternative',
    })
    expect(baselineKey(finding!)).toBe('README.md :: an open alternative')
  })
})

describe('isAppFile', () => {
  test('covers the generated tree, the overlays and the archetypes, only their app files', () => {
    expect(isAppFile('src/templates/airtable/app.yaml')).toBe(true)
    expect(isAppFile('src/templates/airtable/config/pages/a.yaml')).toBe(true)
    expect(isAppFile('src/templates/airtable/seed/a.yaml')).toBe(true)
    expect(isAppFile('scripts/build/template-sources/archetypes/forms/tree/seed/a.yaml')).toBe(true)
    expect(isAppFile('src/templates/airtable/template.yaml')).toBe(false)
    expect(isAppFile('src/templates/airtable/PRODUCT.md')).toBe(false)
    expect(isAppFile('scripts/build/template-sources/overlays/airtable/template.yaml')).toBe(false)
  })
})

describe('containsNotice', () => {
  test('accepts the notice re-wrapped and refuses a reworded one', () => {
    expect(containsNotice(`# T\n\n${THIRD_PARTY_TRADEMARK_NOTICE.replace(/ /g, '\n')}\n`)).toBe(
      true
    )
    expect(containsNotice(THIRD_PARTY_TRADEMARK_NOTICE.replace('endorsed', 'approved'))).toBe(false)
  })
})

describe('namingFindings', () => {
  const CRM: NamedTemplate = {
    slug: 'crm',
    name: 'CRM',
    title: 'Fernhill & Co',
    description: 'Contacts and deals.',
    topics: ['sovrium', 'crm'],
    labels: ['Contacts and deals', 'Contacts et affaires'],
    migrateTools: ['Airtable'],
  }
  const surfaces = (change: Partial<NamedTemplate>, excused: readonly string[] = []) =>
    namingFindings({ ...CRM, ...change }, VENDORS, new Set(excused)).map((f) => f.surface)

  test('a template named for its job passes, whatever tool it imports from', () => {
    expect(surfaces({})).toEqual([])
  })

  test.each([
    ['slug', { slug: 'crm-for-airtable' }],
    ['name', { name: 'Airtable CRM' }],
    ['title', { title: 'Your HubSpot, at home' }],
    ['description', { description: 'What Webflow does.' }],
    ['topic', { topics: ['microsoft-forms'] }],
    ['label', { labels: ['Contacts', 'Remplace lemlist'] }],
  ] as const)('a vendor in its %s is refused, and so is "alternative"', (surface, change) => {
    expect(surfaces(change)).toEqual([surface])
    const [key, value] = Object.entries(change)[0] as [string, string | readonly string[]]
    const reworded = surface === 'slug' || surface === 'topic' ? 'acme-alternative' : 'Alternative'
    expect(surfaces({ [key]: typeof value === 'string' ? reworded : [reworded] })).toEqual([
      surface,
    ])
  })

  test('a listed slug excuses its slug and catalogue name, never its title or its labels', () => {
    const old = { slug: 'notion-alternative', name: 'Notion alternative' }
    expect(surfaces(old)).toEqual(['slug', 'name'])
    expect(surfaces(old, ['notion-alternative'])).toEqual([])
    expect(surfaces({ ...old, title: 'Notion', labels: ['Notion'] }, [old.slug])).toEqual([
      'title',
      'label',
    ])
    // The row excuses that slug alone: a renamed template keeping its old name fails.
    expect(surfaces({ name: old.name }, [old.slug])).toEqual(['name'])
  })
})

describe('upcomingNamingFindings', () => {
  test('the slug of a template not built yet may name no vendor and say no "alternative"', () => {
    const slugs = ['invoicing', 'crm-for-airtable', 'acme-alternative', 'notion-alternative']
    expect(upcomingNamingFindings(slugs, VENDORS).map(({ offence }) => offence)).toEqual([
      'Airtable',
      'alternative',
      'Notion',
    ])
  })
})

describe('the tools of migrate', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'sovrium-competitor-names-'))
  afterAll(() => rmSync(scratch, { recursive: true, force: true }))

  let trees = 0
  /** One shipped template whose manifest ends with the given `migrate`, read from disk. */
  const shipped = (migrate: string): NamedTemplate => {
    trees += 1
    const root = join(scratch, `tree-${trees}`)
    const words = { name: 'Contacts', does: 'Follow each contact.' }
    const files = {
      [CATALOG_PATH]: JSON.stringify({
        crm: { name: 'CRM', description: 'Contacts.', topics: [], jobs: { en: words, fr: words } },
      }),
      [`${TEMPLATES_ROOT}/crm/template.yaml`]: `title: Fernhill\n${migrate}`,
    }
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    const [template] = shippedTemplates(root)
    if (template === undefined) throw new Error('the fixture ships no template')
    return template
  }

  test('one mapping, a list and no migrate at all are each read whole', () => {
    expect(shipped('').migrateTools).toEqual([])
    expect(shipped('migrate:\n  tool: Notion\n').migrateTools).toEqual(['Notion'])
    expect(shipped('migrate:\n  - tool: Notion\n  - tool: Tally\n').migrateTools).toEqual([
      'Notion',
      'Tally',
    ])
  })

  test('an unlisted vendor is found in any place of the list', () => {
    const second = shipped('migrate:\n  - tool: Notion\n  - tool: Acme Forms\n')
    expect(unlistedMigrateTools(second, VENDORS)).toEqual(['Acme Forms'])
    const listed = shipped('migrate:\n  - tool: Notion\n  - tool: Tally\n')
    expect(unlistedMigrateTools(listed, VENDORS)).toEqual([])
  })

  test('an entry that names no tool throws instead of going unread', () => {
    expect(() => shipped('migrate:\n  - tool: Notion\n  - steps: []\n')).toThrow(
      'the tool of migrate entry 2'
    )
  })
})

describe('the real catalogue', () => {
  test('every shipped template is read with a title and both languages of its labels', () => {
    const templates = shippedTemplates(REPO_ROOT)
    expect(templates.length).toBeGreaterThanOrEqual(10)
    for (const template of templates) {
      expect(template.title, template.slug).not.toBe('')
      expect(template.labels, template.slug).toHaveLength(4)
    }
  })

  test('the vendor list places every tool sovrium import reads', () => {
    expect(importToolCoverage(VENDOR_LIST, IMPORT_SOURCE_TOOLS)).toEqual({
      unlisted: [],
      unknown: [],
    })
  })

  test('the canaries hold both verdicts', () => {
    for (const canaries of [COMPETITOR_NAME_CANARIES, TEMPLATE_NAMING_CANARIES]) {
      expect(canaries.some((c) => c.expect === 'flag')).toBe(true)
      expect(canaries.some((c) => c.expect === 'silent')).toBe(true)
    }
  })
})
