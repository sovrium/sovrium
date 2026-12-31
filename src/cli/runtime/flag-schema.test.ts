/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { addFlags } from '@/cli/commands/add'
import { adminFlags } from '@/cli/commands/admin'
import { adviseFlags } from '@/cli/commands/advise'
import { assistFlags } from '@/cli/commands/assist'
import { automationsFlags } from '@/cli/commands/automations'
import { changelogFlags } from '@/cli/commands/changelog'
import { checkFlags } from '@/cli/commands/check'
import { clientFlags } from '@/cli/commands/client'
import { deployFlags } from '@/cli/commands/deploy'
import { designSystemFlags } from '@/cli/commands/design-system'
import { designSystemImportFlags } from '@/cli/commands/design-system/import-flags'
import { drawFlagsOf } from '@/cli/commands/design-system/page-flags'
import { devFlags } from '@/cli/commands/dev'
import { docsFlags } from '@/cli/commands/docs'
import { envFlags } from '@/cli/commands/env'
import { heapSnapshotFlags } from '@/cli/commands/heap-snapshot'
import { importFlags } from '@/cli/commands/import/request'
import { initFlags } from '@/cli/commands/init'
import { libraryFlags } from '@/cli/commands/library/command'
import { loginFlags } from '@/cli/commands/login'
import { mcpFlags } from '@/cli/commands/mcp'
import { migrateFlags } from '@/cli/commands/migrate'
import { opFlags } from '@/cli/commands/op'
import { organizationsFlags } from '@/cli/commands/organizations'
import { previewFlags } from '@/cli/commands/preview'
import { refreshFlags } from '@/cli/commands/refresh'
import { reloadFlags } from '@/cli/commands/reload'
import { renderFlags } from '@/cli/commands/render'
import { reportFlags } from '@/cli/commands/report'
import { restoreFlags } from '@/cli/commands/restore'
import { secretFlags } from '@/cli/commands/secret-project'
import { seedFlags } from '@/cli/commands/seed/flags'
import { skillsFlags } from '@/cli/commands/skills'
import { storageFlags } from '@/cli/commands/storage'
import { translationsFlags } from '@/cli/commands/translations'
import { updateFlags } from '@/cli/commands/update'
import { usageFlags } from '@/cli/commands/usage'
import { parseArgs } from './dispatch'
import { defineFlags, firstUnreadArgument, flag, flagNamesOf, parseFlags } from './flag-schema'
import { findUnknownFlag } from './unknown-flag'
import type { FlagOccurrence, FlagSchema, FlagSpec } from './flag-schema'

const schema = defineFlags({
  on: flag.switch('--on', '-o'),
  value: flag.value('--value'),
  path: flag.path('--path'),
  many: flag.values('--many'),
  named: flag.named('--named'),
  spelled: flag.occurrence('--spelled'),
  given: flag.given('--value'),
})

/** Every flag schema a verb declares. */
const VERB_SCHEMAS = {
  addFlags,
  adminFlags,
  adviseFlags,
  assistFlags,
  automationsFlags,
  changelogFlags,
  checkFlags,
  clientFlags,
  deployFlags,
  designSystemFlags,
  designSystemImportFlags,
  devFlags,
  docsFlags,
  envFlags,
  heapSnapshotFlags,
  importFlags,
  initFlags,
  libraryFlags,
  loginFlags,
  mcpFlags,
  migrateFlags,
  opFlags,
  organizationsFlags,
  previewFlags,
  refreshFlags,
  reloadFlags,
  renderFlags,
  reportFlags,
  restoreFlags,
  secretFlags,
  seedFlags,
  skillsFlags,
  storageFlags,
  translationsFlags,
  updateFlags,
  usageFlags,
}

