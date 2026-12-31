/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { dirname, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  assembleTexts,
  rootFileAlone,
  type ConfigFiles,
  type SplitText,
} from '@/domain/kernel/config-parsing/ref-text-write-back'
import { resolveTrees } from '@/domain/kernel/config-parsing/ref-write-back'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { LAYOUT_MEMBER_KEYS, LAYOUT_SINGLE_KEYS } from './app-file-layout'
import { placeAppParts, type PlacementOptions } from './app-file-placement-service'

const target = (from: string, ref: string) => resolve(dirname(from), ref)

const read = (files: Readonly<Record<string, string>>): ConfigFiles => {
  const texts = new Map(Object.entries(files).map(([path, text]) => [`/app/${path}`, text]))
  const config =
    texts.size === 1
      ? rootFileAlone('/app/app.yaml', files['app.yaml'] ?? '', target)
      : assembleTexts('/app/app.yaml', texts, target)
  if (config === undefined) throw new Error('not read')
  return config
}

/** The files a placement writes, by path in the app: its text, or nothing for one taken away. */
const written = (split: SplitText): Readonly<Record<string, string | undefined>> => {
  if (split.kind !== 'changes') throw new Error(split.kind)
  return Object.fromEntries(
    split.changes.map(({ path, after }) => [path.replace('/app/', ''), after])
  )
}

type App = Record<string, any>

/** Place what `change` makes of the app, and check the files then hold that very app. */
const placed = (
  files: Readonly<Record<string, string>>,
  change: (app: App) => App,
  options: Partial<PlacementOptions> = {}
) => {
  const config = read(files)
  const next = change(structuredClone(config.tree) as App)
  const split = placeAppParts(config, next, { standing: [], ...options })
  const now = written(split)
  const texts = Object.entries({ ...files, ...now }).flatMap(([path, text]) =>
    text === undefined ? [] : [[`/app/${path}`, readYaml(text)] as const]
  )
  expect(resolveTrees({ root: '/app/app.yaml', target }, new Map(texts))).toEqual(next)
  return now
}

const MANY = {
  'app.yaml': `# The studio.
name: studio
auth: { $ref: ./config/auth.yaml }
tables:
  - $ref: ./config/tables/tasks.yaml
`,
  'config/auth.yaml': 'strategies: [{ type: emailAndPassword }]\n',
  'config/tables/tasks.yaml': 'id: 1\nname: tasks\nfields: [{ id: 1, name: title }]\n',
}

const FLEET = { id: 2, name: 'fleet', fields: [{ id: 1, name: 'plate' }] }
const PAGE = { name: 'About Us', path: '/about', components: [{ type: 'text', content: 'Hi' }] }

const adding =
  (...tables: readonly App[]) =>
  (app: App) => ({
    ...app,
    tables: [...(app['tables'] ?? []), ...tables],
  })

