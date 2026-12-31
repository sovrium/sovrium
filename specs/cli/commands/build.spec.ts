/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AddressInfo } from 'node:net'

/**
 * E2E Tests for `sovrium build` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/build.md
 *
 * These tests cover the *invocation contract* of `sovrium build` — positional
 * arg parsing, --publicDir flag, env-var passthrough, error messages, exit
 * codes. Behavioral coverage of the actual build output (pages rendered, CSS
 * compiled) lives in specs/cli/building-static.spec.ts under
 * US-CLI-BUILDING-STATIC.
 */

const MINIMAL_YAML = `name: build-cmd-test
version: "1.0.0"
`

// TypeScript config fixture for CLI-COMMANDS-BUILD-007. It is written to a temp
// dir and dynamically imported by the `sovrium build` subprocess, so it is a
// standalone module with a default-exported app config object and no imports.
//
// A temp dir types fine: run `sovrium types` in it and `import type { AppConfig
// } from 'sovrium'` resolves with no package.json at all.
// CLI-PACKAGING-TYPES-004 covers that path; this fixture is import-free only
// because it is testing the build command's invocation contract, not config
// authoring.
const MINIMAL_TS = `export default {
  name: 'build-cmd-ts-test',
  version: '1.0.0',
}
`

/**
 * A company blog built as a static site: a home page plus one page per post.
 * `read` decides whether an anonymous visitor could open a post, which is what
 * decides whether the post belongs in the sitemap the build writes. These are
 * the same posts the live sitemap specs use (`specs/pages/sitemap/`), so the
 * two halves of the contract are read against the same data.
 */
const blogTable = (read: 'all' | 'authenticated') => ({
  id: 1,
  name: 'posts',
  permissions: { read },
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'slug', type: 'single-line-text' },
    { name: 'updated_at', type: 'updated-at' },
  ],
})

const homePage = {
  id: '1',
  name: 'home',
  path: '/',
  components: [{ type: 'text', element: 'h1', content: 'Acme blog' }],
}

const postPage = {
  id: '2',
  name: 'post',
  path: '/blog/:slug',
  collection: { table: 'posts', slugField: 'slug' },
  components: [{ type: 'text', element: 'h1', content: '$record.title' }],
}

const blogApp = (read: 'all' | 'authenticated') => ({
  name: 'acme-blog',
  ...(read === 'authenticated' ? { auth: { strategies: [{ type: 'emailAndPassword' }] } } : {}),
  tables: [blogTable(read)],
  pages: [homePage, postPage],
})

/**
 * The public blog with a newsletter sign-up on its home page. The plain blog is
 * text only, so its pages load no client runtime at all; the sign-up button's
 * `fetch` action is what makes the home page load `/assets/client.js` — a
 * loader that imports its feature chunks from `./client-chunks/` — so a build
 * of THIS blog has a client runtime whose imports can be checked.
 */
const blogWithNewsletterSignUp = () => ({
  ...blogApp('all'),
  tables: [
    blogTable('all'),
    {
      id: 2,
      name: 'subscribers',
      permissions: { read: 'authenticated', create: 'all' },
      fields: [{ name: 'email', type: 'email' }],
    },
  ],
  pages: [
    {
      ...homePage,
      components: [
        ...homePage.components,
        {
          type: 'button',
          content: 'Subscribe to the newsletter',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/subscribers/records',
            body: { email: 'reader@acme.example' },
          },
        },
      ],
    },
    postPage,
  ],
})

/**
 * The public blog beside a members-only newsletter archive: both are
 * collection pages, only the blog is readable by an anonymous visitor. The
 * blog is the positive control — it proves the build lists records at all —
 * so the archive's absence means something.
 */
