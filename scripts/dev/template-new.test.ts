/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { TEMPLATE_NEEDS } from '@/cli/commands/templates-needs'
import { ARCHETYPES } from '../build/generate-templates'
import { readCoverageRecord } from '../lib/coverage-record'
import { REPO_ROOT } from '../lib/drift/walk'
import { indexSpecs } from '../lib/spec-index'
import { coverageViolations } from './coverage-check'
import {
  SCAFFOLD_ARCHETYPES,
  engineTreeOf,
  parseScaffoldArgs,
  runTemplateNew,
  type ScaffoldContext,
} from './template-new'

/** Every tool is invented: a study is working notes, never a fixture. */
const ARGS = [
  'kite-loans',
  '--tools',
  'kitely,stringer,windbook',
  '--archetype',
  'tables-base',
  '--category',
  'lending',
  '--out',
  '/notes/library',
]

const context = (overrides: Partial<ScaffoldContext> = {}): ScaffoldContext => ({
  today: '2026-12-24',
  catalogue: ['hello-world', 'expenses'],
  entries: {
    'hello-world': { category: 'starter' },
    expenses: { category: 'tables', importFrom: ['stringer'], replaces: ['kite-loans'] },
  },
  vendors: [{ name: 'Kitely', importTools: ['kitely'] }],
  importTools: ['kitely', 'stringer'],
  needs: TEMPLATE_NEEDS,
  outDir: '/notes/library',
  engineTree: undefined,
  exists: () => false,
  ...overrides,
})

/** Run with an in-memory filesystem; returns the code, the created files and the output. */
const run = (argv: readonly string[], ctx: ScaffoldContext = context()) => {
  const created = new Map<string, string>()
  const printed: string[] = []
  const code = runTemplateNew(argv, {
    contextFor: () => ctx,
    create: (path, content) => created.set(path, content),
    print: (text) => printed.push(text),
  })
  return { code, created, output: printed.join('\n') }
}

/** ARGS with one flag's value replaced, or the flag dropped. */
const withFlag = (flag: string, value?: string): readonly string[] => {
  const at = ARGS.indexOf(flag)
  return [
    ...ARGS.slice(0, at),
    ...(value === undefined ? [] : [flag, value]),
    ...ARGS.slice(at + 2),
  ]
}

describe('parseScaffoldArgs', () => {
  test('reads the contract usage, dry run included', () => {
    expect(parseScaffoldArgs([...ARGS, '--dry-run'])).toEqual({
      options: {
        slug: 'kite-loans',
        tools: ['kitely', 'stringer', 'windbook'],
        archetype: 'tables-base',
        category: 'lending',
        out: '/notes/library',
        dryRun: true,
      },
    })
  })

  test.each([
    ['no slug', ARGS.slice(1), 'slug is missing'],
    ['two slugs', ['a', ...ARGS], 'one slug only'],
    ['a slug that is not kebab-case', ['Kite_Loans', ...ARGS.slice(1)], 'not kebab-case'],
    ['no tools', withFlag('--tools'), '--tools'],
    ['two tools', withFlag('--tools', 'kitely,stringer'), 'covers 3 to 5'],
    ['six tools', withFlag('--tools', 'a,b,c,d,e,f'), 'covers 3 to 5'],
    ['a tool twice', withFlag('--tools', 'a,b,a'), 'a tool twice'],
    ['a tool that is no import name', withFlag('--tools', 'a,b,C D'), '`C D` is not one'],
    ['an unknown archetype', withFlag('--archetype', 'games'), '--archetype must be'],
    ['no category', withFlag('--category'), '--category is required'],
    ['no --out', withFlag('--out'), '--out is required'],
    ['the per-tool flag of before', [...ARGS, '--tool', 'Kitely'], 'unknown flag --tool'],
  ])('refuses %s', (_, argv, message) => {
    const parsed = parseScaffoldArgs(argv)
    expect('error' in parsed ? parsed.error : 'accepted').toContain(message)
    expect(run(argv).code).toBe(2)
    expect(run(argv).created.size).toBe(0)
  })

  test('every archetype it offers is one the generator builds', () => {
    expect(SCAFFOLD_ARCHETYPES.filter((name) => !ARCHETYPES.includes(name))).toEqual([])
  })
})

