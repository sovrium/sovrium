/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { entryForms, libraryEntryId } from '@/library/manifest/define'
import { planBlockForms } from './add-forms'
import type { LibraryEntry } from '@/library/manifest/define'

/** Every scratch directory this file creates, removed once its tests finish. */
const scratchDirs: string[] = []
const trackScratch = (dir: string): string => {
  scratchDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true })
})

const block = {
  kind: 'block',
  slug: 'add-member',
  title: 'Add a member',
  category: 'application',
  tags: [],
  description: 'Adds a member.',
  notes: [],
  params: [],
  env: [],
  requires: [],
  forms: ({ name }: { readonly name: string }) => [
    {
      name,
      title: 'New member',
      submitTo: { table: 'members' },
      fields: [{ kind: 'table-field', column: 'email' }],
    },
  ],
  build: ({ name }: { readonly name: string }) => ({ name, type: 'form', formRef: name }),
} as unknown as LibraryEntry

const input = (configDir: string, overrides: Record<string, unknown> = {}) => ({
  catalogue: { entryForms, libraryEntryId },
  version: '1.2.3',
  format: 'yaml' as const,
  configPath: join(configDir, 'app.yaml'),
  takenNames: new Set<string>(),
  parsed: { forms: [{ id: 3 }, { id: 1 }] },
  entry: block,
  target: { name: 'add-member', params: {} },
  ...overrides,
})

describe('planBlockForms', () => {
  test('a new form takes the next id the config does not use, under the provenance line', async () => {
    const dir = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-library-forms-')))
    const planned = await planBlockForms(input(dir))
    if (typeof planned === 'string') throw new TypeError(planned)
    expect(planned).toHaveLength(1)
    expect(planned[0]?.key).toBe('forms')
    expect(planned[0]?.relativePath).toBe('library/form/add-member.yaml')
    expect(planned[0]?.content).toStartWith('# sovrium-library: block/add-member@1.2.3\n')
    expect(planned[0]?.content).toMatch(/^id: 4$/m)
    expect(planned[0]?.present).toBe(false)
  })

  test('an installed form keeps its id, so a re-install writes the same bytes', async () => {
    const dir = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-library-forms-')))
    const first = await planBlockForms(input(dir))
    if (typeof first === 'string') throw new TypeError(first)
    mkdirSync(join(dir, 'library/form'), { recursive: true })
    writeFileSync(join(dir, 'library/form/add-member.yaml'), first[0]!.content)
    const again = await planBlockForms(
      input(dir, { parsed: { forms: [{ id: 3 }, { id: 4 }, { id: 9 }] } })
    )
    if (typeof again === 'string') throw new TypeError(again)
    expect(again[0]?.content).toBe(first[0]?.content)
    expect(again[0]?.present).toBe(true)
  })

  test('a form name the config already uses is refused by name', async () => {
    const dir = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-library-forms-')))
    const planned = await planBlockForms(input(dir, { takenNames: new Set(['add-member']) }))
    expect(planned).toBeString()
    expect(planned as string).toContain('already defines a form named "add-member"')
  })

  test('an edited form fragment is never overwritten', async () => {
    const dir = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-library-forms-')))
    mkdirSync(join(dir, 'library/form'), { recursive: true })
    writeFileSync(join(dir, 'library/form/add-member.yaml'), 'id: 4\nname: add-member\n')
    const planned = await planBlockForms(input(dir))
    expect(planned as string).toContain('was edited after it was installed')
  })

  test('an unedited form re-added with new parameters is rewritten, an edited one kept', async () => {
    const titled = {
      ...block,
      params: [{ name: 'title', description: 'The title.', type: 'string', default: 'New member' }],
      forms: ({
        name,
        params,
      }: {
        readonly name: string
        readonly params: Record<string, unknown>
      }) => [{ name, title: params['title'], submitTo: { table: 'members' }, fields: [] }],
    } as unknown as LibraryEntry
    const dir = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-library-forms-')))
    const at = (title: string) =>
      input(dir, { entry: titled, target: { name: 'add-member', params: { title } } })
    const first = await planBlockForms(at('New member'))
    if (typeof first === 'string') throw new TypeError(first)
    expect(first[0]?.content.split('\n')[1]).toBe('# sovrium-library-params: title=New%20member')
    mkdirSync(join(dir, 'library/form'), { recursive: true })
    writeFileSync(join(dir, 'library/form/add-member.yaml'), first[0]!.content)

    const again = await planBlockForms(at('Add a member'))
    if (typeof again === 'string') throw new TypeError(again)
    expect(again[0]?.present).toBe(false)
    expect(again[0]?.updated).toEqual(['title New member → Add a member'])
    expect(again[0]?.expectedDigest).toBeString()
    expect(again[0]?.content).toMatch(/^id: 4$/m)

    writeFileSync(
      join(dir, 'library/form/add-member.yaml'),
      first[0]!.content.replace('title: New member', 'title: Nouveau membre')
    )
    expect(await planBlockForms(at('Add a member'))).toContain('with the parameters it records')
  })
})
