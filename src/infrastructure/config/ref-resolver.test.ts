/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import { collectRefSources, resolveRefs, resolveRefsWithSources } from './ref-resolver'

/** The rejection of `resolveRefsWithSources`, or undefined when it resolved. */
const rejectionOf = (input: unknown, baseDir: string): Promise<unknown> =>
  resolveRefsWithSources(input, baseDir).then(
    () => undefined,
    (error: unknown) => error
  )

describe('ref-resolver: array-element $ref support', () => {
  const fixture: { dir: string } = { dir: '' }

  beforeEach(async () => {
    fixture.dir = await mkdtemp(join(tmpdir(), 'sovrium-ref-resolver-'))
  })

  afterEach(async () => {
    await rm(fixture.dir, { recursive: true, force: true })
  })

  describe('resolveRefs', () => {
    test('replaces a top-level $ref object with the loaded file content', async () => {
      const refPath = join(fixture.dir, 'contacts.yaml')
      await writeFile(refPath, 'name: contacts\nfields:\n  - name: email\n    type: email\n')

      const input = { $ref: './contacts.yaml' }
      const resolved = await resolveRefs(input, fixture.dir)

      expect(resolved).toEqual({
        name: 'contacts',
        fields: [{ name: 'email', type: 'email' }],
      })
    })

    test('replaces each array-element $ref with the referenced object', async () => {
      const tablesDir = join(fixture.dir, 'tables')
      await mkdir(tablesDir, { recursive: true })
      await writeFile(
        join(tablesDir, 'contacts.yaml'),
        'name: contacts\nfields:\n  - name: email\n    type: email\n'
      )
      await writeFile(
        join(tablesDir, 'deals.yaml'),
        'name: deals\nfields:\n  - name: amount\n    type: number\n'
      )

      const input = {
        name: 'app',
        tables: [{ $ref: './tables/contacts.yaml' }, { $ref: './tables/deals.yaml' }],
      }
      const resolved = (await resolveRefs(input, fixture.dir)) as { tables: ReadonlyArray<unknown> }

      expect(resolved.tables).toEqual([
        { name: 'contacts', fields: [{ name: 'email', type: 'email' }] },
        { name: 'deals', fields: [{ name: 'amount', type: 'number' }] },
      ])
    })

    test('preserves order when an array mixes inline entries with $ref entries', async () => {
      await writeFile(
        join(fixture.dir, 'deals.yaml'),
        'name: deals\nfields:\n  - name: amount\n    type: number\n'
      )

      const input = {
        tables: [
          { name: 'contacts', fields: [{ name: 'email', type: 'email' }] },
          { $ref: './deals.yaml' },
          { name: 'tasks', fields: [{ name: 'title', type: 'single_line_text' }] },
        ],
      }
      const resolved = (await resolveRefs(input, fixture.dir)) as {
        tables: ReadonlyArray<{ readonly name: string }>
      }

      expect(resolved.tables.map((t) => t.name)).toEqual(['contacts', 'deals', 'tasks'])
    })

    test('throws "Circular $ref detected:" when an array-element $ref creates a cycle', async () => {
      await writeFile(join(fixture.dir, 'a.yaml'), 'name: a\ntables:\n  - $ref: ./b.yaml\n')
      await writeFile(join(fixture.dir, 'b.yaml'), 'name: b\ntables:\n  - $ref: ./a.yaml\n')

      const input = { tables: [{ $ref: './a.yaml' }] }

      const caught = await resolveRefs(input, fixture.dir).then(
        () => undefined,
        (error: unknown) => error
      )
      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toContain('Circular $ref detected:')
      expect((caught as Error).message).toMatch(/a\.yaml/)
    })

    test('reports the absolute path when an array-element $ref points to a missing file', async () => {
      const input = { tables: [{ $ref: './nope.yaml' }] }

      const caught = await resolveRefs(input, fixture.dir).then(
        () => undefined,
        (error: unknown) => error
      )
      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toContain('Referenced file not found:')
      expect((caught as Error).message).toContain(resolve(fixture.dir, 'nope.yaml'))
    })
  })

  describe('collectRefSources', () => {
    test('records top-level $ref properties unchanged', () => {
      const data = {
        name: 'app',
        tables: { $ref: './tables.yaml' },
        pages: { $ref: './pages.yaml' },
      }
      const sources = collectRefSources(data, fixture.dir)

      expect(sources.get('tables')).toBe(resolve(fixture.dir, './tables.yaml'))
      expect(sources.get('pages')).toBe(resolve(fixture.dir, './pages.yaml'))
      expect(sources.size).toBe(2)
    })

    test('records per-index keys for array-element $ref entries', () => {
      const data = {
        name: 'app',
        tables: [{ $ref: './tables/contacts.yaml' }, { $ref: './tables/deals.yaml' }],
      }
      const sources = collectRefSources(data, fixture.dir)

      expect(sources.get('tables[0]')).toBe(resolve(fixture.dir, './tables/contacts.yaml'))
      expect(sources.get('tables[1]')).toBe(resolve(fixture.dir, './tables/deals.yaml'))
      expect(sources.size).toBe(2)
    })

    test('skips inline (non-$ref) array entries when collecting sources', () => {
      const data = {
        tables: [
          { name: 'contacts', fields: [] },
          { $ref: './deals.yaml' },
          { name: 'tasks', fields: [] },
        ],
      }
      const sources = collectRefSources(data, fixture.dir)

      // Only the $ref entry at index 1 is recorded
      expect(sources.size).toBe(1)
      expect(sources.get('tables[1]')).toBe(resolve(fixture.dir, './deals.yaml'))
    })

    test('returns an empty map when the root value is not a plain object', () => {
      expect(collectRefSources(null, fixture.dir).size).toBe(0)
      expect(collectRefSources(undefined, fixture.dir).size).toBe(0)
      expect(collectRefSources([{ $ref: './x.yaml' }], fixture.dir).size).toBe(0)
      expect(collectRefSources('string', fixture.dir).size).toBe(0)
    })
  })

  describe('resolveRefsWithSources', () => {
    test('resolves exactly like resolveRefs and lists every file read', async () => {
      await writeFile(join(fixture.dir, 'pages.yaml'), '- name: home\n  path: /\n')
      await writeFile(join(fixture.dir, 'tables.yaml'), '- name: contacts\n  fields: []\n')

      const input = {
        name: 'app',
        pages: { $ref: './pages.yaml' },
        tables: { $ref: './tables.yaml' },
      }
      const { resolved, files } = await resolveRefsWithSources(input, fixture.dir)

      expect(resolved).toEqual(await resolveRefs(input, fixture.dir))
      expect([...files].sort()).toEqual(
        [resolve(fixture.dir, 'pages.yaml'), resolve(fixture.dir, 'tables.yaml')].sort()
      )
    })

    test('follows a $ref inside a $ref-ed file and reports BOTH files', async () => {
      const pagesDir = join(fixture.dir, 'pages')
      await mkdir(pagesDir, { recursive: true })
      await writeFile(join(fixture.dir, 'pages.yaml'), '- $ref: ./pages/home.yaml\n')
      await writeFile(join(pagesDir, 'home.yaml'), 'name: home\npath: /\n')

      const input = { name: 'app', pages: { $ref: './pages.yaml' } }
      const { resolved, files } = await resolveRefsWithSources(input, fixture.dir)

      expect(resolved).toEqual({ name: 'app', pages: [{ name: 'home', path: '/' }] })
      // The nested file is the one `collectRefSources` cannot see: it is
      // named inside pages.yaml, not at the top level of the root.
      expect(files).toEqual([resolve(fixture.dir, 'pages.yaml'), resolve(pagesDir, 'home.yaml')])
    })

    test('lists a file referenced twice only once', async () => {
      await writeFile(join(fixture.dir, 'shared.yaml'), 'name: shared\n')

      const input = {
        first: { $ref: './shared.yaml' },
        second: { $ref: './shared.yaml' },
        list: [{ $ref: './shared.yaml' }],
      }
      const { files } = await resolveRefsWithSources(input, fixture.dir)

      expect(files).toEqual([resolve(fixture.dir, 'shared.yaml')])
    })

    test('reports no files when the document holds no $ref', async () => {
      const input = { name: 'app', pages: [{ name: 'home', path: '/' }] }
      const { resolved, files } = await resolveRefsWithSources(input, fixture.dir)

      expect(resolved).toEqual(input)
      expect(files).toEqual([])
    })

    test('still throws "Circular $ref detected:" on a cycle', async () => {
      await writeFile(join(fixture.dir, 'a.yaml'), 'next:\n  $ref: ./b.yaml\n')
      await writeFile(join(fixture.dir, 'b.yaml'), 'next:\n  $ref: ./a.yaml\n')

      await expect(resolveRefsWithSources({ $ref: './a.yaml' }, fixture.dir)).rejects.toThrow(
        'Circular $ref detected:'
      )
    })

    describe('a $ref to a file that does not exist yet', () => {
      // A watcher re-derives what it follows from what a load READ. A refusal
      // that carried no files would leave the missing one as the one file
      // nobody watches, and creating it would reload nothing. So the refusal
      // carries the graph it got through.

      test('keeps the message and names the missing file, absolute', async () => {
        await writeFile(join(fixture.dir, 'home.yaml'), 'name: home\npath: /\n')

        const caught = await rejectionOf(
          {
            pages: [{ $ref: './home.yaml' }, { $ref: './about.yaml' }],
          },
          fixture.dir
        )

        expect(caught).toBeInstanceOf(Error)
        expect((caught as Error).message).toContain('Referenced file not found:')
        expect(caught).toMatchObject({ missingPath: resolve(fixture.dir, 'about.yaml') })
      })

      test('lists the missing file among the files the load reports', async () => {
        await writeFile(join(fixture.dir, 'home.yaml'), 'name: home\npath: /\n')

        const caught = await rejectionOf(
          {
            pages: [{ $ref: './home.yaml' }, { $ref: './about.yaml' }],
          },
          fixture.dir
        )

        expect((caught as { readonly files?: unknown }).files).toEqual(
          expect.arrayContaining([resolve(fixture.dir, 'about.yaml')])
        )
      })

      test('lists the file that named it when the missing file is two levels down', async () => {
        const pagesDir = join(fixture.dir, 'pages')
        await mkdir(pagesDir, { recursive: true })
        await writeFile(
          join(fixture.dir, 'pages.yaml'),
          '- $ref: ./pages/home.yaml\n- $ref: ./pages/about.yaml\n'
        )
        await writeFile(join(pagesDir, 'home.yaml'), 'name: home\npath: /\n')

        const caught = await rejectionOf(
          { name: 'app', pages: { $ref: './pages.yaml' } },
          fixture.dir
        )

        expect(caught).toMatchObject({ missingPath: resolve(pagesDir, 'about.yaml') })
        // `pages.yaml` is the file the author will save next if they rename the
        // leaf instead of creating it: it must stay followed too.
        expect((caught as { readonly files?: unknown }).files).toEqual(
          expect.arrayContaining([
            resolve(fixture.dir, 'pages.yaml'),
            resolve(pagesDir, 'about.yaml'),
          ])
        )
      })
    })
  })

  describe('a bare-name $ref (a component template placement)', () => {
    test('is left in the tree and never read from disk', async () => {
      const input = {
        pages: [{ name: 'home', path: '/', components: [{ $ref: 'trust-strip' }] }],
      }
      const { resolved, files } = await resolveRefsWithSources(input, fixture.dir)

      expect(resolved).toEqual(input)
      expect(files).toEqual([])
    })

    test('is resolved beside path-shaped includes, which are still read', async () => {
      await writeFile(join(fixture.dir, '_footer.yaml'), 'type: text\ncontent: Footer\n')
      const input = { components: [{ $ref: 'plan-card' }, { $ref: '_footer.yaml' }] }
      const resolved = await resolveRefs(input, fixture.dir)

      expect(resolved).toEqual({
        components: [{ $ref: 'plan-card' }, { type: 'text', content: 'Footer' }],
      })
    })

    test('is not recorded as a watched source', () => {
      const sources = collectRefSources(
        { components: { $ref: 'plan-card' }, pages: [{ $ref: 'hero' }] },
        fixture.dir
      )
      expect(sources.size).toBe(0)
    })
  })
})

