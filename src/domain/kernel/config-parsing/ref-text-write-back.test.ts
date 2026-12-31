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
  splitTree,
  type AssembledConfig,
  type SplitText,
} from './ref-text-write-back'
import { readYaml } from './yaml-open-path'

const FILES = {
  '/app/app.yaml': `# The app.
name: studio
tables:
  - $ref: ./config/tasks.yaml
pages:
  - $ref: ./config/tasks-page.yaml
  - $ref: ./config/archive.yaml
design: { $ref: ./config/design.json }
`,
  '/app/config/tasks.yaml': `# What is to do.
name: tasks
fields:
  - { id: 1, name: name } # the task
`,
  '/app/config/tasks-page.yaml': `name: tasks
path: /tasks
components: { $ref: ./_rows.yaml }
`,
  '/app/config/archive.yaml': `name: archive
path: /archive
components: { $ref: ./_rows.yaml }
`,
  '/app/config/_rows.yaml': `- { type: table, columns: [name] }
`,
  '/app/config/design.json': `{
  "color": "red"
}
`,
}

const target = (from: string, ref: string) => resolve(dirname(from), ref)

const assembled = (files: Readonly<Record<string, string>> = FILES): AssembledConfig => {
  const config = assembleTexts('/app/app.yaml', new Map(Object.entries(files)), target)
  if (config === undefined) throw new Error('not assembled')
  return config
}

describe('assembleTexts', () => {
  test('writes one text holding what every file says', () => {
    expect(assembled().text).toContain('name: tasks')
    expect(assembled().text).not.toContain('$ref')
  })

  test('keeps the include of a file it was not given', () => {
    const { '/app/config/design.json': _left, ...rest } = FILES
    expect(assembled(rest).text).toContain('$ref: "./config/design.json"')
  })

  test('answers nothing when a file does not read', () => {
    const files = new Map(Object.entries({ ...FILES, '/app/config/tasks.yaml': 'a: [1' }))
    expect(assembleTexts('/app/app.yaml', files, target)).toBeUndefined()
  })
})

/** The files of `config` once its one text reads as `text`. */
const splitText = (config: AssembledConfig, text: string): SplitText =>
  splitTree(config, readYaml(text))

describe('splitTree', () => {
  test('writes nothing for the same text', () => {
    const config = assembled()
    expect(splitText(config, config.text)).toEqual({ kind: 'changes', changes: [] })
  })

  test('writes each value in the file that holds it, and the root last', () => {
    const config = assembled()
    const text = config.text.replace('name: studio', 'name: atelier').replace('red', 'blue')
    const split = splitText(config, text)
    if (split.kind !== 'changes') throw new Error(split.kind)
    expect(split.changes).toEqual([
      {
        path: '/app/config/design.json',
        before: FILES['/app/config/design.json'],
        after: '{\n  "color": "blue"\n}\n',
      },
      {
        path: '/app/app.yaml',
        before: FILES['/app/app.yaml'],
        after: FILES['/app/app.yaml'].replace('name: studio', 'name: atelier'),
      },
    ])
  })

  test('refuses a shared file changed for one of its places, naming the other', () => {
    const config = assembled()
    const at = config.text.indexOf('type: table')
    const text = `${config.text.slice(0, at)}type: list${config.text.slice(at + 'type: table'.length)}`
    expect(splitText(config, text)).toEqual({
      kind: 'shared',
      path: '/app/config/_rows.yaml',
      others: [['pages', 1, 'components']],
    })
  })

  test('writes once a shared file changed alike in every place', () => {
    const config = assembled()
    const split = splitText(config, config.text.replaceAll('type: table', 'type: list'))
    expect(split.kind === 'changes' && split.changes.map(({ after }) => after)).toEqual([
      '- { type: list, columns: [name] }\n',
    ])
  })

  test('says which file is written in a way it cannot change', () => {
    const config = assembled({
      ...FILES,
      '/app/config/tasks.yaml': `name: tasks\nfields: &all\n  - &first { id: 1, name: name }\n  - *first\n`,
    })
    expect(splitText(config, config.text.replace('name: name', 'name: title'))).toEqual({
      kind: 'unwritable',
      path: '/app/config/tasks.yaml',
    })
  })

  const FLEET = { name: 'fleet', fields: [{ id: 1, name: 'plate' }] }

  test('adds a created file before the ones that name it, no old file taking its content', () => {
    const config = assembled()
    const tree = config.tree as { readonly tables: readonly unknown[] }
    const created = new Map([['/app/config/tables/fleet.yaml', 'name: fleet\n']])
    const split = splitTree(
      config,
      { ...tree, tables: [{ $ref: './config/tables/fleet.yaml' }] },
      { created }
    )
    if (split.kind !== 'changes') throw new Error(split.kind)
    expect(split.changes).toEqual([
      { path: '/app/config/tables/fleet.yaml', before: undefined, after: 'name: fleet\n' },
      {
        path: '/app/app.yaml',
        before: FILES['/app/app.yaml'],
        after: FILES['/app/app.yaml'].replace('./config/tasks.yaml', './config/tables/fleet.yaml'),
      },
      { path: '/app/config/tasks.yaml', before: FILES['/app/config/tasks.yaml'], after: undefined },
    ])
  })

  test('takes away the file of a removed part, and leaves a piece another part uses', () => {
    const config = assembled()
    const tree = config.tree as { readonly pages: readonly unknown[] }
    const split = splitTree(config, { ...tree, pages: tree.pages.slice(0, 1) })
    if (split.kind !== 'changes') throw new Error(split.kind)
    expect(split.changes.map(({ path, after }) => [path, after === undefined])).toEqual([
      ['/app/app.yaml', false],
      ['/app/config/archive.yaml', true],
    ])
  })

  test('takes away the shared piece with the last part using it', () => {
    const config = assembled()
    const split = splitTree(config, { ...(config.tree as object), pages: [] })
    if (split.kind !== 'changes') throw new Error(split.kind)
    expect(
      split.changes.filter(({ after }) => after === undefined).map(({ path }) => path)
    ).toEqual(['/app/config/_rows.yaml', '/app/config/archive.yaml', '/app/config/tasks-page.yaml'])
  })

  test('keeps the root as its author wrote it, but for the part given a file', () => {
    const text = '# Mine.\nname: studio # ours\ntables:\n  - { id: 1, name: tasks }\n'
    const alone = rootFileAlone('/app/app.yaml', text, target)
    const draft = `${text}  - id: 2\n    name: fleet\n    fields:\n      - { id: 1, name: plate }\n`
    const next = {
      name: 'studio',
      tables: [{ id: 1, name: 'tasks' }, { $ref: './config/tables/fleet.yaml' }],
    }
    const created = new Map([['/app/config/tables/fleet.yaml', JSON.stringify(FLEET)]])
    const split = splitTree(alone, next, { created, rootDraft: draft })
    expect(split.kind === 'changes' && split.changes.at(-1)?.after).toBe(
      `${text}  - $ref: ./config/tables/fleet.yaml\n`
    )
  })
})