describe('parseFlags', () => {
  it('reads nothing off an empty command line', () => {
    expect(parseFlags(schema, [])).toEqual({
      on: false,
      value: undefined,
      path: undefined,
      many: [],
      named: { given: false },
      spelled: { given: false, bare: false, joined: false, first: undefined, next: undefined },
      given: false,
    })
  })

  it('reads a switch under any of its names', () => {
    expect(parseFlags(schema, ['-o']).on).toBe(true)
    expect(parseFlags(schema, ['--on=1']).on).toBe(false)
  })

  it('reads a value as the next token, whatever it is, and a path only when it is no flag', () => {
    const read = parseFlags(schema, ['--value', '--on', '--path', '--on'])
    expect(read.value).toBe('--on')
    expect(read.path).toBeUndefined()
  })

  it('reads every value of a repeatable flag, skipping one given none', () => {
    expect(parseFlags(schema, ['--many', 'a', '--many', 'b', '--many']).many).toEqual(['a', 'b'])
  })

  it('reads a named flag in both spellings, and one given no value', () => {
    expect(parseFlags(schema, ['--named=x']).named).toEqual({ given: true, value: 'x' })
    expect(parseFlags(schema, ['--named', 'y']).named).toEqual({ given: true, value: 'y' })
    expect(parseFlags(schema, ['--named=']).named).toEqual({ given: true })
    expect(parseFlags(schema, ['--named', '--on']).named).toEqual({ given: true })
  })

  it('takes everything after the first equals sign as the value, a dash included', () => {
    const read = parseFlags(schema, ['--value=a=b', '--path=-out', '--named=--on', '--many=k=-1'])
    expect(read).toMatchObject({
      value: 'a=b',
      path: '-out',
      named: { given: true, value: '--on' },
      many: ['k=-1'],
      on: false,
    })
  })

  it('reads the first of a single-value flag given twice, in either order of the spellings', () => {
    for (const [name, key] of [
      ['--value', 'value'],
      ['--path', 'path'],
    ] as const) {
      expect(parseFlags(schema, [`${name}=a`, name, 'b'])[key]).toBe('a')
      expect(parseFlags(schema, [name, 'b', `${name}=a`])[key]).toBe('b')
    }
    expect(parseFlags(schema, ['--named', 'b', '--named=a']).named.value).toBe('b')
    expect(parseFlags(schema, ['--named=a', '--named', 'b']).named.value).toBe('a')
  })

  it('reads a repeatable flag in command-line order, the spellings mixed', () => {
    const argv = ['--many', 'a', '--many=b', '--many=', '--many', 'c']
    expect(parseFlags(schema, argv).many).toEqual(['a', 'b', 'c'])
  })

  it('knows a value flag was given in either spelling, with or without a value', () => {
    for (const typed of [['--value', 'x'], ['--value=x'], ['--value'], ['--value=']]) {
      expect(parseFlags(schema, typed).given, typed.join(' ')).toBe(true)
    }
    expect(parseFlags(schema, ['--value-of', 'x']).given).toBe(false)
  })

  it('reads how a flag was spelled', () => {
    expect(parseFlags(schema, ['--spelled=a', '--spelled', 'b']).spelled).toEqual({
      given: true,
      bare: true,
      joined: true,
      first: '--spelled=a',
      next: 'b',
    })
    expect(parseFlags(schema, ['--spelled']).spelled.next).toBeUndefined()
  })
})