describe('what it lays', () => {
  test('a study and a draft record, in the folder of the job', () => {
    const { code, created } = run(ARGS)
    expect(code).toBe(0)
    expect([...created.keys()]).toEqual([
      '/notes/library/kite-loans/study.md',
      '/notes/library/kite-loans/coverage.md',
    ])
  })

  test('the study has the fourteen sections of the method, in order', () => {
    const study = run(ARGS).created.get('/notes/library/kite-loans/study.md') ?? ''
    const numbers = [...study.matchAll(/^## (\d+)\. /gm)].map((match) => Number(match[1]))
    expect(numbers).toEqual(Array.from({ length: 14 }, (_, index) => index))
    expect(study).toContain('Kitely (`kitely`), stringer (`stringer`)')
  })

  test('the draft record is one the check accepts as laid', () => {
    const text = run(ARGS).created.get('/notes/library/kite-loans/coverage.md') ?? ''
    const record = readCoverageRecord(text)
    expect(record.draft).toBe(true)
    expect(record.tools.map((tool) => Object.values(tool.cells))).toEqual([
      ['kitely', 'Kitely', 'yes'],
      ['stringer', 'stringer', 'yes'],
      ['windbook', 'windbook', 'no'],
    ])
    expect(
      coverageViolations(record, {
        slug: 'kite-loans',
        specs: indexSpecs([]),
        vendors: [],
        exists: () => false,
        specDirsOf: (slug) => [slug],
      })
    ).toEqual([])
  })

  test.each([
    ['study.md', 'coverage.md'],
    ['coverage.md', 'study.md'],
  ])('a %s already there is left alone and named, and only %s is added', (there, missing) => {
    const ctx = context({ exists: (path) => path.endsWith(`/${there}`) })
    const { code, created, output } = run(ARGS, ctx)
    expect(code).toBe(0)
    expect([...created.keys()]).toEqual([`/notes/library/kite-loans/${missing}`])
    expect(output).toContain(`left alone  /notes/library/kite-loans/${there}`)
    const dry = run([...ARGS, '--dry-run'], ctx)
    expect(dry.code).toBe(0)
    expect(dry.created.size).toBe(0)
    expect(dry.output).toContain(`would create  /notes/library/kite-loans/${missing}`)
    expect(dry.output).not.toContain(`would create  /notes/library/kite-loans/${there}`)
  })

  test('with both there, nothing is created and both are named', () => {
    const { code, created, output } = run(ARGS, context({ exists: () => true }))
    expect(code).toBe(0)
    expect(created.size).toBe(0)
    expect(output.match(/left alone/g)).toHaveLength(2)
  })

  test('a dry run prints the same plan and writes nothing', () => {
    const { code, created, output } = run([...ARGS, '--dry-run'])
    expect(code).toBe(0)
    expect(created.size).toBe(0)
    expect(output).toContain('would create  /notes/library/kite-loans/coverage.md')
  })
})

describe('what it prints as pending', () => {
  const { output } = run(ARGS)

  test('one adapter step per tool, MISSING for each the import does not read', () => {
    expect(output).toContain('`sovrium import --from kitely` exists')
    expect(output).toContain('`sovrium import --from stringer` exists')
    expect(output).toContain('MISSING, `sovrium import` does not read `windbook`')
  })

  test('the go or no-go comes before anything of the template', () => {
    expect(output.indexOf('Coverage record:')).toBeGreaterThan(output.indexOf('Study:'))
    expect(output.indexOf('Go or no-go')).toBeGreaterThan(output.indexOf('Coverage record:'))
    expect(output.indexOf('Import adapter')).toBeGreaterThan(output.indexOf('Go or no-go'))
    expect(output.indexOf('Catalogue row')).toBeGreaterThan(output.indexOf('Overlay build'))
  })

  test('the slug is declared upcoming with its stories, and undeclared with its catalogue row', () => {
    const declared = output.indexOf('add `kite-loans` to scripts/baselines/upcoming-templates.json')
    const removed = output.indexOf(
      'take `kite-loans` out of scripts/baselines/upcoming-templates.json'
    )
    expect(declared).toBeGreaterThan(output.indexOf('Stories and specs'))
    expect(declared).toBeLessThan(output.indexOf('Overlay build'))
    expect(removed).toBeGreaterThan(output.indexOf('Catalogue row'))
  })

  test('the overlay preview parses, and claims only the tools an import reads', () => {
    const from = output.indexOf('archetype: ')
    const preview = output
      .slice(from, output.indexOf('\n  ', output.indexOf('une phrase>')))
      .replaceAll(/^ {9}/gm, '')
      .replace(/need: <.*>/, 'need: sell')
    const overlay = Bun.YAML.parse(preview) as Record<string, unknown>
    expect(overlay['importFrom']).toEqual(['kitely', 'stringer'])
    expect(overlay['jobs']).toHaveProperty('fr.does')
  })

  test('the default another template already holds, and a retired name, are notes', () => {
    expect(output).toContain('`stringer` lands in `expenses` by default today')
    expect(output).toContain('`kite-loans` is a retired name in `replaces` of `expenses`')
    expect(output).toContain('`lending` is a new gallery category')
  })

  test('a template that already ships still gets its study', () => {
    const existing = run(['expenses', ...ARGS.slice(1)])
    expect(existing.code).toBe(0)
    expect(existing.output).toContain('the study of a template that exists')
    expect(existing.output).not.toContain('lands in `expenses`')
  })
})

describe('what it refuses, writing nothing', () => {
  test.each([
    ['a slug named after a vendor', ['kitely-loans', ...ARGS.slice(1)], {}, 'named after Kitely'],
    [
      'a slug that says alternative',
      ['loans-alternative', ...ARGS.slice(1)],
      {},
      'what the template replaces',
    ],
    [
      'an --out in the engine',
      ARGS,
      { engineTree: '/engine' },
      'inside a checkout of this repository (/engine)',
    ],
  ])('%s', (_, argv, overrides, message) => {
    const { code, created, output } = run(argv, context(overrides))
    expect(code).toBe(1)
    expect(created.size).toBe(0)
    expect(output).toContain(message)
  })
})

describe('engineTreeOf', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'sovrium-template-new-'))
  afterAll(() => rmSync(scratch, { recursive: true, force: true }))

  test('a directory of this checkout, existing or not, is in it', () => {
    expect(engineTreeOf(join(REPO_ROOT, 'docs'))).toBeDefined()
    expect(engineTreeOf(join(REPO_ROOT, 'no/such/place'))).toBeDefined()
  })

  test('a directory elsewhere is not, unless a link leads back', () => {
    expect(engineTreeOf(join(scratch, 'library'))).toBeUndefined()
    symlinkSync(join(REPO_ROOT, 'docs'), join(scratch, 'link'))
    expect(engineTreeOf(join(scratch, 'link/library'))).toBeDefined()
  })
})
