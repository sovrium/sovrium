/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { REPO_ROOT } from './drift/walk'
import {
  catalogueSlugs,
  templateDirNames,
  templateNames,
  templateNamesOf,
  templateSpecDirs,
  templateStoriesDir,
  UPCOMING_TEMPLATES_FILE,
  upcomingProblems,
  upcomingSlugs,
} from './template-names'
import { TEMPLATE_APPS_DIR, TEMPLATE_SPECS_DIR } from './template-root'

const VENDORS = [
  { name: 'Alphatool', importTools: ['alpha-base', 'alpha-flow'] },
  { name: 'Betatool', importTools: ['betatool'] },
]

describe('templateNames', () => {
  test('the slug first, then former slugs, import tools and their vendor, each once', () => {
    const namings = {
      crm: { formerly: ['betatool', 'old-slug'], importFrom: ['betatool', 'alpha-base'] },
    }
    expect(templateNames('crm', namings, VENDORS)).toEqual([
      'crm',
      'betatool',
      'old-slug',
      'alpha-base',
      'alphatool',
    ])
  })

  test('a slug the catalogue does not hold has its own name only', () => {
    expect(templateNames('ghost', {}, VENDORS)).toEqual(['ghost'])
  })

  test('no name is read off the text of a slug', () => {
    expect(templateNames('betatool-alternative', {}, VENDORS)).toEqual(['betatool-alternative'])
  })
})

/** A tree holding these directories. */
const on =
  (...present: readonly string[]) =>
  (name: string): boolean =>
    present.includes(name)

describe('templateDirNames', () => {
  test('the directory named by the slug wins, even beside a former one', () => {
    expect(templateDirNames(['crm', 'betatool'], on('crm', 'betatool'))).toEqual(['crm'])
  })

  test('without it, every directory of its other names, for a template that took over several', () => {
    expect(templateDirNames(['sign-ups', 'a', 'b', 'c'], on('a', 'c'))).toEqual(['a', 'c'])
  })

  test('with none, the directory the slug would name', () => {
    expect(templateDirNames(['crm', 'betatool'], on())).toEqual(['crm'])
  })
})

/** `crm` ships, and answers to `old-crm` too; only `billing` has stories or specs. */
const problems = (...upcoming: readonly string[]): readonly string[] =>
  upcomingProblems(upcoming, {
    shipped: ['crm'],
    namesOf: (slug) => (slug === 'crm' ? ['crm', 'old-crm'] : [slug]),
    specified: (slug) => slug !== 'ghost',
  })

describe('upcomingProblems', () => {
  test('a slug with stories or specs and no catalogue row holds', () => {
    expect(problems('billing')).toEqual([])
    expect(problems()).toEqual([])
  })

  test('a slug that has a catalogue row must leave the list', () => {
    expect(problems('crm')).toEqual([expect.stringContaining('it is built, take it off the list')])
  })

  test('a slug with neither stories nor specs is refused', () => {
    expect(problems('ghost')).toEqual([expect.stringContaining('has neither')])
  })

  test('another name of a shipped template, a repeated slug and a misshapen one are refused', () => {
    expect(problems('old-crm')).toEqual([expect.stringContaining('another name of')])
    expect(problems('billing', 'billing')).toEqual([expect.stringContaining('listed twice')])
    expect(problems('Billing')).toEqual([expect.stringContaining('not kebab-case')])
  })
})

/**
 * The directories, among those present, that no shipped template resolves to and that no
 * upcoming one names. An upcoming slug excuses its own directory, by its exact name only.
 */
const orphansIn = (
  parent: string,
  present: readonly string[],
  upcoming: readonly string[] = upcomingSlugs(REPO_ROOT)
): readonly string[] => {
  const resolved = new Set([
    ...upcoming,
    ...catalogueSlugs(REPO_ROOT).flatMap((slug) =>
      templateDirNames(templateNamesOf(slug), on(...present))
    ),
  ])
  return present.filter((dir) => !resolved.has(dir)).map((dir) => `${parent}/${dir}`)
}

describe('on this repository', () => {
  const slugs = catalogueSlugs(REPO_ROOT)
  const directoriesIn = (parent: string): readonly string[] =>
    readdirSync(join(REPO_ROOT, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('__'))
      .map((entry) => entry.name)

  test('the catalogue order is read, starter included', () => {
    expect(slugs).toContain('hello-world')
    expect(slugs.length).toBeGreaterThanOrEqual(15)
  })

  test('every shipped template finds its specs and its stories', () => {
    const lost = slugs.filter(
      (slug) =>
        !templateSpecDirs(slug).every((dir) => existsSync(join(REPO_ROOT, dir))) ||
        !existsSync(join(REPO_ROOT, templateStoriesDir(slug), 'stories.md'))
    )
    expect(lost).toEqual([])
  })

  test('every upcoming template is specified and not built yet', () => {
    const hasSpecs = (slug: string): boolean => {
      const dir = join(REPO_ROOT, TEMPLATE_SPECS_DIR, slug)
      return existsSync(dir) && readdirSync(dir).some((name) => name.endsWith('.spec.ts'))
    }
    expect(
      upcomingProblems(upcomingSlugs(REPO_ROOT), {
        shipped: slugs,
        namesOf: templateNamesOf,
        specified: (slug) =>
          hasSpecs(slug) || existsSync(join(REPO_ROOT, TEMPLATE_APPS_DIR, slug, 'stories.md')),
      }),
      `correct ${UPCOMING_TEMPLATES_FILE}`
    ).toEqual([])
  })

  test('a stray directory and a misspelled upcoming one are orphans', () => {
    const present = ['hello-world', 'billing', 'biling', 'stray']
    expect(orphansIn(TEMPLATE_SPECS_DIR, present, ['billing'])).toEqual([
      `${TEMPLATE_SPECS_DIR}/biling`,
      `${TEMPLATE_SPECS_DIR}/stray`,
    ])
  })

  test('every spec and stories directory is a shipped template’s or an upcoming one’s', () => {
    // The other half of a rename: a directory left behind, under a name no template
    // answers to or beside the renamed one, is specs nothing selects. A template whose
    // stories and specs come before its overlay is declared in UPCOMING_TEMPLATES_FILE.
    const stories = directoriesIn(TEMPLATE_APPS_DIR).filter((dir) =>
      existsSync(join(REPO_ROOT, TEMPLATE_APPS_DIR, dir, 'stories.md'))
    )
    expect([
      ...orphansIn(TEMPLATE_SPECS_DIR, directoriesIn(TEMPLATE_SPECS_DIR)),
      ...orphansIn(TEMPLATE_APPS_DIR, stories),
    ]).toEqual([])
  })

  test('the wildcard of a glob passes through', () => {
    expect(templateSpecDirs('*')).toEqual(['specs/templates/*'])
  })
})