describe('the verbs’ flag schemas', () => {
  it.each(Object.entries(VERB_SCHEMAS))(
    '%s reads only flags the CLI accepts',
    (_name, verbSchema) => {
      const refused = flagNamesOf(verbSchema).filter(
        // `--token` is read only to refuse it: `sovrium import` names the variable to use instead.
        (name) => name !== '--token' && findUnknownFlag([name]) !== undefined
      )
      expect(refused).toEqual([])
    }
  )

  // `import`, `design-system import`, `assist` and `update` declare one of these flags themselves.
  const answering = Object.entries(VERB_SCHEMAS).flatMap(([name, verbSchema]) =>
    Object.entries<FlagSpec>(verbSchema).flatMap(([key, spec]) =>
      (spec.kind === 'switch' ? spec.names : [spec.name])
        .filter((flagName) => ['--check', '--dry-run', '--help', '-h'].includes(flagName))
        .map((flagName) => [name, flagName, verbSchema as FlagSchema, key] as const)
    )
  )

  it('finds the schemas that declare --check or --dry-run', () => {
    expect(answering.map(([name, flagName]) => `${name} ${flagName}`)).toEqual(
      expect.arrayContaining([
        'assistFlags --check',
        'designSystemImportFlags --dry-run',
        'importFlags --dry-run',
        'updateFlags --check',
      ])
    )
  })

  it.each(answering)('%s reads %s in any spelling', (_name, flagName, verbSchema, key) => {
    const isGiven = (...argv: readonly string[]): boolean => {
      const read: unknown = parseFlags(verbSchema, argv)[key]
      return typeof read === 'object' ? (read as FlagOccurrence).given : read === true
    }
    expect(isGiven('verb')).toBe(false)
    for (const typed of ['', '=true', '=false', '=']) {
      expect(isGiven('verb', `${flagName}${typed}`), `${flagName}${typed}`).toBe(true)
    }
    expect(isGiven('verb', `${flagName}-only`)).toBe(false)
  })
})

