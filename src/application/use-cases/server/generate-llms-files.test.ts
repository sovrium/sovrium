/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { generateLlmsFiles } from '@/application/use-cases/server/generate-llms-files'
import { ContentDirReaderLive } from '@/infrastructure/markdown/content-dir-reader-live'
import type { FileSystemLike } from '@/application/use-cases/server/generate-static-helpers'
import type { App } from '@/domain/models/app'

/**
 * The BUILD half of llms locale scoping.
 *
 * ADR-010 leaves application use-cases to E2E, and the LIVE routes are covered
 * there (the pages llms specs). `sovrium build` writing the same files is
 * not: the static build produces a directory rather than a response, so no
 * running server exists for a spec to address. Without this test the two halves
 * could silently disagree — a built site serving every translation at its root
 * while the server it was built from serves one locale per route — and nothing
 * in the suite would notice.
 *
 * The filesystem is a capture, not a temp directory: what needs pinning is
 * WHICH paths are written and what each one holds, and a real `mkdir` would
 * only add I/O to an assertion about names.
 */

/** A `FileSystemLike` that records every write instead of performing one. */
const capturingFs = (): {
  readonly fs: FileSystemLike
  readonly written: Map<string, string>
  readonly directories: string[]
} => {
  const written = new Map<string, string>()
  const directories: string[] = []
  return {
    written,
    directories,
    fs: {
      makeDirectory: (path) =>
        Effect.sync(() => {
          directories.push(path)
        }),
      writeFile: (path, data) =>
        Effect.sync(() => {
          written.set(path, data)
        }),
      writeFileAtomically: () => Effect.die('unexpected writeFileAtomically'),
      readFile: () => Effect.succeed(''),
      exists: () => Effect.succeed(false),
      isDirectory: () => Effect.succeed(false),
      readDirectory: () => Effect.succeed([]),
      remove: () => Effect.die('unexpected remove'),
      makeTemporaryDirectory: () => Effect.die('unexpected makeTemporaryDirectory'),
    },
  }
}

const docsPage = (id: string, lang: 'en' | 'fr') => ({
  id,
  name: `docs-${lang}`,
  path: `/${lang}/docs/:slug`,
  components: [],
  contentDir: {
    directory: `specs/fixtures/content/docs-i18n/${lang}`,
    slugFrom: 'filename' as const,
  },
})

/** The shared-source collection: one directory declared once per locale. */
const notesPage = (id: string, lang: 'en' | 'fr') => ({
  id,
  name: `notes-${lang}`,
  path: `/${lang}/notes/:slug`,
  components: [],
  contentDir: {
    directory: 'specs/fixtures/content/notes-shared',
    slugFrom: 'filename' as const,
  },
})

const BILINGUAL_APP = {
  name: 'llms-build-app',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  pages: [docsPage('1', 'en'), docsPage('2', 'fr'), notesPage('3', 'en'), notesPage('4', 'fr')],
} as unknown as App

const UNPREFIXED_APP = {
  name: 'llms-build-unprefixed',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs-i18n/en',
        slugFrom: 'filename' as const,
      },
    },
  ],
} as unknown as App

const runBuild = async (app: App) => {
  const { fs, written, directories } = capturingFs()
  const emitted = await Effect.runPromise(
    generateLlmsFiles(app, '/out', {}, fs).pipe(Effect.provide(ContentDirReaderLive))
  )
  return { emitted, written, directories }
}

