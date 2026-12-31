/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { NO_SERVER_PLACES, type ServerPlaces } from '@/domain/kernel/identity/left-out-path'
import { createBundle, type BundleRequest } from './bundle-programs'

const PROJECT = '/srv/atelier'
const SHARED = '/srv/brand'

const filesBelow = (files: readonly string[], directory: string): readonly string[] =>
  files
    .filter((file) => file.startsWith(`${directory}/`))
    .map((file) => file.slice(directory.length + 1))

/** A workspace whose disk is a table of files, each holding its own path; a `HEAD`, a ref. */
const workspaceOf = (files: readonly string[], links: Readonly<Record<string, string>> = {}) => {
  const read: string[] = []
  const service = {
    loadConfigGraph: () =>
      Effect.succeed({
        name: 'atelier',
        files: [`${PROJECT}/app.yaml`],
        sharedFolders: [{ label: 'brand', root: SHARED }],
      }),
    realPath: (path: string) =>
      Effect.succeed(
        links[path] ?? (files.some((file) => file.startsWith(path)) ? path : undefined)
      ),
    serverPlacesIn: (project: string, _paths: readonly string[], places: ServerPlaces) => {
      const inside = (named: readonly string[]): readonly string[] =>
        named
          .filter((place) => place === project || place.startsWith(`${project}/`))
          .map((place) => place.slice(project.length + 1))
      return Effect.succeed({
        dataFolders: inside(places.dataFolders),
        lockFolders: inside(places.lockFolders),
        databases: inside(places.databases),
        uploadsFolders: inside(places.uploadsFolders),
      })
    },
    listFiles: (directory: string) => Effect.succeed(filesBelow(files, directory)),
    listContentDirFiles: (directory: string) => Effect.succeed(filesBelow(files, directory)),
    isPageContent: () => Effect.succeed(true),
    readFileIfExists: (path: string) =>
      Effect.sync(() => {
        if (!files.includes(path)) return undefined
        read.push(path)
        return new TextEncoder().encode(path.endsWith('/HEAD') ? 'ref: refs/heads/main' : path)
      }),
    sha256: () => Effect.succeed('a'.repeat(64)),
    writeArchive: (_path: string, entries: ReadonlyMap<string, unknown>) =>
      Effect.succeed(entries.size),
  } as unknown as BackupWorkspace['Service']
  return { read, service }
}

const request = (document: Readonly<Record<string, unknown>> = {}): BundleRequest => ({
  configPath: `${PROJECT}/app.yaml`,
  document: { name: 'atelier', ...document },
  outputPath: '/tmp/atelier.tar.gz',
  workingDirectory: PROJECT,
  publicDirectory: `${PROJECT}/public`,
  engineVersion: '0.51.1',
  env: {},
  serverFiles: { ...NO_SERVER_PLACES, dataFolders: [`${PROJECT}/var/data`] },
  now: new Date('2026-12-24T09:00:00.000Z'),
})

const bundle = (
  files: readonly string[],
  document?: Readonly<Record<string, unknown>>,
  links?: Readonly<Record<string, string>>,
  serverFiles: Partial<ServerPlaces> = {}
) => {
  const { read, service } = workspaceOf([`${PROJECT}/app.yaml`, ...files], links)
  const asked = request(document)
  return Effect.runPromise(
    Effect.result(
      createBundle({ ...asked, serverFiles: { ...asked.serverFiles, ...serverFiles } })
    ).pipe(Effect.provideService(BackupWorkspace, service))
  ).then((outcome) => ({ outcome, read }))
}