describe('a flag that takes a value, on every verb', () => {
  /** Schemas another verb's schema spreads, so their flags are held through it. */
  const SPREAD: ReadonlySet<string> = new Set([
    'cloudTargetFlags',
    'envFileFlags',
    'pageDrawFlags',
    'remoteSeedFlags',
    'shipFlags',
  ])

  it('is held for every schema a command declares', async () => {
    const root = join(import.meta.dir, '../commands')
    const files = [...new Bun.Glob('**/*.ts').scanSync(root)].filter(
      (file) => !file.endsWith('.test.ts')
    )
    const sources = await Promise.all(files.map((file) => Bun.file(join(root, file)).text()))
    const declared = sources.flatMap((source) =>
      [...source.matchAll(/const (\w+) = defineFlags\(/g)].map((match) => match[1] ?? '')
    )
    expect(declared.filter((name) => !SPREAD.has(name)).toSorted()).toEqual(
      Object.keys(VERB_SCHEMAS).toSorted()
    )
  })

  const VALUE_KINDS = ['value', 'path', 'values', 'named', 'optional'] as const
  const valueFlags = Object.entries(VERB_SCHEMAS).flatMap(([verb, verbSchema]) =>
    Object.entries<FlagSpec>(verbSchema).flatMap(([key, spec]) =>
      spec.kind !== 'switch' && VALUE_KINDS.some((kind) => kind === spec.kind)
        ? [[verb, spec.name, verbSchema as FlagSchema, key] as const]
        : []
    )
  )

  it.each(valueFlags)(
    '%s reads %s after a space or an equals sign',
    (_verb, name, verbSchema, key) => {
      const read = (...argv: readonly string[]): unknown =>
        parseFlags(verbSchema, ['verb', ...argv, 'after'])[key]
      const spaced = read(name, 'a=b')
      expect(spaced).not.toEqual(read())
      expect(read(`${name}=a=b`)).toEqual(spaced)
      // With no value it is the flag at the end of the line.
      expect(read(`${name}=`)).toEqual(parseFlags(verbSchema, ['verb', name])[key])
    }
  )

  /**
   * `--seed` and `--json` take a value on one verb and stand alone on others, so
   * the dispatcher cannot tell; `design-system` and `op` read around it.
   */
  const ALSO_A_SWITCH: ReadonlySet<string> = new Set(['--seed', '--json'])

  it.each(valueFlags.filter(([, name]) => !ALSO_A_SWITCH.has(name)))(
    '%s leaves the same arguments beside %s in both spellings',
    (_verb, name) => {
      expect(parseArgs(['verb', name, 'value', 'app.yaml']).positionalArgs).toEqual(['app.yaml'])
      expect(parseArgs(['verb', `${name}=value`, 'app.yaml']).positionalArgs).toEqual(['app.yaml'])
    }
  )

  it('is asked whether it was given with a kind that sees both spellings, never as a switch', () => {
    const readAsSwitch = Object.entries(VERB_SCHEMAS).flatMap(([verb, verbSchema]) => {
      const specs = Object.values<FlagSpec>(verbSchema)
      const taking = new Set(
        specs.flatMap((spec) =>
          spec.kind !== 'switch' && VALUE_KINDS.some((kind) => kind === spec.kind)
            ? [spec.name]
            : []
        )
      )
      return specs.flatMap((spec) =>
        spec.kind === 'switch'
          ? spec.names.filter((name) => taking.has(name)).map((name) => `${verb} ${name}`)
          : []
      )
    })
    expect(readAsSwitch).toEqual([])
  })
})

/** What `design-system` reads `--prototype` as. */
const read = (...argv: readonly string[]) =>
  drawFlagsOf(parseFlags(designSystemFlags, ['design-system', ...argv])).prototype

describe('a flag whose value is optional', () => {
  it('reads the same after a space or an equals sign, and stands alone before a config', () => {
    expect(read('app.yaml', '--prototype', 'app')).toBe('app')
    expect(read('--prototype', 'app', 'app.yaml')).toBe('app')
    expect(read('--prototype=app', 'app.yaml')).toBe('app')
    expect(read('app.yaml', '--prototype', 'board')).toBe('board')
    expect(read('--prototype', 'app.yaml')).toBe('')
    expect(read('app.yaml', '--prototype', '--pages')).toBe('')
    expect(read('app.yaml', '--prototype=')).toBe('')
    expect(read('app.yaml')).toBeUndefined()
  })
})

describe('flags that let a verb do more', () => {
  it('count only when bare', () => {
    expect(parseFlags(importFlags, ['import', '--write=false', '--apply=true'])).toMatchObject({
      write: false,
      apply: false,
    })
    expect(parseFlags(migrateFlags, ['migrate', '--allow-destructive=true'])).toMatchObject({
      allowDestructive: false,
    })
    expect(parseFlags(libraryFlags, ['library', '--yes=true']).yes).toBe(false)
  })
})

/**
 * A flag only one verb reads is declared in that verb's schema. Its spelling and
 * reading rule are part of the command-line contract, so the table below pins
 * each one.
 */
describe('flags a single verb declares', () => {
  const moved: readonly (readonly [string, Readonly<Record<string, unknown>>, string, unknown])[] =
    [
      ['init', initFlags, 'typescript', flag.switch('--typescript')],
      ['init', initFlags, 'gitInit', flag.switch('--git')],
      ['init', initFlags, 'fromUrl', flag.path('--from-url')],
      ['init', initFlags, 'fromBundle', flag.path('--from-bundle')],
      ['init', initFlags, 'expectSha256', flag.path('--expect-sha256')],
      ['init', initFlags, 'inspect', flag.switch('--inspect')],
      ['init', initFlags, 'withDemoData', flag.switch('--with-demo-data')],
      ['init', initFlags, 'allowCode', flag.switch('--allow-code')],
      ['init', initFlags, 'noDemo', flag.switch('--no-demo')],
      ['admin', adminFlags, 'password', flag.value('--password')],
      ['seed', seedFlags, 'dir', flag.value('--dir')],
      ['seed', seedFlags, 'tables', flag.values('--table')],
      ['seed', seedFlags, 'as', flag.value('--as')],
      ['seed', seedFlags, 'today', flag.value('--today')],
      ['migrate', migrateFlags, 'allowDestructive', flag.switch('--allow-destructive')],
      ['docs', docsFlags, 'full', flag.switch('--full')],
      ['docs', docsFlags, 'listSections', flag.switch('--list-sections')],
      ['docs', docsFlags, 'lang', flag.value('--lang')],
      ['docs', docsFlags, 'sections', flag.values('--section')],
      ['docs', docsFlags, 'exportRequested', flag.given('--export')],
      ['docs', docsFlags, 'exportDir', flag.path('--export')],
      ['mcp', mcpFlags, 'project', flag.value('--project')],
      ['mcp', mcpFlags, 'apps', flag.value('--apps')],
      ['mcp', mcpFlags, 'app', flag.value('--app')],
      ['library', libraryFlags, 'kind', flag.value('--kind')],
      ['library', libraryFlags, 'category', flag.value('--category')],
      ['library', libraryFlags, 'sets', flag.values('--set')],
      ['library', libraryFlags, 'as', flag.value('--as')],
      ['library', libraryFlags, 'into', flag.value('--into')],
      ['library', libraryFlags, 'noWire', flag.switch('--no-wire')],
      ['library', libraryFlags, 'tag', flag.value('--tag')],
      ['library', libraryFlags, 'limit', flag.value('--limit')],
      ['library', libraryFlags, 'all', flag.switch('--all')],
      ['library', libraryFlags, 'yes', flag.switch('--yes')],
      ['library', libraryFlags, 'update', flag.switch('--update')],
      ['skills', skillsFlags, 'target', flag.value('--target')],
      ['changelog', changelogFlags, 'list', flag.switch('--list')],
      ['changelog', changelogFlags, 'sinceRequested', flag.given('--since')],
      ['changelog', changelogFlags, 'since', flag.path('--since')],
      ['client', clientFlags, 'audience', flag.named('--audience')],
      ['restore', restoreFlags, 'dataDir', flag.path('--data-dir')],
    ]

  it.each(moved)('%s keeps the spec of %#', (_verb, verbSchema, key, spec) => {
    expect(verbSchema[key]).toEqual(spec)
  })

  it('reads a representative command line the way the dispatcher did', () => {
    const argv = ['docs', 'tables', '--lang', 'en', '--section', 'a', '--section', 'b', '--full']
    expect(parseFlags(docsFlags, argv)).toMatchObject({
      full: true,
      lang: 'en',
      sections: ['a', 'b'],
      exportRequested: false,
      exportDir: undefined,
    })
    expect(parseFlags(changelogFlags, ['changelog', '--since', '--list'])).toEqual({
      list: true,
      sinceRequested: true,
      since: undefined,
    })
    expect(
      parseFlags(seedFlags, ['seed', '--table', 'a', '--table', 'b', '--as', 'x@y.z'])
    ).toMatchObject({
      tables: ['a', 'b'],
      as: 'x@y.z',
      dir: undefined,
    })
  })
})

describe('firstUnreadArgument', () => {
  const schema = defineFlags({
    yes: flag.switch('--yes', '-y'),
    json: flag.occurrence('--json'),
    into: flag.path('--into'),
    as: flag.named('--as'),
  })
  const unreadOf = (...argv: readonly string[]) => firstUnreadArgument(schema, argv)

  it('reads the command word, the flags of the schema and their values', () => {
    expect(unreadOf('verb', '-y', '--json=1', '--into', 'dir', '--as', 'x')).toBeUndefined()
    expect(unreadOf('--as', 'x', 'verb', '--as=y')).toBeUndefined()
  })

  it('names the first flag, value on a switch or word it does not read', () => {
    expect(unreadOf('verb', '--token=secret', 'word')).toEqual({ kind: 'flag', name: '--token' })
    expect(unreadOf('verb', '--token=a\nsecret')).toEqual({ kind: 'flag', name: '--token' })
    expect(unreadOf('verb', '--yes=no')).toEqual({ kind: 'value', name: '--yes' })
    expect(unreadOf('verb', '--json', 'word')).toEqual({ kind: 'word', word: 'word' })
  })
})