describe('ref-resolver: the project jail named through a link', () => {
  const fixture: { real: string; linked: string } = { real: '', linked: '' }

  beforeEach(async () => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-ref-jail-')))
    fixture.real = join(parent, 'project')
    fixture.linked = join(parent, 'linked-project')
    await mkdir(join(fixture.real, 'config'), { recursive: true })
    await writeFile(join(fixture.real, 'config', 'auth.yaml'), 'strategies: []\n')
    await writeFile(join(parent, 'outside.yaml'), 'secret: 1\n')
    await symlink(fixture.real, fixture.linked)
  })

  afterEach(async () => {
    await rm(join(fixture.real, '..'), { recursive: true, force: true })
  })

  test('reads a file of the project at its real path when the root names it through a link', async () => {
    const env = { SOVRIUM_PROJECT_DIR: fixture.linked }
    const { resolved } = await resolveRefsWithSources(
      { auth: { $ref: './config/auth.yaml' } },
      fixture.real,
      { env }
    )
    expect(resolved).toEqual({ auth: { strategies: [] } })
  })

  test('still refuses a file outside the project', async () => {
    const env = { SOVRIUM_PROJECT_DIR: fixture.linked }
    const error = await resolveRefsWithSources({ x: { $ref: '../outside.yaml' } }, fixture.real, {
      env,
    }).then(
      () => undefined,
      (cause: unknown) => cause
    )
    expect(String(error)).toContain('resolves outside the project directory')
  })
})