const blogWithMembersArchive = () => ({
  name: 'acme-blog',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    blogTable('all'),
    {
      id: 2,
      name: 'issues',
      permissions: { read: 'authenticated' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    homePage,
    postPage,
    {
      id: '3',
      name: 'issue',
      path: '/newsletter/:slug',
      collection: { table: 'issues', slugField: 'slug' },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
})

/**
 * The public blog beside a public team directory whose `slug` field — the one
 * each member's address is built from — only admins may read. The table is
 * readable, the address is not, so listing it would publish what the API hides.
 */
const blogWithAdminOnlyTeamSlugs = () => ({
  name: 'acme-blog',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    blogTable('all'),
    {
      id: 2,
      name: 'team',
      permissions: { read: 'all', fields: [{ field: 'slug', read: ['admin'] }] },
      fields: [
        { name: 'full_name', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    homePage,
    postPage,
    {
      id: '3',
      name: 'member',
      path: '/team/:slug',
      collection: { table: 'team', slugField: 'slug' },
      components: [{ type: 'text', element: 'h1', content: '$record.full_name' }],
    },
  ],
})

const THREE_POSTS = `INSERT INTO "posts" (title, slug) VALUES
  ('What changes in our pricing on 1 June', 'pricing-change'),
  ('We are hiring in Lyon', 'hiring-in-lyon'),
  ('2025, the year in review', 'year-in-review')`

const BASE_URL = 'https://blog.acme.example'

/**
 * Run a `sovrium build` that boots its own empty data directory. A build with
 * no `SOVRIUM_DATA_DIR` migrates `./.sovrium/database.db` of the harness cwd,
 * which every other spec-driven run in the checkout shares: a table another
 * run left there populated makes the build refuse to drop it, and the step
 * fails for a reason that is not the build's.
 */
const buildWithPrivateData = async (args: readonly string[]) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-build-data-'))
  try {
    return await captureCliCommand('build', args, {
      env: { SOVRIUM_DATA_DIR: dataDir },
      timeout: 60_000,
    })
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
}

/**
 * A private SQLite database, data dir and output dir for one build, plus the
 * config it builds. The database is named explicitly through `DATABASE_URL`,
 * so the build reads the rows this spec wrote whatever lane the suite runs in.
 */
interface BuildWorkspace {
  readonly root: string
  readonly configPath: string
  readonly databaseFile: string
  readonly outDir: string
}

const createBuildWorkspace = async (app: object): Promise<BuildWorkspace> => {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-build-records-'))
  const configPath = join(root, 'app.json')
  await writeFile(configPath, JSON.stringify(app), 'utf-8')
  return { root, configPath, databaseFile: join(root, 'app.db'), outDir: join(root, 'dist') }
}

/** Run `sovrium build` against the workspace; `sitemap` turns the sitemap on. */
const runBuild = async (workspace: BuildWorkspace, sitemap: boolean) => {
  const result = await captureCliCommand('build', [workspace.configPath], {
    env: {
      DATABASE_URL: `file:${workspace.databaseFile}`,
      SOVRIUM_DATA_DIR: join(workspace.root, '.sovrium'),
      SOVRIUM_OUTPUT_DIR: workspace.outDir,
      SOVRIUM_GENERATE_SITEMAP: String(sitemap),
      SOVRIUM_BASE_URL: BASE_URL,
    },
    timeout: 120_000,
  })
  expect(result.exitCode, result.stderr).toBe(0)
}

/**
 * Write rows into the workspace database. The first build creates the tables
 * the config declares; the rows are then written straight into SQLite, as an
 * operator's running server would have written them, before the build under
 * test runs.
 */
const seedDatabase = async (workspace: BuildWorkspace, ...statements: readonly string[]) => {
  await runBuild(workspace, false)
  await rm(workspace.outDir, { recursive: true, force: true })
  const script = `const { Database } = require('bun:sqlite')
const db = new Database(${JSON.stringify(workspace.databaseFile)})
for (const statement of ${JSON.stringify(statements)}) db.run(statement)
db.close()`
  const seeded = spawnSync('bun', ['-e', script], { encoding: 'utf-8' })
  expect(seeded.status, seeded.stderr).toBe(0)
}

const readBuilt = (workspace: BuildWorkspace, file: string): Promise<string> =>
  readFile(join(workspace.outDir, file), 'utf-8')

const locsOf = (xml: string): readonly string[] =>
  [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1] ?? '')

/** The built blog sitemap lists the three posts at absolute addresses — the control most specs share. */
const expectPostsListed = (sitemap: string, slugs: readonly string[]) => {
  for (const slug of slugs) expect(sitemap).toContain(`<loc>${BASE_URL}/blog/${slug}</loc>`)
}

/**
 * Build the public blog the way an operator runs `sovrium build`: `NODE_ENV`
 * unset (empty here, which the engine reads the same way), the sitemap on and
 * the published posts in the database, so the output holds the home page and
 * one page per post. `app` is the plain blog unless a spec needs more on it.
 */
const buildBlogAsAnOperatorWould = async (
  app: object = blogApp('all')
): Promise<BuildWorkspace> => {
  const workspace = await createBuildWorkspace(app)
  await seedDatabase(workspace, THREE_POSTS)
  const result = await captureCliCommand('build', [workspace.configPath], {
    env: {
      NODE_ENV: '',
      DATABASE_URL: `file:${workspace.databaseFile}`,
      SOVRIUM_DATA_DIR: join(workspace.root, '.sovrium'),
      SOVRIUM_OUTPUT_DIR: workspace.outDir,
      SOVRIUM_GENERATE_SITEMAP: 'true',
      SOVRIUM_BASE_URL: BASE_URL,
    },
    timeout: 120_000,
  })
  expect(result.exitCode, result.stderr).toBe(0)
  return workspace
}

/** Every file the build wrote, relative to its output directory. */
const builtFiles = async (workspace: BuildWorkspace): Promise<readonly string[]> =>
  (await readdir(workspace.outDir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(workspace.outDir.length + 1))

/** The `src` of every `<script src>` in every page the build wrote, with the page that names it. */
const builtScriptSources = async (
  workspace: BuildWorkspace
): Promise<readonly { readonly page: string; readonly src: string }[]> => {
  const pages = (await builtFiles(workspace)).filter(
    (file) => file.endsWith('.html') && !file.startsWith('assets/')
  )
  const found = await Promise.all(
    pages.map(async (page) =>
      [...(await readBuilt(workspace, page)).matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map(
        (match) => ({ page, src: match[1] ?? '' })
      )
    )
  )
  return found.flat()
}

/** The `href` of every `<link rel="modulepreload">` in every page the build wrote. */
const builtModulePreloads = async (
  workspace: BuildWorkspace
): Promise<readonly { readonly page: string; readonly href: string }[]> => {
  const pages = (await builtFiles(workspace)).filter(
    (file) => file.endsWith('.html') && !file.startsWith('assets/')
  )
  const found = await Promise.all(
    pages.map(async (page) =>
      [...(await readBuilt(workspace, page)).matchAll(/<link\b[^>]*>/g)]
        .map((match) => match[0])
        .filter((tag) => /\brel="modulepreload"/.test(tag))
        .map((tag) => ({ page, href: /\bhref="([^"]+)"/.exec(tag)?.[1] ?? '' }))
    )
  )
  return found.flat()
}

/** A page's client runtime entry: `/assets/client.js`, or its content-hashed name. */
const CLIENT_RUNTIME_ENTRY = /^\/assets\/client(-[a-z0-9]+)?\.js$/

/**
 * A relative module specifier in built JavaScript, and nothing else: the
 * argument of a dynamic `import("./x.js")` (group 2), or the specifier of a
 * static `import … from "./x.js"`, `export … from "./x.js"` or bare
 * `import "./x.js"` (group 4). A quoted `./…js` string that is merely DATA is
 * not matched — Bun's split-build preload helper opens the entry with a map
 * holding the entry's own build-time name (`["./client-bundle.js"]`), which it
 * never fetches, so treating every such string as an import reports a chunk
 * that no browser ever asks for.
 */
const MODULE_SPECIFIER =
  /\bimport\s*\(\s*(["'`])(\.\.?\/[^"'`\s]+\.js)\1\s*\)|\b(?:import|from)\s*(["'])(\.\.?\/[^"'\s]+\.js)\3/g

/**
 * Every module the built client runtime imports, followed from its entry. The
 * entry is a loader that `import()`s its feature chunks by relative specifier
 * (`./client-chunks/<name>-<hash>.js`), and a chunk may import a sibling the
 * same way, so each specifier is resolved against the file that names it — the
 * way a browser resolves it against the URL it fetched that file from. A file
 * that is not on disk is reported, not read; its own imports are unknowable.
 */
const builtClientRuntimeImports = async (
  workspace: BuildWorkspace,
  entry: string
): Promise<readonly { readonly from: string; readonly file: string }[]> => {
  const visit = async (
    file: string,
    seen: ReadonlySet<string>
  ): Promise<readonly { readonly from: string; readonly file: string }[]> => {
    if (!existsSync(join(workspace.outDir, file))) return []
    const source = await readBuilt(workspace, file)
    const targets = [...source.matchAll(MODULE_SPECIFIER)]
      .map((match) => match[2] ?? match[4] ?? '')
      .map((specifier) => posix.normalize(posix.join(posix.dirname(file), specifier)))
      .filter((target, index, all) => !seen.has(target) && all.indexOf(target) === index)
    const reached = new Set([...seen, ...targets])
    const nested = await Promise.all(targets.map((target) => visit(target, reached)))
    return [...targets.map((target) => ({ from: file, file: target })), ...nested.flat()]
  }
  const root = entry.slice(1)
  return visit(root, new Set([root]))
}

/**
 * A handbook built as a static site (CLI-COMMANDS-BUILD-019, -020). Its home,
 * guide and archive pages hold the handbook's sidebar, and its contact page has
 * none. The home page also links to the company intranet, a page that is not
 * part of the build.
 */
const handbookSidebar = () => ({
  type: 'sidebar',
  props: { id: 'handbook-sidebar' },
  groups: [
    {
      label: 'Handbook',
      items: [
        { label: 'Welcome', href: '/' },
        { label: 'Onboarding guide', href: '/guide' },
        { label: 'Contact', href: '/contact' },
        { label: 'Archive', href: '/archive' },
      ],
    },
  ],
})

const handbookApp = () => ({
  name: 'acme-handbook',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        handbookSidebar(),
        { type: 'text', element: 'h1', content: 'Welcome to Acme' },
        { type: 'link', content: 'Company intranet', props: { href: '/outside' } },
      ],
    },
    {
      id: '2',
      name: 'guide',
      path: '/guide',
      components: [handbookSidebar(), { type: 'text', element: 'h1', content: 'Your first week' }],
    },
    {
      id: '3',
      name: 'contact',
      path: '/contact',
      components: [
        { type: 'text', element: 'h1', content: 'Contact the people team' },
        { type: 'link', content: 'Back to the handbook', props: { href: '/' } },
      ],
    },
    {
      id: '4',
      name: 'archive',
      path: '/archive',
      components: [handbookSidebar(), { type: 'text', element: 'h1', content: 'Past handbooks' }],
    },
  ],
})

/** Whether a built page takes part in in-page navigation (its root element says so). */
const takesPartInNavigation = (html: string): boolean =>
  /<html\b[^>]*\bdata-sovrium-navigation\b/.test(html)

/**
 * Serve a built site the way a plain static host does: `/guide` answers
 * `guide.html`, `/` answers `index.html`, a file answers itself, anything
 * else 404. No partial request is ever answered as one.
 */
const serveStatically = async (
  outDir: string
): Promise<{ readonly url: string; readonly close: () => Promise<void> }> => {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://static.invalid').pathname
    const candidates = path === '/' ? ['index.html'] : [path.slice(1), `${path.slice(1)}.html`]
    const file = candidates
      .map((name) => join(outDir, name))
      .find((name) => existsSync(name) && statSync(name).isFile())
    if (file === undefined) {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('Not found')
      return
    }
    const type = file.endsWith('.html')
      ? 'text/html; charset=utf-8'
      : file.endsWith('.js')
        ? 'text/javascript'
        : file.endsWith('.css')
          ? 'text/css'
          : 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type })
    res.end(readFileSync(file))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/**
 * A monorepo `atelier-suite/` whose `apps/crm` app lists `folders` under
 * `sharedFolders` and draws one page; `files` (path from the monorepo root to
 * text) is written on top. Under a fresh temp folder resolved to its real path.
 */
interface SharedBuildMonorepo {
  readonly scratch: string
  readonly root: string
  readonly configPath: string
}

const sharedBuildConfig = (folders: readonly string[]): string =>
  [
    'name: crm',
    'sharedFolders:',
    ...folders.map((folder) => `  - ${folder}`),
    'pages:',
    '  - name: home',
    '    path: /',
    '    components:',
    "      - { type: text, props: { level: h1 }, content: 'Customer accounts' }",
    '',
  ].join('\n')

const writeSharedBuildMonorepo = async (
  files: Readonly<Record<string, string>>
): Promise<SharedBuildMonorepo> => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-build-shared-')))
  const root = join(scratch, 'atelier-suite')
  const configPath = join(root, 'apps', 'crm', 'app.yaml')
  const all: Readonly<Record<string, string>> = {
    'apps/crm/app.yaml': sharedBuildConfig(['../../brand-kit']),
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return { scratch, root, configPath }
}

test.describe('US-CLI-COMMANDS-BUILD: `sovrium build` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-BUILD-001: `sovrium build <valid-config>` exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid minimal YAML config
      const configPath = await createTempConfigFile(MINIMAL_YAML, 'yaml')
      const outDir = await mkdtemp(join(tmpdir(), 'sovrium-build-out-'))
      try {
        // WHEN: `sovrium build` is invoked against it
        const { exitCode } = await buildWithPrivateData([configPath, '--publicDir', outDir])

        // THEN: Exits 0 and the output directory contains generated artifacts
        expect(exitCode).toBe(0)
        expect(existsSync(outDir)).toBe(true)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(outDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-002: `sovrium build` with no config and no APP_SCHEMA exits non-zero',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An EMPTY working directory, no config argument, no APP_SCHEMA.
      //
      // The empty directory is load-bearing, not decoration. `build` shares the
      // `parseAppSchema` seam with `start`, which auto-discovers `app.yaml` /
      // `app.yml` / `app.ts` in the process cwd — so "no config" is
      // only a complete precondition once the cwd is known to hold none of them.
      // Run from the inherited harness cwd this assertion would pass merely
      // because the repo root happens to contain no `app.yaml` today.
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-build-nocfg-'))
      try {
        // WHEN: `sovrium build` is invoked from it
        const { stderr, exitCode } = await captureCliCommand('build', [], {
          cwd: dir,
          env: { APP_SCHEMA: '', APP_SCHEMA_FILE: '' },
        })

        // THEN: Exits non-zero and stderr explains the missing input
        expect(exitCode).not.toBe(0)
        expect(stderr.length).toBeGreaterThan(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-003: `sovrium build does-not-exist.yaml` exits non-zero with file-not-found error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A path to a non-existent config file
      const missingPath = join(tmpdir(), `sovrium-missing-${Date.now()}.yaml`)

      // WHEN: `sovrium build` is invoked against it
      const { stderr, exitCode } = await captureCliCommand('build', [missingPath])

      // THEN: Exits non-zero and stderr references the missing file
      expect(exitCode).not.toBe(0)
      expect(stderr.toLowerCase()).toMatch(/not found|enoent|no such file|cannot|missing/)
    }
  )

  test(
    'CLI-COMMANDS-BUILD-004: `sovrium build <invalid-config>` exits non-zero with formatted ParseError',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An invalid YAML config (missing required `name` field)
      const invalidYaml = `version: "1.0.0"\n# missing required name field\n`
      const configPath = await createTempConfigFile(invalidYaml, 'yaml')
      try {
        // WHEN: `sovrium build` is invoked against it
        const { stderr, exitCode } = await captureCliCommand('build', [configPath])

        // THEN: Exits non-zero with a real diagnostic (not "An error has occurred")
        expect(exitCode).not.toBe(0)
        expect(stderr.length).toBeGreaterThan(0)
        expect(stderr).not.toMatch(/^An error has occurred\.?\s*$/m)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-005: `--publicDir <path>` overrides the default ./dist output directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid config and a custom output directory
      const configPath = await createTempConfigFile(MINIMAL_YAML, 'yaml')
      const customOut = await mkdtemp(join(tmpdir(), 'sovrium-publicdir-'))
      try {
        // WHEN: `sovrium build` is invoked with `--publicDir <customOut>`
        const { exitCode } = await buildWithPrivateData([configPath, '--publicDir', customOut])

        // THEN: Exits 0 and the custom directory exists with build artifacts
        expect(exitCode).toBe(0)
        expect(existsSync(customOut)).toBe(true)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(customOut, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-006: `SOVRIUM_OUTPUT_DIR` env var overrides the default output dir',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid config and `SOVRIUM_OUTPUT_DIR` pointed at a temp dir
      const configPath = await createTempConfigFile(MINIMAL_YAML, 'yaml')
      const envOut = await mkdtemp(join(tmpdir(), 'sovrium-envdir-'))
      // A data dir of its own, and deliberately NOT nested under `envOut`: the
      // build still boots, and without one it migrates the repository-root
      // `.sovrium/database.db` that every other spec-driven build shares.
      // Nesting it inside `envOut` would also let the assertion below pass on a
      // build that wrote no output there at all.
      const envData = await mkdtemp(join(tmpdir(), 'sovrium-envdata-'))
      try {
        // WHEN: `sovrium build` is invoked without `--publicDir`
        const { exitCode } = await captureCliCommand('build', [configPath], {
          env: { SOVRIUM_OUTPUT_DIR: envOut, SOVRIUM_DATA_DIR: envData },
          timeout: 60_000,
        })

        // THEN: Exits 0 and the env-var-specified directory was used
        expect(exitCode).toBe(0)
        expect(existsSync(envOut)).toBe(true)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(envOut, { recursive: true, force: true })
        await rm(envData, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-007: `sovrium build <config.ts>` exits 0 (parity with .json/.yaml)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid minimal TypeScript config (default-exported app object)
      const configPath = await createTempConfigFile(MINIMAL_TS, 'ts')
      const outDir = await mkdtemp(join(tmpdir(), 'sovrium-build-ts-'))
      try {
        // WHEN: `sovrium build` is invoked against the .ts config
        const { exitCode } = await buildWithPrivateData([configPath, '--publicDir', outDir])

        // THEN: Exits 0 and the output directory contains generated artifacts,
        // exactly as the .yaml path does (CLI-COMMANDS-BUILD-001).
        expect(exitCode).toBe(0)
        expect(existsSync(outDir)).toBe(true)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(outDir, { recursive: true, force: true })
      }
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-BUILD-REGRESSION: full `sovrium build` invocation-contract workflow',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // CI-load headroom: the real `sovrium build` (CSS compile + static gen)
      // can exceed 120s under contention on the shared runner.

      const configPath = await createTempConfigFile(MINIMAL_YAML, 'yaml')
      const outDir = await mkdtemp(join(tmpdir(), 'sovrium-build-regression-'))

      try {
        await test.step('CLI-COMMANDS-BUILD-001: valid config exits 0', async () => {
          const { exitCode, stderr } = await buildWithPrivateData([
            configPath,
            '--publicDir',
            outDir,
          ])
          // Carry stderr into the assertion: a bare `expected 0, received null`
          // says nothing about WHY, and `null` is exactly the ambiguous case
          // (our timeout vs an external kill) that needs the harness note.
          expect(exitCode, `build failed. stderr:\n${stderr}`).toBe(0)
          expect(existsSync(outDir)).toBe(true)
        })

        await test.step('CLI-COMMANDS-BUILD-002: missing input exits non-zero', async () => {
          // Empty cwd: `build` shares the auto-discovering `parseAppSchema` seam
          // with `start`, so "no config" only holds when the cwd holds none.
          const noConfigDir = await mkdtemp(join(tmpdir(), 'sovrium-build-nocfg-reg-'))
          try {
            const { stderr, exitCode } = await captureCliCommand('build', [], {
              cwd: noConfigDir,
              env: { APP_SCHEMA: '', APP_SCHEMA_FILE: '' },
            })
            expect(exitCode).not.toBe(0)
            expect(stderr.length).toBeGreaterThan(0)
          } finally {
            await rm(noConfigDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-BUILD-003: missing file exits non-zero', async () => {
          const missingPath = join(tmpdir(), `sovrium-missing-${Date.now()}.yaml`)
          const { stderr, exitCode } = await captureCliCommand('build', [missingPath])
          expect(exitCode).not.toBe(0)
          expect(stderr.toLowerCase()).toMatch(/not found|enoent|no such file|cannot|missing/)
        })

        await test.step('CLI-COMMANDS-BUILD-004: invalid config produces real ParseError', async () => {
          const invalidPath = await createTempConfigFile('version: "1.0.0"\n', 'yaml')
          try {
            const { stderr, exitCode } = await captureCliCommand('build', [invalidPath])
            expect(exitCode).not.toBe(0)
            expect(stderr).not.toMatch(/^An error has occurred\.?\s*$/m)
          } finally {
            await cleanupTempConfigFile(invalidPath)
          }
        })

        await test.step('CLI-COMMANDS-BUILD-005: --publicDir overrides default', async () => {
          const customOut = await mkdtemp(join(tmpdir(), 'sovrium-pubdir-reg-'))
          try {
            const { exitCode, stderr } = await buildWithPrivateData([
              configPath,
              '--publicDir',
              customOut,
            ])
            expect(exitCode, `build failed. stderr:\n${stderr}`).toBe(0)
            expect(existsSync(customOut)).toBe(true)
          } finally {
            await rm(customOut, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-BUILD-006: SOVRIUM_OUTPUT_DIR overrides default', async () => {
          const envOut = await mkdtemp(join(tmpdir(), 'sovrium-envdir-reg-'))
          // Separate from `envOut`, for the two reasons the @spec above states.
          const envData = await mkdtemp(join(tmpdir(), 'sovrium-envdata-reg-'))
          try {
            const { exitCode } = await captureCliCommand('build', [configPath], {
              env: { SOVRIUM_OUTPUT_DIR: envOut, SOVRIUM_DATA_DIR: envData },
              timeout: 60_000,
            })
            expect(exitCode).toBe(0)
            expect(existsSync(envOut)).toBe(true)
          } finally {
            await rm(envOut, { recursive: true, force: true })
            await rm(envData, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-BUILD-007: builds from a .ts config (parity)', async () => {
          const tsConfigPath = await createTempConfigFile(MINIMAL_TS, 'ts')
          const tsOut = await mkdtemp(join(tmpdir(), 'sovrium-ts-reg-'))
          try {
            const { exitCode } = await buildWithPrivateData([tsConfigPath, '--publicDir', tsOut])
            expect(exitCode).toBe(0)
            expect(existsSync(tsOut)).toBe(true)
          } finally {
            await cleanupTempConfigFile(tsConfigPath)
            await rm(tsOut, { recursive: true, force: true })
          }
        })
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(outDir, { recursive: true, force: true })
      }

      {
        await test.step('CLI-COMMANDS-BUILD-REGRESSION-2: the build documents only the variables it reads — CLI-COMMANDS-BUILD-008: the manual does not list SOVRIUM_GENERATE_MANIFEST', async () => {
          const manual = await captureCliCommand('docs', ['configuration/env-vars-static-build'])
          expect(manual.stdout).toContain('SOVRIUM_GENERATE_SITEMAP')
          expect(manual.stdout).not.toContain('SOVRIUM_GENERATE_MANIFEST')
        })
      }

      {
        const { workspace } =
          await test.step('CLI-COMMANDS-BUILD-REGRESSION-3: the built sitemap lists every public record, and only those', async () => {
            const workspace = await createBuildWorkspace(blogWithMembersArchive())
            return { workspace }
          })

        try {
          await seedDatabase(
            workspace,
            THREE_POSTS,
            `INSERT INTO "issues" (title, slug) VALUES ('Issue 12: our first year', 'issue-12')`,
            `UPDATE "posts" SET deleted_at = CURRENT_TIMESTAMP WHERE slug = 'year-in-review'`
          )
          await runBuild(workspace, true)
          const sitemap = await readBuilt(workspace, 'sitemap.xml')

          await test.step('CLI-COMMANDS-BUILD-009: every public post is listed at an absolute address', async () => {
            expectPostsListed(sitemap, ['pricing-change', 'hiring-in-lyon'])
          })

          await test.step('CLI-COMMANDS-BUILD-010: every listed post is a page of the build', async () => {
            expect(existsSync(join(workspace.outDir, 'blog', 'pricing-change.html'))).toBe(true)
            expect(existsSync(join(workspace.outDir, 'blog', 'hiring-in-lyon.html'))).toBe(true)
          })

          await test.step('CLI-COMMANDS-BUILD-011: the members-only archive is not listed', async () => {
            expect(sitemap).not.toContain('/newsletter/')
          })

          await test.step('CLI-COMMANDS-BUILD-013: the deleted post is not listed', async () => {
            expect(sitemap).not.toContain('/blog/year-in-review')
          })
        } finally {
          await rm(workspace.root, { recursive: true, force: true })
        }

        await test.step('CLI-COMMANDS-BUILD-012: an admin-only address field keeps its records out', async () => {
          const team = await createBuildWorkspace(blogWithAdminOnlyTeamSlugs())
          try {
            await seedDatabase(
              team,
              THREE_POSTS,
              `INSERT INTO "team" (full_name, slug) VALUES ('Camille Durand', 'camille-durand')`
            )
            await runBuild(team, true)
            const sitemap = await readBuilt(team, 'sitemap.xml')
            expectPostsListed(sitemap, ['pricing-change'])
            expect(sitemap).not.toContain('/team/')
          } finally {
            await rm(team.root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-BUILD-014: past 5 000 addresses the build writes an index and its children', async () => {
          const catalogue = await createBuildWorkspace(blogApp('all'))
          try {
            await seedDatabase(
              catalogue,
              `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001)
               INSERT INTO "posts" (title, slug) SELECT 'Post ' || i, 'post-' || i FROM n`
            )
            await runBuild(catalogue, true)
            const index = await readBuilt(catalogue, 'sitemap.xml')
            expect(locsOf(index)).toEqual([
              `${BASE_URL}/sitemap-1.xml`,
              `${BASE_URL}/sitemap-2.xml`,
            ])
            expect(existsSync(join(catalogue.outDir, 'sitemap-2.xml'))).toBe(true)
          } finally {
            await rm(catalogue.root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-BUILD-015: no readable collection leaves the sitemap unchanged', async () => {
          const gated = await createBuildWorkspace(blogApp('authenticated'))
          try {
            await seedDatabase(gated, THREE_POSTS)
            await runBuild(gated, true)
            const sitemap = await readBuilt(gated, 'sitemap.xml')
            expect(locsOf(sitemap)).toEqual([`${BASE_URL}/`])
            expect(existsSync(join(gated.outDir, 'sitemap-1.xml'))).toBe(false)
          } finally {
            await rm(gated.root, { recursive: true, force: true })
          }
        })
      }

      {
        const { workspace } =
          await test.step('CLI-COMMANDS-BUILD-REGRESSION-4: a built site loads only scripts it ships', async () => {
            const workspace = await buildBlogAsAnOperatorWould(blogWithNewsletterSignUp())
            return { workspace }
          })

        try {
          const sources = await builtScriptSources(workspace)
          const files = await builtFiles(workspace)

          await test.step('CLI-COMMANDS-BUILD-016: each script is written as assets/<name>.js', async () => {
            expect(files).toContain(join('assets', 'scroll-animation.js'))
            expect(files.filter((file) => file.endsWith('.js.html'))).toEqual([])
          })

          await test.step('CLI-COMMANDS-BUILD-017: every script tag names a written file', async () => {
            const missing = sources
              .filter(({ src }) => src.startsWith('/'))
              .filter(({ src }) => !existsSync(join(workspace.outDir, src.slice(1))))
            expect(missing).toEqual([])
            const entries = [
              ...new Set(
                sources.map(({ src }) => src).filter((src) => CLIENT_RUNTIME_ENTRY.test(src))
              ),
            ]
            const imports = (
              await Promise.all(entries.map((entry) => builtClientRuntimeImports(workspace, entry)))
            ).flat()
            expect(
              sources.filter(({ src }) => CLIENT_RUNTIME_ENTRY.test(src)).map(({ page }) => page)
            ).toContain('index.html')
            expect(
              imports
                .map(({ file }) => file)
                .some((file) => file.startsWith('assets/client-chunks/'))
            ).toBe(true)
            expect(imports.filter(({ file }) => !existsSync(join(workspace.outDir, file)))).toEqual(
              []
            )
            expect(
              (await builtModulePreloads(workspace))
                .filter(({ href }) => href.startsWith('/'))
                .filter(({ href }) => !existsSync(join(workspace.outDir, href.slice(1))))
            ).toEqual([])
          })

          await test.step('CLI-COMMANDS-BUILD-018: the live-reload script is neither loaded nor written', async () => {
            expect(sources.filter(({ src }) => src.includes('dev-reload'))).toEqual([])
            expect(files.filter((file) => file.includes('dev-reload'))).toEqual([])
          })
        } finally {
          await rm(workspace.root, { recursive: true, force: true })
        }
      }

      const handbook = await createBuildWorkspace(handbookApp())
      try {
        await test.step('CLI-COMMANDS-BUILD-019: every built page takes part in in-page navigation, sidebar or not', async () => {
          await runBuild(handbook, false)
          expect(takesPartInNavigation(await readBuilt(handbook, 'index.html'))).toBe(true)
          expect(takesPartInNavigation(await readBuilt(handbook, 'guide.html'))).toBe(true)
          expect(takesPartInNavigation(await readBuilt(handbook, 'contact.html'))).toBe(true)
          expect(takesPartInNavigation(await readBuilt(handbook, 'archive.html'))).toBe(true)
        })

        await test.step('CLI-COMMANDS-BUILD-020: on a plain file server a built page swaps to another page of the build, and loads a page outside it in full', async () => {
          await writeFile(
            join(handbook.outDir, 'outside.html'),
            '<!doctype html><html><head><title>Intranet</title></head><body><main id="main-content"><h1>Acme intranet</h1></main></body></html>',
            'utf-8'
          )
          const site = await serveStatically(handbook.outDir)
          try {
            await page.goto(`${site.url}/`)
            await expect(page.getByRole('heading', { name: 'Welcome to Acme' })).toBeVisible()
            await page.evaluate(() => {
              ;(window as unknown as { __staticMarker?: number }).__staticMarker = 1
            })
            const marker = () =>
              page.evaluate(
                () => (window as unknown as { __staticMarker?: number }).__staticMarker ?? null
              )
            await page
              .locator('#handbook-sidebar')
              .getByRole('link', { name: 'Onboarding guide' })
              .click()
            await expect(page.getByRole('heading', { name: 'Your first week' })).toBeVisible()
            expect(await marker()).toBe(1)
            await page.locator('#handbook-sidebar').getByRole('link', { name: 'Welcome' }).click()
            await expect(page.getByRole('heading', { name: 'Welcome to Acme' })).toBeVisible()
            await page.getByRole('link', { name: 'Company intranet' }).click()
            await expect(page.getByRole('heading', { name: 'Acme intranet' })).toBeVisible()
            expect(await marker()).toBeNull()
          } finally {
            await site.close()
          }
        })
      } finally {
        await rm(handbook.root, { recursive: true, force: true })
      }

      const repo = await writeSharedBuildMonorepo({
        'brand-kit/public/brand/fonts/inter.woff2': 'brand-kit font',
        'brand-kit/public/favicon.ico': 'brand-kit favicon',
        'apps/crm/public/favicon.ico': 'crm favicon',
      })
      try {
        await test.step("CLI-COMMANDS-BUILD-021: a static build copies a listed shared folder's public files, the app's own file winning", async () => {
          const outDir = join(repo.scratch, 'dist')
          const built = await buildWithPrivateData([repo.configPath, '--publicDir', outDir])
          expect(built.exitCode, `build failed. stderr:\n${built.stderr}`).toBe(0)
          expect(await readFile(join(outDir, 'brand/fonts/inter.woff2'), 'utf-8')).toBe(
            'brand-kit font'
          )
          expect(await readFile(join(outDir, 'favicon.ico'), 'utf-8')).toBe('crm favicon')
        })
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  // ── The build documents only the variables it reads ─────────

  test(
    'CLI-COMMANDS-BUILD-008: SOVRIUM_GENERATE_MANIFEST is no longer part of the build contract',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an operator reading the manual's page on static builds, which lists the build variables
      // WHEN: the manual article is printed from the binary
      const manual = await captureCliCommand('docs', ['configuration/env-vars-static-build'])

      // THEN: the page lists the build variables (the positive control) and promises no manifest
      expect(manual.exitCode).toBe(0)
      expect(manual.stdout).toContain('SOVRIUM_GENERATE_SITEMAP')
      expect(manual.stdout).not.toContain('SOVRIUM_GENERATE_MANIFEST')

      // AND: a build run with the variable set anyway writes no manifest
      const configPath = await createTempConfigFile(MINIMAL_YAML, 'yaml')
      const outDir = await mkdtemp(join(tmpdir(), 'sovrium-build-manifest-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-build-manifest-data-'))
      try {
        const { exitCode } = await captureCliCommand('build', [configPath], {
          env: {
            SOVRIUM_OUTPUT_DIR: outDir,
            SOVRIUM_DATA_DIR: dataDir,
            SOVRIUM_GENERATE_MANIFEST: 'true',
          },
          timeout: 60_000,
        })
        expect(exitCode).toBe(0)
        expect(existsSync(join(outDir, 'index.html'))).toBe(true)
        expect(existsSync(join(outDir, 'manifest.json'))).toBe(false)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(outDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  // ── Collection records in the static sitemap ─────────────────────────────

  test(
    'CLI-COMMANDS-BUILD-009: the built sitemap.xml lists one absolute <url> per public record',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a blog whose posts everyone may read, with three posts in its database
      const workspace = await createBuildWorkspace(blogApp('all'))
      try {
        await seedDatabase(workspace, THREE_POSTS)

        // WHEN: the site is built with the sitemap on and a canonical base URL
        await runBuild(workspace, true)
        const sitemap = await readBuilt(workspace, 'sitemap.xml')

        // THEN: the home page is listed (the control), and so is every post, at
        //       its resolved address, prefixed with SOVRIUM_BASE_URL
        expect(sitemap).toContain(`<loc>${BASE_URL}/</loc>`)
        expectPostsListed(sitemap, ['pricing-change', 'hiring-in-lyon', 'year-in-review'])
        // AND: the route template itself never reaches a <loc>
        expect(sitemap).not.toContain(':slug')
        expect(locsOf(sitemap)).toHaveLength(4)
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-010: every record address the built sitemap lists is a page the same build wrote',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the public blog with three posts
      const workspace = await createBuildWorkspace(blogApp('all'))
      try {
        await seedDatabase(workspace, THREE_POSTS)

        // WHEN: the site is built with the sitemap on
        await runBuild(workspace, true)

        // THEN: each post has its page in the output, so a static host answers
        //       every address the sitemap advertises instead of a 404
        for (const slug of ['pricing-change', 'hiring-in-lyon', 'year-in-review']) {
          expect(existsSync(join(workspace.outDir, 'blog', `${slug}.html`)), slug).toBe(true)
        }
        // AND: the page carries that post, not the route template
        const page = await readBuilt(workspace, join('blog', 'hiring-in-lyon.html'))
        expect(page).toContain('We are hiring in Lyon')
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-011: a collection over a table anonymous visitors cannot read adds no address to the built sitemap',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the public blog beside a members-only newsletter archive, both with records
      const workspace = await createBuildWorkspace(blogWithMembersArchive())
      try {
        await seedDatabase(
          workspace,
          THREE_POSTS,
          `INSERT INTO "issues" (title, slug) VALUES ('Issue 12: our first year', 'issue-12')`
        )

        // WHEN: the site is built with the sitemap on
        await runBuild(workspace, true)
        const sitemap = await readBuilt(workspace, 'sitemap.xml')

        // THEN: the blog's posts are listed (the control)…
        expectPostsListed(sitemap, ['pricing-change', 'hiring-in-lyon', 'year-in-review'])
        // …and no newsletter issue is, since an anonymous visitor could not open it
        expect(sitemap).not.toContain('/newsletter/')
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-012: a record whose address field is not readable by everyone is not in the built sitemap',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the public blog beside a public team directory whose slug field only admins read
      const workspace = await createBuildWorkspace(blogWithAdminOnlyTeamSlugs())
      try {
        await seedDatabase(
          workspace,
          THREE_POSTS,
          `INSERT INTO "team" (full_name, slug) VALUES ('Camille Durand', 'camille-durand')`
        )

        // WHEN: the site is built with the sitemap on
        await runBuild(workspace, true)
        const sitemap = await readBuilt(workspace, 'sitemap.xml')

        // THEN: the posts are listed (the control), and no team member is —
        //       their address is built from a field the public API withholds
        expectPostsListed(sitemap, ['pricing-change', 'hiring-in-lyon', 'year-in-review'])
        expect(sitemap).not.toContain('/team/')
        expect(sitemap).not.toContain('camille-durand')
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-013: a soft-deleted record is not in the built sitemap',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the public blog with three posts, one of which has been deleted
      const workspace = await createBuildWorkspace(blogApp('all'))
      try {
        await seedDatabase(
          workspace,
          THREE_POSTS,
          `UPDATE "posts" SET deleted_at = CURRENT_TIMESTAMP WHERE slug = 'hiring-in-lyon'`
        )

        // WHEN: the site is built with the sitemap on
        await runBuild(workspace, true)
        const sitemap = await readBuilt(workspace, 'sitemap.xml')

        // THEN: the two live posts are listed and the deleted one is not
        expectPostsListed(sitemap, ['pricing-change', 'year-in-review'])
        expect(sitemap).not.toContain('/blog/hiring-in-lyon')
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-014: past 5 000 addresses the build writes a sitemap index and its child sitemaps',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the public blog with 5 001 posts — with the home page, 5 002
      //        addresses, two more than one child sitemap may hold
      const workspace = await createBuildWorkspace(blogApp('all'))
      try {
        await seedDatabase(
          workspace,
          `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5001)
           INSERT INTO "posts" (title, slug) SELECT 'Post ' || i, 'post-' || i FROM n`
        )

        // WHEN: the site is built with the sitemap on
        await runBuild(workspace, true)
        const index = await readBuilt(workspace, 'sitemap.xml')

        // THEN: sitemap.xml is an index naming two child sitemaps by absolute address
        expect(index).toContain('<sitemapindex')
        expect(locsOf(index)).toEqual([`${BASE_URL}/sitemap-1.xml`, `${BASE_URL}/sitemap-2.xml`])

        // AND: both children are written beside it, each holding at most 5 000
        //      entries, together listing every address exactly once
        const children = await Promise.all(
          ['sitemap-1.xml', 'sitemap-2.xml'].map(async (file) => {
            const locs = locsOf(await readBuilt(workspace, file))
            expect(locs.length).toBeLessThanOrEqual(5000)
            return locs
          })
        )
        const all = children.flat()
        expect(all).toHaveLength(5002)
        expect(new Set(all).size).toBe(5002)
        expect(all).toContain(`${BASE_URL}/blog/post-5001`)
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-015: with no collection an anonymous visitor could read, the built sitemap is unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the blog whose posts only signed-in members may read, built once
      //        before any post exists
      const workspace = await createBuildWorkspace(blogApp('authenticated'))
      try {
        await runBuild(workspace, true)
        const before = await readBuilt(workspace, 'sitemap.xml')
        await rm(workspace.outDir, { recursive: true, force: true })

        // WHEN: three posts are written and the site is built again
        const script = `const { Database } = require('bun:sqlite')
const db = new Database(${JSON.stringify(workspace.databaseFile)})
db.run(${JSON.stringify(THREE_POSTS)})
db.close()`
        const seeded = spawnSync('bun', ['-e', script], { encoding: 'utf-8' })
        expect(seeded.status, seeded.stderr).toBe(0)
        await runBuild(workspace, true)
        const after = await readBuilt(workspace, 'sitemap.xml')

        // THEN: the home page is listed (the control) and the sitemap is the
        //       one the empty database built, byte for byte
        expect(after).toContain(`<loc>${BASE_URL}/</loc>`)
        expect(after).toBe(before)
        // AND: no child sitemap is written
        expect(existsSync(join(workspace.outDir, 'sitemap-1.xml'))).toBe(false)
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  // ── Script files in the static build ──────────────────────────────────────

  test(
    'CLI-COMMANDS-BUILD-016: the build writes each script its pages load as assets/<name>.js',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the public blog built the way an operator runs `sovrium build`
      const workspace = await buildBlogAsAnOperatorWould()
      try {
        // WHEN: the scripts the built pages load are looked up in the output
        const sources = await builtScriptSources(workspace)
        const assets = sources.map(({ src }) => src).filter((src) => src.startsWith('/assets/'))

        // THEN: the pages do load scripts from /assets/ (the control)…
        expect(assets).toContain('/assets/scroll-animation.js')
        // …each one is written under its own .js name, holding JavaScript rather than a page
        for (const src of new Set(assets)) {
          if (src === '/assets/dev-reload.js') continue
          const file = src.slice(1)
          expect(existsSync(join(workspace.outDir, file)), file).toBe(true)
          const body = await readBuilt(workspace, file)
          expect(body.trimStart(), file).not.toMatch(/^<(!doctype|html)/i)
        }
        // AND: no script is written under an .html name
        const files = await builtFiles(workspace)
        expect(files.filter((file) => file.endsWith('.js.html'))).toEqual([])
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-017: every <script src> in a built page names a file the same build wrote',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the public blog, with a newsletter sign-up button on its home
      //        page, built the way an operator runs `sovrium build`
      const workspace = await buildBlogAsAnOperatorWould(blogWithNewsletterSignUp())
      try {
        // WHEN: every script tag of every built page — home and each post — is collected
        const sources = await builtScriptSources(workspace)
        const pages = new Set(sources.map(({ page }) => page))

        // THEN: script tags were found on the home page and on a post page (the control)
        expect(pages).toContain('index.html')
        expect(pages).toContain(join('blog', 'hiring-in-lyon.html'))
        // AND: a static host serving the output answers each of them — none names a missing file
        const missing = sources
          .filter(({ src }) => src.startsWith('/'))
          .filter(({ src }) => !existsSync(join(workspace.outDir, src.slice(1))))
          .map(({ page, src }) => `${page} -> ${src}`)
        expect(missing).toEqual([])

        // WHEN: the client runtime the sign-up page loads is followed through its imports
        const entries = [
          ...new Set(sources.map(({ src }) => src).filter((src) => CLIENT_RUNTIME_ENTRY.test(src))),
        ]
        const imports = (
          await Promise.all(entries.map((entry) => builtClientRuntimeImports(workspace, entry)))
        ).flat()

        // THEN: the home page does load the client runtime (the control)…
        expect(
          sources.filter(({ src }) => CLIENT_RUNTIME_ENTRY.test(src)).map(({ page }) => page)
        ).toContain('index.html')
        // …and the runtime does import a feature chunk from client-chunks/ (the control)
        expect(
          imports.map(({ file }) => file).some((file) => file.startsWith('assets/client-chunks/'))
        ).toBe(true)
        // AND: every chunk the runtime imports was written by the same build
        const missingChunks = imports
          .filter(({ file }) => !existsSync(join(workspace.outDir, file)))
          .map(({ from, file }) => `${from} -> ${file}`)
        expect(missingChunks).toEqual([])
        // AND: every chunk a page preloads was written by the same build
        const missingPreloads = (await builtModulePreloads(workspace))
          .filter(({ href }) => href.startsWith('/'))
          .filter(({ href }) => !existsSync(join(workspace.outDir, href.slice(1))))
          .map(({ page, href }) => `${page} -> ${href}`)
        expect(missingPreloads).toEqual([])
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-018: a build with NODE_ENV unset neither loads nor writes the live-reload script',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the public blog built with NODE_ENV unset — the ordinary
      //        `sovrium build`, which is never a `--watch` session
      const workspace = await buildBlogAsAnOperatorWould()
      try {
        // WHEN: the built pages and the written files are read
        const sources = await builtScriptSources(workspace)
        const files = await builtFiles(workspace)

        // THEN: the pages load their other scripts (the control)…
        expect(sources.map(({ src }) => src)).toContain('/assets/scroll-animation.js')
        // …but no page loads the live-reload client…
        expect(sources.filter(({ src }) => src.includes('dev-reload'))).toEqual([])
        // …and the build writes it under no name
        expect(files.filter((file) => file.includes('dev-reload'))).toEqual([])
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-019: every built page takes part in in-page navigation, sidebar or not',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the handbook built as a static site
      const workspace = await createBuildWorkspace(handbookApp())
      try {
        await runBuild(workspace, false)

        // WHEN: the four built pages are read
        const home = await readBuilt(workspace, 'index.html')
        const guide = await readBuilt(workspace, 'guide.html')
        const contact = await readBuilt(workspace, 'contact.html')
        const archive = await readBuilt(workspace, 'archive.html')

        // THEN: each was built (the control)
        expect(home).toContain('Welcome to Acme')
        expect(guide).toContain('Your first week')
        expect(contact).toContain('Contact the people team')
        expect(archive).toContain('Past handbooks')

        // AND: every page takes part, the three holding a sidebar and the one
        // holding none
        expect(takesPartInNavigation(home)).toBe(true)
        expect(takesPartInNavigation(guide)).toBe(true)
        expect(takesPartInNavigation(archive)).toBe(true)
        expect(takesPartInNavigation(contact)).toBe(true)
      } finally {
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-BUILD-020: served by a plain file server, a built page swaps to another page of the build without reloading, and loads a page outside the build in full',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the handbook built as a static site, beside it a company intranet
      // page that is not part of the build, all served by a plain file server
      const workspace = await createBuildWorkspace(handbookApp())
      await runBuild(workspace, false)
      await writeFile(
        join(workspace.outDir, 'outside.html'),
        '<!doctype html><html><head><title>Intranet</title></head><body><main id="main-content"><h1>Acme intranet</h1></main></body></html>',
        'utf-8'
      )
      const site = await serveStatically(workspace.outDir)
      try {
        // AND: a reader on the handbook's home page
        await page.goto(`${site.url}/`)
        await expect(page.getByRole('heading', { name: 'Welcome to Acme' })).toBeVisible()
        await page.evaluate(() => {
          ;(window as unknown as { __staticMarker?: number }).__staticMarker = 1
        })
        const marker = () =>
          page.evaluate(
            () => (window as unknown as { __staticMarker?: number }).__staticMarker ?? null
          )

        // WHEN: she follows « Onboarding guide »
        await page
          .locator('#handbook-sidebar')
          .getByRole('link', { name: 'Onboarding guide' })
          .click()

        // THEN: the guide is shown and the document was kept
        await expect(page.getByRole('heading', { name: 'Your first week' })).toBeVisible()
        await expect(page).toHaveURL(/\/guide$/)
        expect(await marker(), 'the built page reloaded instead of swapping').toBe(1)

        // WHEN: she goes back to the home page and follows the intranet link
        await page.locator('#handbook-sidebar').getByRole('link', { name: 'Welcome' }).click()
        await expect(page.getByRole('heading', { name: 'Welcome to Acme' })).toBeVisible()
        expect(await marker()).toBe(1)
        await page.getByRole('link', { name: 'Company intranet' }).click()

        // THEN: the page outside the build loads in full
        await expect(page.getByRole('heading', { name: 'Acme intranet' })).toBeVisible()
        expect(await marker(), 'a page outside the build was swapped in').toBeNull()
      } finally {
        await site.close()
        await rm(workspace.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-COMMANDS-BUILD-021: a static build copies the public files of the folders the config lists under sharedFolders, the app's own file winning, and refuses two listed folders serving one path",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a monorepo whose crm app lists the brand kit, which ships a font
      //        and a favicon under `public/`; the app has its own favicon
      const repo = await writeSharedBuildMonorepo({
        'brand-kit/public/brand/fonts/inter.woff2': 'brand-kit font',
        'brand-kit/public/favicon.ico': 'brand-kit favicon',
        'apps/crm/public/favicon.ico': 'crm favicon',
      })
      const outDir = join(repo.scratch, 'dist')

      try {
        // WHEN: the developer builds the static site
        const built = await buildWithPrivateData([repo.configPath, '--publicDir', outDir])

        // THEN: the kit's font is in the output, and the favicon is the app's
        expect(built.exitCode, `build failed. stderr:\n${built.stderr}`).toBe(0)
        expect(await readFile(join(outDir, 'brand/fonts/inter.woff2'), 'utf-8')).toBe(
          'brand-kit font'
        )
        expect(await readFile(join(outDir, 'favicon.ico'), 'utf-8')).toBe('crm favicon')

        // WHEN: a second listed folder serves the same path as the kit
        await writeFile(repo.configPath, sharedBuildConfig(['../../brand-kit', '../../shared']))
        await mkdir(join(repo.root, 'shared/public/brand/fonts'), { recursive: true })
        await writeFile(join(repo.root, 'shared/public/brand/fonts/inter.woff2'), 'shared font')
        const refused = await buildWithPrivateData([
          repo.configPath,
          '--publicDir',
          join(repo.scratch, 'dist-2'),
        ])

        // THEN: the build is refused, naming both files
        expect(refused.exitCode).not.toBe(0)
        expect(refused.stderr).toContain(
          join(repo.root, 'brand-kit/public/brand/fonts/inter.woff2')
        )
        expect(refused.stderr).toContain(join(repo.root, 'shared/public/brand/fonts/inter.woff2'))
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )
})