describe('generateLlmsFiles — locale scoping', () => {
  test('writes the root pair plus one pair per declared language code', async () => {
    const { emitted, directories } = await runBuild(BILINGUAL_APP)

    expect(emitted).toEqual([
      'llms.txt',
      'llms-full.txt',
      'en/llms.txt',
      'en/llms-full.txt',
      'fr/llms.txt',
      'fr/llms-full.txt',
    ])
    // The locale directories are created; the root pair needs no mkdir.
    expect(directories).toEqual(['/out/en', '/out/fr'])
  })

  test('the root full document carries the default language only', async () => {
    const { written } = await runBuild(BILINGUAL_APP)
    const root = written.get('/out/llms-full.txt') ?? ''

    expect(root).toContain('# Locale Overview EN')
    expect(root).not.toContain('# Aperçu Localisé FR')
  })

  test('each language file carries its own locale and excludes every other', async () => {
    const { written } = await runBuild(BILINGUAL_APP)
    const en = written.get('/out/en/llms-full.txt') ?? ''
    const fr = written.get('/out/fr/llms-full.txt') ?? ''

    expect(en).toContain('# Locale Overview EN')
    expect(en).not.toContain('# Aperçu Localisé FR')
    expect(fr).toContain('# Aperçu Localisé FR')
    expect(fr).not.toContain('# Locale Overview EN')
  })

  test('a shared-source collection contributes its body once per locale file', async () => {
    const { written } = await runBuild(BILINGUAL_APP)

    expect((written.get('/out/llms-full.txt') ?? '').split('SHARED-NOTE-BODY-MARKER')).toHaveLength(
      2
    )
    expect(
      (written.get('/out/fr/llms-full.txt') ?? '').split('SHARED-NOTE-BODY-MARKER')
    ).toHaveLength(2)
  })

  test('each language index lists only its own locale URLs', async () => {
    const { written } = await runBuild(BILINGUAL_APP)
    const en = written.get('/out/en/llms.txt') ?? ''
    const fr = written.get('/out/fr/llms.txt') ?? ''

    expect(en).toContain('](/en/docs/overview)')
    expect(en).not.toContain('](/fr/')
    expect(fr).toContain('](/fr/docs/overview)')
    expect(fr).not.toContain('](/en/')
  })

  test('an app declaring no languages writes the root pair alone, over every page', async () => {
    const { emitted, written, directories } = await runBuild(UNPREFIXED_APP)

    expect(emitted).toEqual(['llms.txt', 'llms-full.txt'])
    expect(directories).toEqual([])
    expect(written.get('/out/llms-full.txt') ?? '').toContain('# Locale Overview EN')
    expect(written.get('/out/llms.txt') ?? '').toContain('](/docs/overview)')
  })
})

/** The bilingual app opting in to config pages: pricing per language, a `:lang` page, a row page. */
const CONFIG_PAGES_APP = {
  ...BILINGUAL_APP,
  llms: { includeConfigPages: true },
  pages: [
    ...(BILINGUAL_APP.pages ?? []),
    {
      name: 'pricing-fr',
      path: '/fr/tarifs',
      meta: { title: 'Tarifs', description: 'Ce que coûte Acme.' },
      components: [],
    },
    {
      name: 'about',
      path: '/:lang/about',
      meta: { title: 'About', description: 'Who builds Acme.' },
      components: [],
    },
    {
      name: 'story',
      path: '/:lang/stories/:slug',
      meta: { title: 'Story', description: 'One customer story.' },
      components: [],
    },
  ],
} as unknown as App

describe('generateLlmsFiles — config pages', () => {
  test('each language index lists its own config pages in a last section', async () => {
    const { written } = await runBuild(CONFIG_PAGES_APP)
    const fr = written.get('/out/fr/llms.txt') ?? ''
    const root = written.get('/out/llms.txt') ?? ''

    expect(fr).toContain('## Pages\n\n- [Tarifs](/fr/tarifs): Ce que coûte Acme.')
    expect(fr).toContain('- [About](/fr/about): Who builds Acme.')
    expect(fr.trimEnd().endsWith('- [About](/fr/about): Who builds Acme.')).toBe(true)
    expect(root).toContain('- [About](/en/about): Who builds Acme.')
    expect(root).not.toContain('/fr/tarifs')
    expect(root).not.toContain('/stories/')
  })

  test('without the opt-in the index is unchanged', async () => {
    const { written } = await runBuild({ ...CONFIG_PAGES_APP, llms: undefined } as unknown as App)
    expect(written.get('/out/fr/llms.txt') ?? '').not.toContain('## Pages')
  })
})