describe('placeAppParts', () => {
  test('gives each new part its file, and the root one line for each', () => {
    const now = placed(MANY, (app) => ({ ...adding(FLEET)(app), pages: [PAGE] }))
    expect(Object.keys(now)).toEqual([
      'config/pages/About Us.yaml',
      'config/tables/fleet.yaml',
      'app.yaml',
    ])
    expect(now['app.yaml']).toBe(
      `${MANY['app.yaml']}  - $ref: ./config/tables/fleet.yaml\npages:\n  - $ref: ./config/pages/About Us.yaml\n`
    )
  })

  test('gives the design an app gains its file, and leaves one it has where it is', () => {
    const now = placed(MANY, (app) => ({ ...app, design: { colors: { primary: 'red' } } }))
    expect(Object.keys(now)).toEqual(['config/design.yaml', 'app.yaml'])
    expect(now['app.yaml']).toContain('design:\n  $ref: ./config/design.yaml\n')
    const inside = { 'app.yaml': 'name: studio\ndesign: { colors: { primary: red } }\n' }
    expect(placed(inside, (app) => ({ ...app, design: { colors: { primary: 'blue' } } }))).toEqual({
      'app.yaml': 'name: studio\ndesign: { colors: { primary: blue } }\n',
    })
  })

  test.each(LAYOUT_MEMBER_KEYS.map((key) => [key]))('gives a new member of %s its file', (key) => {
    const now = placed(MANY, (app) => ({
      ...app,
      [key]: [...(app[key] ?? []), { name: 'first', note: 'x' }],
    }))
    expect(Object.keys(now)).toEqual([`config/${key}/first.yaml`, 'app.yaml'])
    expect(now['app.yaml']).toContain(`  - $ref: ./config/${key}/first.yaml\n`)
  })

  test.each(LAYOUT_SINGLE_KEYS.map((key) => [key]))('gives %s, new, one file', (key) => {
    const root = { 'app.yaml': 'name: studio\n' }
    const file = `config/${key}.yaml`
    const named = `name: studio\n${key}:\n  $ref: ./${file}\n`
    for (const block of [{ kept: 'x' }, [{ key: 'A' }, { key: 'B' }], {}, []])
      expect(placed(root, (app) => ({ ...app, [key]: block }))).toEqual({
        [file]: expect.any(String),
        'app.yaml': named,
      })
  })

  test('keeps in the root file a key whose value is one word, and one the root file reads', () => {
    const now = placed(MANY, (app) => ({
      ...app,
      analytics: true,
      badge: false,
      sharedFolders: ['../brand'],
    }))
    expect(Object.keys(now)).toEqual(['app.yaml'])
  })

  test('adds to a list where it is written: in its own file alone, or in the root file', () => {
    const word = { term: 'Account', table: 'tasks' }
    const rule = { rule: 'Called back within two days' }
    const root = 'name: studio # ours\n'
    const first = placed({ 'app.yaml': root }, (app) => ({ ...app, glossary: [word] }))
    expect(first).toEqual({
      'config/glossary.yaml': '- { term: Account, table: tasks }\n',
      'app.yaml': `${root}glossary:\n  $ref: ./config/glossary.yaml\n`,
    })
    const adding = (app: App) => ({ ...app, glossary: [...app['glossary'], rule] })
    expect(placed(first as Record<string, string>, adding)).toEqual({
      'config/glossary.yaml':
        '- { term: Account, table: tasks }\n- { rule: Called back within two days }\n',
    })
    const inside = `${root}glossary:\n  - { term: Account } # said by Lise\n`
    expect(placed({ 'app.yaml': inside }, adding)).toEqual({
      'app.yaml': `${inside}  - { rule: Called back within two days }\n`,
    })
  })

  test('takes the file of a list away with its last line, as a removed part goes', () => {
    const files = {
      'app.yaml': 'name: studio\nglossary: { $ref: ./config/glossary.yaml }\n',
      'config/glossary.yaml': '- { term: Account }\n',
    }
    expect(placed(files, ({ glossary: _, ...app }) => app)).toEqual({
      'app.yaml': 'name: studio\n',
      'config/glossary.yaml': undefined,
    })
  })

  test('names the file of a decision by its id, and changes it there', () => {
    const decision = { id: 'D-7', title: 'One list per thing', status: 'accepted' }
    const files = { 'app.yaml': 'name: studio\n' }
    const first = placed(files, (app) => ({ ...app, decisions: [decision] }))
    expect(Object.keys(first)).toEqual(['config/decisions/D-7.yaml', 'app.yaml'])
    const next = { ...decision, id: 'D-8', title: 'Two lists' }
    const second = placed(first as Record<string, string>, (app) => ({
      ...app,
      decisions: [{ ...decision, status: 'superseded' }, next],
    }))
    expect(Object.keys(second)).toEqual([
      'config/decisions/D-8.yaml',
      'config/decisions/D-7.yaml',
      'app.yaml',
    ])
    expect(second['config/decisions/D-7.yaml']).toContain('status: superseded')
  })

  test('changes a part where it is written, one renamed included', () => {
    const renamed = placed(MANY, (app) => ({
      ...app,
      tables: [{ ...app['tables'][0], name: 'errands' }, FLEET],
    }))
    expect(renamed['config/tables/tasks.yaml']).toContain('name: errands')
    expect(renamed['config/tables/fleet.yaml']).toContain('name: fleet')
    expect(Object.keys(renamed)).not.toContain('config/tables/errands.yaml')
  })

  test('takes a removed part away with its file, a new one never written in it', () => {
    const now = placed(MANY, (app) => ({ ...app, tables: [FLEET] }))
    expect(now['config/tables/tasks.yaml']).toBeUndefined()
    expect(Object.keys(now)).toEqual([
      'config/tables/fleet.yaml',
      'app.yaml',
      'config/tables/tasks.yaml',
    ])
  })

  test('names a new part from the file its list is written in', () => {
    const elsewhere = {
      'app.yaml': 'name: studio\ntables: { $ref: ./parts/things.yaml }\n',
      'parts/things.yaml': '# All of them.\n- { id: 1, name: tasks }\n',
    }
    const now = placed(elsewhere, adding(FLEET))
    expect(now['parts/things.yaml']).toBe(
      '# All of them.\n- { id: 1, name: tasks }\n- $ref: ../config/tables/fleet.yaml\n'
    )
    expect(Object.keys(now)).toEqual(['config/tables/fleet.yaml', 'parts/things.yaml'])
  })

  test('leaves alone what stands on disk, letter case aside, and what it just placed', () => {
    const now = placed(MANY, adding(FLEET, { ...FLEET, id: 3, name: 'Fleet' }), {
      standing: ['config/tables/FLEET.yaml'],
    })
    expect(Object.keys(now)).toEqual([
      'config/tables/Fleet-3.yaml',
      'config/tables/fleet-2.yaml',
      'app.yaml',
    ])
  })

  test('keeps every line of an app in one file, as its author changed it', () => {
    const root = '# Mine.\nname: studio # ours\ntables:\n  - { id: 1, name: tasks } # to do\n'
    const draft = `${root}  - id: 2\n    name: fleet\n    fields:\n      - { id: 1, name: plate }\n`
    const now = placed({ 'app.yaml': root }, adding(FLEET), { rootDraft: draft })
    expect(now['app.yaml']).toBe(`${root}  - $ref: ./config/tables/fleet.yaml\n`)
  })

  test('writes a whole app that is not on disk yet, a file to each part', () => {
    const app = { name: 'studio', auth: { strategies: [] }, tables: [FLEET], pages: [PAGE] }
    const now = placed({ 'app.yaml': 'name: studio\n' }, () => app)
    expect(Object.keys(now)).toEqual([
      'config/auth.yaml',
      'config/pages/About Us.yaml',
      'config/tables/fleet.yaml',
      'app.yaml',
    ])
    expect(now['app.yaml']).not.toContain('plate')
  })

  test('keeps every part inside an app whose root is JSON', () => {
    const config = rootFileAlone('/app/app.json', '{\n  "name": "studio"\n}\n', target)
    const next = { name: 'studio', tables: [FLEET], env: [{ key: 'A' }], buckets: [{ name: 'b' }] }
    const split = placeAppParts(config, next, { standing: [] })
    expect(Object.keys(written(split))).toEqual(['app.json'])
    expect(JSON.parse(written(split)['app.json'] ?? '')).toEqual(next)
  })
})