describe('createBundle: what no bundle carries', () => {
  test('leaves out and names it under public/, seed/ and a shared public folder, without reading it', async () => {
    const { outcome, read } = await bundle([
      `${PROJECT}/public/robots.txt`,
      `${PROJECT}/public/.env`,
      `${PROJECT}/public/.env.example`,
      `${PROJECT}/public/.Sovrium/database.db`,
      `${PROJECT}/public/.Sovrium/lock`,
      `${PROJECT}/seed/clients.yaml`,
      `${PROJECT}/seed/.env.local`,
      `${PROJECT}/seed/import/people.jsonl`,
      `${SHARED}/public/logo.svg`,
      `${SHARED}/public/fonts/.env.production`,
    ])
    if (outcome._tag === 'Failure') throw outcome.failure
    const { manifest, leftOut } = outcome.success
    expect(manifest.entries.map(({ path }) => path)).toEqual([
      'project/app.json',
      'public/robots.txt',
      'public/.env.example',
      'public/logo.svg',
      'seed/clients.yaml',
    ])
    expect(leftOut).toEqual([
      { kind: 'environment-file', path: 'public/.env' },
      { kind: 'data-directory', path: 'public/.Sovrium' },
      { kind: 'environment-file', path: 'public/fonts/.env.production' },
      { kind: 'environment-file', path: 'seed/.env.local' },
    ])
    expect(read.filter((path) => /\.env(?!\.example)|sovrium/i.test(path))).toEqual([])
  })

  test('leaves out version control folders, and the HEAD of a repository under another name', async () => {
    const { outcome, read } = await bundle([
      `${PROJECT}/public/.git/config`,
      `${PROJECT}/public/docs/.GIT`,
      `${PROJECT}/public/.gitignore`,
      `${PROJECT}/public/copy/HEAD`,
      `${PROJECT}/public/copy/config`,
      `${PROJECT}/seed/.hg/hgrc`,
      `${SHARED}/public/fonts/.git/config`,
      `${SHARED}/public/store/HEAD`,
    ])
    if (outcome._tag === 'Failure') throw outcome.failure
    expect(outcome.success.manifest.entries.map(({ path }) => path)).toEqual([
      'project/app.json',
      'public/.gitignore',
      'public/copy/config',
    ])
    expect(outcome.success.leftOut).toEqual([
      { kind: 'version-control', path: 'public/.git' },
      { kind: 'version-control', path: 'public/docs/.GIT' },
      { kind: 'version-control', path: 'public/copy/HEAD' },
      { kind: 'version-control', path: 'public/fonts/.git' },
      { kind: 'version-control', path: 'public/store/HEAD' },
      { kind: 'version-control', path: 'seed/.hg' },
    ])
    expect(read.filter((path) => /\.(?:git|hg)\//i.test(path))).toEqual([])
  })

  test('leaves out all a server keeps where its settings put it, and carries what is beside', async () => {
    const { outcome, read } = await bundle(
      [
        `${PROJECT}/public/data/database.db-wal`,
        `${PROJECT}/public/data/history/0001.json`,
        `${PROJECT}/public/data/storage/2026/contract.pdf`,
        `${PROJECT}/public/data/output.css`,
        `${PROJECT}/public/data/opening-hours.json`,
        `${PROJECT}/public/uploads/contract.pdf`,
        `${PROJECT}/public/pictures/front.svg`,
        `${PROJECT}/seed/desk.db`,
        `${PROJECT}/seed/clients.yaml`,
        `${SHARED}/public/run/lock`,
        `${SHARED}/public/logo.svg`,
      ],
      undefined,
      undefined,
      {
        dataFolders: [`${PROJECT}/public/data`],
        uploadsFolders: [`${PROJECT}/public/uploads`, PROJECT],
        databases: [`${PROJECT}/seed/desk.db`],
        lockFolders: [`${SHARED}/public/run`],
      }
    )
    if (outcome._tag === 'Failure') throw outcome.failure
    const { manifest, leftOut } = outcome.success
    expect(manifest.entries.map(({ path }) => path)).toEqual([
      'project/app.json',
      'public/data/opening-hours.json',
      'public/pictures/front.svg',
      'public/logo.svg',
      'seed/clients.yaml',
    ])
    expect(leftOut).toEqual(
      [
        'public/data/database.db-wal',
        'public/data/history',
        'public/data/storage',
        'public/data/output.css',
        'public/uploads',
        'public/run/lock',
        'seed/desk.db',
      ].map((path) => ({ kind: 'data-directory' as const, path }))
    )
    expect(read.filter((path) => /uploads|storage|history|desk\.db/.test(path))).toEqual([])
  })

  test('refuses when the uploads go to a folder whose files it carries', async () => {
    for (const folder of [`${PROJECT}/public`, `${PROJECT}/seed`, `${SHARED}/public`]) {
      const { outcome } = await bundle([`${SHARED}/public/logo.svg`], undefined, undefined, {
        uploadsFolders: [folder],
      })
      if (outcome._tag === 'Success') throw new Error('the bundle was written')
      expect(outcome.failure).toMatchObject({
        reason: `STORAGE_LOCAL_DIRECTORY sends the uploads to ${folder}, whose files a bundle carries`,
        guidance:
          "Set STORAGE_LOCAL_DIRECTORY to a folder of its own, such as ./uploads, then run 'sovrium bundle' again.",
      })
    }
  })

  test('refuses a page that names a file a server keeps, or the folder it is in', async () => {
    const files = [`${PROJECT}/uploads/terms.md`]
    const pages = [
      { name: 'terms', markdown: { file: './uploads/terms.md' } },
      { name: 'terms', contentDir: { directory: 'uploads' } },
    ]
    for (const page of pages) {
      const document = { pages: [page] }
      const own = { uploadsFolders: [`${PROJECT}/uploads`] }
      const { outcome, read } = await bundle(files, document, undefined, own)
      if (outcome._tag === 'Success') throw new Error('the bundle was written')
      expect(outcome.failure).toMatchObject({
        reason:
          'The page "terms" reads "uploads/terms.md", which lies in "uploads", which holds one server\'s own data, so a bundle never carries it',
        guidance: expect.stringContaining('point the page at it'),
      })
      expect(read).not.toContain(`${PROJECT}/uploads/terms.md`)
      const elsewhere = await bundle(files, document)
      if (elsewhere.outcome._tag === 'Failure') throw elsewhere.outcome.failure
      expect(elsewhere.outcome.success.manifest.entries.map(({ path }) => path)).toContain(
        'project/uploads/terms.md'
      )
    }
  })

  test('leaves out and names what a server keeps below a folder of content', async () => {
    const { outcome } = await bundle(
      [`${PROJECT}/docs/intro.md`, `${PROJECT}/docs/uploads/letter.md`],
      { pages: [{ name: 'docs', contentDir: { directory: 'docs' } }] },
      undefined,
      { uploadsFolders: [`${PROJECT}/docs/uploads`] }
    )
    if (outcome._tag === 'Failure') throw outcome.failure
    expect(outcome.success.manifest.entries.map(({ path }) => path)).toEqual([
      'project/app.json',
      'project/docs/intro.md',
    ])
    expect(outcome.success.leftOut).toEqual([{ kind: 'data-directory', path: 'docs/uploads' }])
  })

  test('declares no demo data when a seed folder holds nothing it carries', async () => {
    const { outcome } = await bundle([`${PROJECT}/seed/.env`])
    if (outcome._tag === 'Failure') throw outcome.failure
    expect(outcome.success.manifest.containsDemoData).toBeUndefined()
  })

  test('two shared folders may each hold an environment file of one name', async () => {
    const { outcome } = await bundle([`${SHARED}/public/.env`, `${PROJECT}/public/.env`])
    if (outcome._tag === 'Failure') throw outcome.failure
    expect(outcome.success.leftOut).toEqual([
      { kind: 'environment-file', path: 'public/.env' },
      { kind: 'environment-file', path: 'public/.env' },
    ])
  })

  test.each(['config/.env.production', '.ENV'])(
    'refuses %s declared under assets, by name',
    async (path) => {
      const { outcome, read } = await bundle([`${PROJECT}/${path}`], { assets: [{ path }] })
      if (outcome._tag === 'Success') throw new Error('the bundle was written')
      expect(outcome.failure).toMatchObject({
        _tag: 'BundleRefusal',
        reason: expect.stringContaining(`"${path}" is an environment file`),
        guidance: expect.stringContaining('assets'),
      })
      expect(read).not.toContain(`${PROJECT}/${path}`)
    }
  )

  test('refuses an asset that lies in a data directory', async () => {
    const path = '.sovrium/storage/logo.svg'
    const { outcome } = await bundle([`${PROJECT}/${path}`], { assets: [{ path }] })
    if (outcome._tag === 'Success') throw new Error('the bundle was written')
    expect(outcome.failure).toMatchObject({ reason: expect.stringContaining('".sovrium"') })
  })

  test.each([
    ['.git/logo.svg', 'lies in ".git", which'],
    ['brand/.HG/logo.svg', 'lies in "brand/.HG", which'],
    ['mirror/HEAD', 'is a file'],
  ])('refuses the asset %s, which a version control tool would read', async (path, where) => {
    const { outcome } = await bundle([`${PROJECT}/${path}`], { assets: [{ path }] })
    if (outcome._tag === 'Success') throw new Error('the bundle was written')
    expect(outcome.failure).toMatchObject({
      _tag: 'BundleRefusal',
      reason: expect.stringContaining(`The asset "${path}" ${where} a version control tool`),
    })
  })

  test('refuses a file a server keeps in the folder its settings name, and carries the one beside it', async () => {
    const files = [`${PROJECT}/var/data/encryption-key`, `${PROJECT}/var/data/logo.svg`]
    const held = await bundle(files, { assets: [{ path: 'var/data/encryption-key' }] })
    if (held.outcome._tag === 'Success') throw new Error('the bundle was written')
    expect(held.outcome.failure).toMatchObject({
      reason:
        'The asset "var/data/encryption-key" holds one server\'s own data, so a bundle never carries it',
    })
    expect(held.read).not.toContain(`${PROJECT}/var/data/encryption-key`)
    const beside = await bundle(files, { assets: [{ path: 'var/data/logo.svg' }] })
    if (beside.outcome._tag === 'Failure') throw beside.outcome.failure
    expect(beside.outcome.success.manifest.entries.map(({ path }) => path)).toContain(
      'project/var/data/logo.svg'
    )
  })

  test.each([
    ['config/.env', 'is an environment file'],
    ['.sovrium/encryption-key', "holds one server's own data"],
    ['var/data/database.db', "holds one server's own data"],
    ['.git/config', 'is a file a version control tool'],
    ['mirror/HEAD', 'is a file a version control tool'],
  ])('refuses an asset that is a link to %s, by the path it is declared at', async (file, why) => {
    const { outcome } = await bundle(
      [`${PROJECT}/${file}`],
      { assets: [{ path: 'templates/hello.html' }] },
      { [`${PROJECT}/templates/hello.html`]: `${PROJECT}/${file}` }
    )
    if (outcome._tag === 'Success') throw new Error('the bundle was written')
    expect(outcome.failure).toMatchObject({ reason: expect.stringContaining(why) })
    expect(outcome.failure).toMatchObject({
      reason: expect.stringContaining('"templates/hello.html"'),
    })
  })

  test('carries a link to an ordinary file, at its own path and read from that file', async () => {
    const { outcome, read } = await bundle(
      [`${PROJECT}/emails/hello.html`],
      { assets: [{ path: 'templates/hello.html' }] },
      { [`${PROJECT}/templates/hello.html`]: `${PROJECT}/emails/hello.html` }
    )
    if (outcome._tag === 'Failure') throw outcome.failure
    expect(outcome.success.manifest.entries.map(({ path }) => path)).toContain(
      'project/templates/hello.html'
    )
    expect(read).toContain(`${PROJECT}/emails/hello.html`)
  })
})
