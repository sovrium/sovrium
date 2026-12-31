/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  createTempPublicDir,
  cleanupTempPublicDir,
  startCliWithConfigFile,
  captureCliOutput,
} from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for Serving Static Assets — Public Directory Configuration
 *
 * Source: src/cli/commands/start.ts, src/cli/commands/option-parsing.ts,
 *         src/cli/runtime/dispatch.ts, src/cli/index.ts,
 *         src/infrastructure/server/route-setup/static-assets.ts
 * User Story: US-CLI-SERVING-STATIC-ASSETS-CONFIG
 *
 * Covers how `sovrium start` resolves its static-assets directory: the
 * `--publicDir` flag, the `SOVRIUM_PUBLIC_DIR` env var, the flag-wins-over-env
 * precedence, the anchored `./public` default next to `app.yaml` (016/017), the
 * `--no-publicDir` / `SOVRIUM_PUBLIC_DIR=none` opt-out (018), the secret-file
 * blocklist (019), the symlink-escape rejection (020), and the one-line warning
 * for an explicitly named directory that does not exist (025).
 */

/** Stand-in bytes for the brand kit's web font. */
const INTER_FONT_BYTES = 'wOF2-inter-variable-northwind'

interface SharedPublicMonorepo {
  readonly scratch: string
  readonly root: string
  readonly configPath: string
}

/**
 * `atelier-suite/` holding `apps/crm/` and the given files (path from the
 * monorepo root → text), under a fresh temp folder resolved to its real path.
 */
async function writeSharedPublicMonorepo(
  files: Readonly<Record<string, string>>
): Promise<SharedPublicMonorepo> {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-shared-public-')))
  const root = join(scratch, 'atelier-suite')
  await mkdir(join(root, 'apps', 'crm'), { recursive: true })
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return { scratch, root, configPath: join(root, 'apps', 'crm', 'app.yaml') }
}

/** The crm app, listing `folders` as its shared folders, with a home page. */
const crmListing = (folders: readonly string[]): string =>
  [
    'name: crm',
    'sharedFolders:',
    ...folders.map((folder) => `  - ${folder}`),
    'pages:',
    '  - name: home',
    '    path: /',
    '    components:',
    "      - { type: text, content: 'Customer accounts' }",
    '',
  ].join('\n')

test.describe('US-CLI-SERVING-STATIC-ASSETS-CONFIG: Public Directory Configuration', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-SERVE-STATIC-001: --publicDir flag serves a file at its relative path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A minimal app and a public directory containing logo.png
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-static-flag' }),
        'json'
      )
      const { dir } = await createTempPublicDir()

      try {
        // WHEN: The server is started with the --publicDir flag
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          const response = await fetch(`${server.url}/logo.png`)

          // THEN: The static file is served (200) from the public directory
          expect(response.status).toBe(200)
          expect(response.headers.get('content-type')).toContain('image/png')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-002: SOVRIUM_PUBLIC_DIR env var serves a file (no flag)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A minimal app and a public directory configured via env var only
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-static-env' }),
        'json'
      )
      const { dir } = await createTempPublicDir()

      try {
        // WHEN: The server is started with SOVRIUM_PUBLIC_DIR but no --publicDir flag
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_PUBLIC_DIR: dir },
        })

        try {
          const response = await fetch(`${server.url}/style.css`)

          // THEN: The static file is served from the env-configured directory
          expect(response.status).toBe(200)
          expect(response.headers.get('content-type')).toContain('text/css')
          expect(await response.text()).toContain('margin: 0')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-003: --publicDir flag wins over SOVRIUM_PUBLIC_DIR env var',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two distinct public directories — one only reachable via the flag,
      // one only reachable via the env var. The flag dir holds flag-only.txt;
      // the env dir holds env-only.txt.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-static-precedence' }),
        'json'
      )
      const flagAssets = await createTempPublicDir()
      const envAssets = await createTempPublicDir()
      await writeFile(`${flagAssets.dir}/flag-only.txt`, 'served-from-flag-dir', 'utf-8')
      await writeFile(`${envAssets.dir}/env-only.txt`, 'served-from-env-dir', 'utf-8')

      try {
        // WHEN: Both --publicDir (flag dir) and SOVRIUM_PUBLIC_DIR (env dir) are set
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          publicDir: flagAssets.dir,
          env: { SOVRIUM_PUBLIC_DIR: envAssets.dir },
        })

        try {
          // THEN: The flag directory is the one in effect — its file is served...
          const flagFile = await fetch(`${server.url}/flag-only.txt`)
          expect(flagFile.status).toBe(200)
          expect(await flagFile.text()).toBe('served-from-flag-dir')

          // ...and the env-only directory is NOT served (its unique file is a miss).
          const envFile = await fetch(`${server.url}/env-only.txt`)
          expect(envFile.status).toBe(404)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(flagAssets.dir)
        await cleanupTempPublicDir(envAssets.dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-016: default ./public is anchored to the directory containing app.yaml',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: app.yaml lives in <appDir>, and <appDir>/public/ holds logo.png.
      // The CLI is invoked from a DIFFERENT cwd to prove the anchor is the
      // app.yaml's directory and NOT process.cwd().
      const appDir = await mkdtemp(join(tmpdir(), 'sovrium-anchor-'))
      const otherCwd = await mkdtemp(join(tmpdir(), 'sovrium-other-cwd-'))
      const publicDir = join(appDir, 'public')
      await mkdir(publicDir, { recursive: true })
      const configPath = join(appDir, 'app.yaml')
      await writeFile(configPath, 'name: serve-static-anchor\n', 'utf-8')
      // 1×1 transparent PNG bytes — reuse the minimal valid PNG shape.
      const tinyPng = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x62, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
      ])
      await writeFile(join(publicDir, 'logo.png'), tinyPng)

      try {
        // WHEN: server boots from a different cwd, with no --publicDir flag and
        // no SOVRIUM_PUBLIC_DIR env var. The default resolves to <appDir>/public,
        // not <otherCwd>/public.
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_TEST_CWD: otherCwd },
        })

        try {
          const response = await fetch(`${server.url}/logo.png`)
          // THEN: logo.png is served from <appDir>/public/ at its relative path.
          expect(response.status).toBe(200)
          expect(response.headers.get('content-type')).toContain('image/png')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(appDir, { recursive: true, force: true })
        await rm(otherCwd, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-017: server starts when the resolved default ./public does not exist',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: app.yaml exists but NO public/ directory next to it. No flag,
      // no env var — only the anchored default would apply, and it points at a
      // non-existent directory.
      const appDir = await mkdtemp(join(tmpdir(), 'sovrium-anchor-missing-'))
      const configPath = join(appDir, 'app.yaml')
      await writeFile(configPath, 'name: serve-static-anchor-missing\n', 'utf-8')

      try {
        // WHEN: server boots with no public-dir overrides.
        const server = await startCliWithConfigFile(configPath, { port: 0 })

        try {
          // THEN: the server is up and serving — boot did NOT fail just because
          // the conventional ./public was absent. A request for a path not
          // owned by any other route returns the framework 404, not 500.
          const response = await fetch(`${server.url}/never-existed.png`)
          expect(response.status).toBe(404)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(appDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-018: --no-publicDir and SOVRIUM_PUBLIC_DIR=none both disable static serving',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: app.yaml with a populated ./public next to it. Both the
      // --no-publicDir flag and the SOVRIUM_PUBLIC_DIR=none sentinel must
      // disable serving, even though the directory and its file exist.
      const appDir = await mkdtemp(join(tmpdir(), 'sovrium-optout-'))
      const publicDir = join(appDir, 'public')
      await mkdir(publicDir, { recursive: true })
      const configPath = join(appDir, 'app.yaml')
      await writeFile(configPath, 'name: serve-static-optout\n', 'utf-8')
      await writeFile(join(publicDir, 'hello.txt'), 'should-not-be-served', 'utf-8')

      try {
        // WHEN (1): --no-publicDir is passed alongside the positional config.
        const flagServer = await startCliWithConfigFile(configPath, {
          port: 0,
          noPublicDir: true,
        })
        try {
          // THEN: the file is NOT served (no public-dir route mounted).
          const r1 = await fetch(`${flagServer.url}/hello.txt`)
          expect(r1.status).toBe(404)
        } finally {
          await flagServer.cleanup()
        }

        // WHEN (2): SOVRIUM_PUBLIC_DIR=none is set (sentinel for opt-out).
        const envServer = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_PUBLIC_DIR: 'none' },
        })
        try {
          const r2 = await fetch(`${envServer.url}/hello.txt`)
          expect(r2.status).toBe(404)
        } finally {
          await envServer.cleanup()
        }
      } finally {
        await rm(appDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-019: blocklisted secret files under publicDir return 404 not 200',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a public directory that an operator accidentally populated with
      // sensitive files alongside legitimate assets. The runtime blocklist must
      // suppress every path matching the well-known secret patterns and return
      // 404 (anti-enumeration per S1) — NEVER the file content.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-static-blocklist' }),
        'json'
      )
      const { dir } = await createTempPublicDir()

      // Plant a representative file for every blocklist pattern.
      await writeFile(join(dir, '.env'), 'AUTH_SECRET=should-not-leak\n', 'utf-8')
      await writeFile(join(dir, '.env.local'), 'STRIPE_KEY=sk_test_leak\n', 'utf-8')
      await writeFile(join(dir, 'CLAUDE.md'), '# secret instructions\n', 'utf-8')
      await writeFile(join(dir, 'private.key'), '-----BEGIN PRIVATE KEY-----\n', 'utf-8')
      await writeFile(join(dir, 'cert.pem'), '-----BEGIN CERTIFICATE-----\n', 'utf-8')
      await writeFile(join(dir, 'backup.sql'), 'CREATE TABLE secrets ();\n', 'utf-8')
      await writeFile(join(dir, 'app.sqlite'), 'SQLITE format 3\0', 'utf-8')
      await mkdir(join(dir, '.git'), { recursive: true })
      await writeFile(join(dir, '.git', 'config'), '[core]\n', 'utf-8')
      await mkdir(join(dir, 'node_modules'), { recursive: true })
      await writeFile(join(dir, 'node_modules', 'pkg.json'), '{}\n', 'utf-8')
      await mkdir(join(dir, '.sovrium'), { recursive: true })
      await writeFile(join(dir, '.sovrium', 'database.db'), 'binary', 'utf-8')

      try {
        // WHEN: the server boots with the populated publicDir under --publicDir.
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })

        try {
          // EACH blocklisted path must respond 404 — never 200, never the body.
          const cases = [
            '/.env',
            '/.env.local',
            '/CLAUDE.md',
            '/private.key',
            '/cert.pem',
            '/backup.sql',
            '/app.sqlite',
            '/.git/config',
            '/node_modules/pkg.json',
            '/.sovrium/database.db',
          ]
          for (const path of cases) {
            const response = await fetch(`${server.url}${path}`)
            // THEN: 404 (not 403 — anti-enumeration), and the body must not
            // contain any planted secret marker.
            expect(response.status).toBe(404)
            const body = await response.text()
            expect(body).not.toContain('should-not-leak')
            expect(body).not.toContain('sk_test_leak')
            expect(body).not.toContain('BEGIN PRIVATE KEY')
            expect(body).not.toContain('BEGIN CERTIFICATE')
            expect(body).not.toContain('CREATE TABLE secrets')
          }

          // SANITY: a legitimate non-blocklisted file is still served.
          const ok = await fetch(`${server.url}/logo.png`)
          expect(ok.status).toBe(200)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-020: symlinks whose realpath escapes publicDir return 404',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a publicDir with a symlink pointing OUTSIDE the publicDir root (here:
      // at the config file). The runtime must reject the request with a 404 — never
      // follow the link out of the bound directory. The leak marker rides in `name`
      // — a DECLARED field — rather than an invented one, so the config is one the
      // server boots.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-static-symlink-escape-should-not-leak' }),
        'json'
      )
      const { dir } = await createTempPublicDir()
      const escapePath = join(dir, 'escape')
      // Symlink the in-publicDir name `escape` at a target sitting OUTSIDE
      // publicDir (the config file in a sibling temp directory).
      await symlink(configPath, escapePath)

      try {
        // WHEN: the server boots with the publicDir containing the symlink.
        const server = await startCliWithConfigFile(configPath, { port: 0, publicDir: dir })
        try {
          const response = await fetch(`${server.url}/escape`)
          // THEN: rejected as 404; the symlink target content (which contains
          // the planted `should-not-leak` marker) must NOT be served.
          expect(response.status).toBe(404)
          const body = await response.text()
          expect(body).not.toContain('should-not-leak')

          // SANITY: a regular in-publicDir file is still served.
          const ok = await fetch(`${server.url}/logo.png`)
          expect(ok.status).toBe(200)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        // `escape` is just a symlink under `dir`; cleanupTempPublicDir removes
        // it along with the directory.
        await cleanupTempPublicDir(dir)
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-025: an explicit SOVRIUM_PUBLIC_DIR that does not exist logs a one-line warning naming it, and the server still starts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app, and SOVRIUM_PUBLIC_DIR naming a directory that was never
      // created — the operator typed a path, so a silent skip hides a mistake
      const appDir = await mkdtemp(join(tmpdir(), 'sovrium-missing-public-'))
      const configPath = join(appDir, 'app.yaml')
      await writeFile(configPath, 'name: serve-static-missing-explicit\n', 'utf-8')
      const missingDir = join(appDir, 'brand-site-never-built')

      try {
        // WHEN: the server boots with that directory named
        const { output } = await captureCliOutput(configPath, {
          env: { PORT: '0', SOVRIUM_PUBLIC_DIR: missingDir },
        })

        // THEN: the server came up all the same — the banner names its URL
        expect(output).toMatch(/http:\/\/[^\s]+:\d+/)

        // AND: exactly one line warns that the named directory was not found,
        // and that line carries the path the operator gave
        const warnings = output
          .split('\n')
          .filter((line) => line.includes('Public directory not found'))
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('brand-site-never-built')

        // AND: it is never reported as a mounted directory
        expect(output).not.toContain('✓ Public directory:')
      } finally {
        await rm(appDir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // Shared folders (030-032): a folder the app lists under `sharedFolders` has
  // its `public/` served after the app's own public directory.
  // ==========================================================================

  test(
    "CLI-SERVE-STATIC-030: a listed shared folder's public files are served, and the app's own file wins at a shared path",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a monorepo whose brand kit ships a font and a favicon under
      //        `public/`, and a crm app that lists the kit and holds its own
      //        favicon in its own `public/`
      const repo = await writeSharedPublicMonorepo({
        'brand-kit/public/brand/fonts/inter.woff2': INTER_FONT_BYTES,
        'brand-kit/public/favicon.ico': 'brand-kit favicon',
        'apps/crm/public/favicon.ico': 'crm favicon',
      })
      await writeFile(repo.configPath, crmListing(['../../brand-kit']))

      try {
        // WHEN: the app is started
        const server = await startCliWithConfigFile(repo.configPath, { port: 0 })
        try {
          // THEN: the kit's font is served at its path inside `public/`, byte for byte
          const font = await fetch(`${server.url}/brand/fonts/inter.woff2`)
          expect(font.status).toBe(200)
          expect(await font.text()).toBe(INTER_FONT_BYTES)

          // AND: at the path both hold, the app's own favicon is served
          const favicon = await fetch(`${server.url}/favicon.ico`)
          expect(favicon.status).toBe(200)
          expect(await favicon.text()).toBe('crm favicon')

          // AND: a path neither holds is still a 404
          const missing = await fetch(`${server.url}/brand/fonts/missing.woff2`)
          expect(missing.status).toBe(404)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SERVE-STATIC-031: the same public path in two listed shared folders is refused at start, naming both files',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a brand kit and a marketing kit that both ship `public/brand/logo.svg`,
      //        and a crm app listing both
      const repo = await writeSharedPublicMonorepo({
        'brand-kit/public/brand/logo.svg': '<svg><title>Northwind</title></svg>',
        'marketing-kit/public/brand/logo.svg': '<svg><title>Campaign</title></svg>',
      })
      await writeFile(repo.configPath, crmListing(['../../brand-kit', '../../marketing-kit']))

      try {
        // WHEN: the app is started
        const started = await captureCliCommand('start', [repo.configPath], {
          env: { PORT: '0' },
          timeout: 30_000,
        })
        const output = `${started.stdout}\n${started.stderr}`

        // THEN: the start is refused, naming both files, rather than letting
        //       the order of the list pick a logo
        expect(started.exitCode).toBe(1)
        expect(output).toContain(join(repo.root, 'brand-kit', 'public', 'brand', 'logo.svg'))
        expect(output).toContain(join(repo.root, 'marketing-kit', 'public', 'brand', 'logo.svg'))
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-SERVE-STATIC-032: a file in a listed folder's public directory that links outside that folder is not served",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a brand kit whose `public/` holds a logo and a link named
      //        `team.txt` pointing at a file outside the kit
      const repo = await writeSharedPublicMonorepo({
        'brand-kit/public/brand/logo.svg': '<svg><title>Northwind</title></svg>',
        'hr/salaries.txt': 'salaries-should-not-leak',
      })
      await symlink(
        join(repo.root, 'hr', 'salaries.txt'),
        join(repo.root, 'brand-kit', 'public', 'team.txt')
      )
      await writeFile(repo.configPath, crmListing(['../../brand-kit']))

      try {
        // WHEN: the app is started and both files are requested
        const server = await startCliWithConfigFile(repo.configPath, { port: 0 })
        try {
          const linked = await fetch(`${server.url}/team.txt`)

          // THEN: the link is answered 404 and its target is never served
          expect(linked.status).toBe(404)
          expect(await linked.text()).not.toContain('salaries-should-not-leak')

          // AND: the regular file beside it is served
          const logo = await fetch(`${server.url}/brand/logo.svg`)
          expect(logo.status).toBe(200)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized integration test covering all @spec
  // acceptance criteria in this file as test.step() sections.
  // ==========================================================================

  test(
    'CLI-SERVE-STATIC-CONFIG-REGRESSION: full public-directory-configuration workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // GIVEN: A minimal app, a flag public dir and a separate env public dir,
      // each holding a uniquely-named file plus the standard asset set.
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'serve-static-config-regression' }),
        'json'
      )
      const flagAssets = await createTempPublicDir()
      const envAssets = await createTempPublicDir()
      await writeFile(`${flagAssets.dir}/flag-only.txt`, 'served-from-flag-dir', 'utf-8')
      await writeFile(`${envAssets.dir}/env-only.txt`, 'served-from-env-dir', 'utf-8')

      try {
        // First server: --publicDir flag only (CLI-SERVE-STATIC-001).
        const flagServer = await startCliWithConfigFile(configPath, {
          port: 0,
          publicDir: flagAssets.dir,
        })
        try {
          await test.step('CLI-SERVE-STATIC-001: --publicDir flag serves a file', async () => {
            const response = await fetch(`${flagServer.url}/logo.png`)
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toContain('image/png')
          })
        } finally {
          await flagServer.cleanup()
        }

        // Second server: SOVRIUM_PUBLIC_DIR env var only (CLI-SERVE-STATIC-002).
        const envServer = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { SOVRIUM_PUBLIC_DIR: envAssets.dir },
        })
        try {
          await test.step('CLI-SERVE-STATIC-002: SOVRIUM_PUBLIC_DIR env var serves a file', async () => {
            const response = await fetch(`${envServer.url}/style.css`)
            expect(response.status).toBe(200)
            expect(response.headers.get('content-type')).toContain('text/css')
          })
        } finally {
          await envServer.cleanup()
        }

        // Third server: both set — flag wins (CLI-SERVE-STATIC-003).
        const bothServer = await startCliWithConfigFile(configPath, {
          port: 0,
          publicDir: flagAssets.dir,
          env: { SOVRIUM_PUBLIC_DIR: envAssets.dir },
        })
        try {
          await test.step('CLI-SERVE-STATIC-003: --publicDir flag wins over env var', async () => {
            const flagFile = await fetch(`${bothServer.url}/flag-only.txt`)
            expect(flagFile.status).toBe(200)
            expect(await flagFile.text()).toBe('served-from-flag-dir')
            const envFile = await fetch(`${bothServer.url}/env-only.txt`)
            expect(envFile.status).toBe(404)
          })
        } finally {
          await bothServer.cleanup()
        }

        // Fourth server: anchored ./public default (CLI-SERVE-STATIC-016).
        // app.yaml in <appDir>, ./public next to it holds anchor-default.txt.
        const anchorDir = await mkdtemp(join(tmpdir(), 'sovrium-anchor-reg-'))
        const anchorPublic = join(anchorDir, 'public')
        await mkdir(anchorPublic, { recursive: true })
        const anchorConfig = join(anchorDir, 'app.yaml')
        await writeFile(anchorConfig, 'name: serve-static-anchor-reg\n', 'utf-8')
        await writeFile(join(anchorPublic, 'anchor-default.txt'), 'from-anchored-default', 'utf-8')
        const anchorServer = await startCliWithConfigFile(anchorConfig, { port: 0 })
        try {
          await test.step('CLI-SERVE-STATIC-016: default ./public anchored to app.yaml', async () => {
            const r = await fetch(`${anchorServer.url}/anchor-default.txt`)
            expect(r.status).toBe(200)
            expect(await r.text()).toBe('from-anchored-default')
          })
        } finally {
          await anchorServer.cleanup()
          await rm(anchorDir, { recursive: true, force: true })
        }

        // Fifth server: opt-out via --no-publicDir (CLI-SERVE-STATIC-018).
        // app.yaml has a populated ./public next to it; opt-out must disable it.
        const optoutDir = await mkdtemp(join(tmpdir(), 'sovrium-optout-reg-'))
        const optoutPublic = join(optoutDir, 'public')
        await mkdir(optoutPublic, { recursive: true })
        const optoutConfig = join(optoutDir, 'app.yaml')
        await writeFile(optoutConfig, 'name: serve-static-optout-reg\n', 'utf-8')
        await writeFile(join(optoutPublic, 'should-not-serve.txt'), 'leak', 'utf-8')
        const optoutServer = await startCliWithConfigFile(optoutConfig, {
          port: 0,
          noPublicDir: true,
        })
        try {
          await test.step('CLI-SERVE-STATIC-018: --no-publicDir disables static serving', async () => {
            const r = await fetch(`${optoutServer.url}/should-not-serve.txt`)
            expect(r.status).toBe(404)
          })
        } finally {
          await optoutServer.cleanup()
          await rm(optoutDir, { recursive: true, force: true })
        }

        // Sixth server: silent-skip path (CLI-SERVE-STATIC-017).
        // app.yaml with NO public/ next to it; server boots normally + non-page
        // request returns the framework 404 (not 500, not a crash).
        const skipDir = await mkdtemp(join(tmpdir(), 'sovrium-skip-reg-'))
        const skipConfig = join(skipDir, 'app.yaml')
        await writeFile(skipConfig, 'name: serve-static-skip-reg\n', 'utf-8')
        const skipServer = await startCliWithConfigFile(skipConfig, { port: 0 })
        try {
          await test.step('CLI-SERVE-STATIC-017: server starts when ./public is absent', async () => {
            const r = await fetch(`${skipServer.url}/never-existed.png`)
            expect(r.status).toBe(404)
          })
        } finally {
          await skipServer.cleanup()
          await rm(skipDir, { recursive: true, force: true })
        }

        // Seventh server: blocklist + symlink-escape (CLI-SERVE-STATIC-019/020)
        // share one process — both checks fall under the same `setupPublicDirRoute`
        // hardening surface, so a single server keeps the regression brief.
        const secDir = await mkdtemp(join(tmpdir(), 'sovrium-sec-reg-'))
        const secPublic = join(secDir, 'public')
        await mkdir(secPublic, { recursive: true })
        const secConfig = join(secDir, 'app.yaml')
        await writeFile(secConfig, 'name: serve-static-sec-reg\n', 'utf-8')
        // Plant a representative blocklist case AND a symlink escape together.
        await writeFile(join(secPublic, '.env'), 'AUTH_SECRET=reg-should-not-leak\n', 'utf-8')
        await writeFile(join(secPublic, 'logo.png'), 'ok', 'utf-8')
        const secEscapeTarget = join(secDir, 'secret-outside.txt')
        await writeFile(secEscapeTarget, 'reg-symlink-target-leak', 'utf-8')
        await symlink(secEscapeTarget, join(secPublic, 'escape'))
        const secServer = await startCliWithConfigFile(secConfig, { port: 0 })
        try {
          await test.step('CLI-SERVE-STATIC-019: blocklisted .env returns 404', async () => {
            const r = await fetch(`${secServer.url}/.env`)
            expect(r.status).toBe(404)
            const body = await r.text()
            expect(body).not.toContain('reg-should-not-leak')
          })

          await test.step('CLI-SERVE-STATIC-020: symlink escape returns 404', async () => {
            const r = await fetch(`${secServer.url}/escape`)
            expect(r.status).toBe(404)
            const body = await r.text()
            expect(body).not.toContain('reg-symlink-target-leak')
            // Sanity: legitimate file still serves.
            const ok = await fetch(`${secServer.url}/logo.png`)
            expect(ok.status).toBe(200)
          })
        } finally {
          await secServer.cleanup()
          await rm(secDir, { recursive: true, force: true })
        }

        // Eighth boot: an explicit directory that does not exist (CLI-SERVE-STATIC-025).
        await test.step('CLI-SERVE-STATIC-025: a missing explicit SOVRIUM_PUBLIC_DIR is warned about once', async () => {
          const missingDir = join(tmpdir(), `sovrium-never-built-${Date.now()}`)
          const { output } = await captureCliOutput(configPath, {
            env: { PORT: '0', SOVRIUM_PUBLIC_DIR: missingDir },
          })
          expect(output).toMatch(/http:\/\/[^\s]+:\d+/)
          const warnings = output
            .split('\n')
            .filter((line) => line.includes('Public directory not found'))
          expect(warnings).toHaveLength(1)
          expect(warnings[0]).toContain('sovrium-never-built-')
        })

        // Ninth boot: one app over a listed shared folder (CLI-SERVE-STATIC-030, 032).
        const repo = await writeSharedPublicMonorepo({
          'brand-kit/public/brand/fonts/inter.woff2': INTER_FONT_BYTES,
          'brand-kit/public/favicon.ico': 'brand-kit favicon',
          'apps/crm/public/favicon.ico': 'crm favicon',
          'hr/salaries.txt': 'salaries-should-not-leak',
        })
        try {
          await symlink(
            join(repo.root, 'hr', 'salaries.txt'),
            join(repo.root, 'brand-kit', 'public', 'team.txt')
          )
          await writeFile(repo.configPath, crmListing(['../../brand-kit']))
          const shared = await startCliWithConfigFile(repo.configPath, { port: 0 })
          try {
            await test.step("CLI-SERVE-STATIC-030: a listed folder's public files are served, the app's own winning", async () => {
              const font = await fetch(`${shared.url}/brand/fonts/inter.woff2`)
              expect(font.status).toBe(200)
              expect(await font.text()).toBe(INTER_FONT_BYTES)
              expect(await (await fetch(`${shared.url}/favicon.ico`)).text()).toBe('crm favicon')
            })

            await test.step("CLI-SERVE-STATIC-032: a link leaving the listed folder's public directory is not served", async () => {
              const linked = await fetch(`${shared.url}/team.txt`)
              expect(linked.status).toBe(404)
              expect(await linked.text()).not.toContain('salaries-should-not-leak')
            })
          } finally {
            await shared.cleanup()
          }

          await test.step('CLI-SERVE-STATIC-031: one public path in two listed folders is refused at start', async () => {
            await mkdir(join(repo.root, 'marketing-kit', 'public', 'brand', 'fonts'), {
              recursive: true,
            })
            await writeFile(
              join(repo.root, 'marketing-kit', 'public', 'brand', 'fonts', 'inter.woff2'),
              INTER_FONT_BYTES
            )
            await writeFile(repo.configPath, crmListing(['../../brand-kit', '../../marketing-kit']))
            const started = await captureCliCommand('start', [repo.configPath], {
              env: { PORT: '0' },
              timeout: 30_000,
            })
            expect(started.exitCode).toBe(1)
            expect(`${started.stdout}\n${started.stderr}`).toContain(
              join(repo.root, 'marketing-kit', 'public', 'brand', 'fonts', 'inter.woff2')
            )
          })
        } finally {
          await rm(repo.scratch, { recursive: true, force: true })
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempPublicDir(flagAssets.dir)
        await cleanupTempPublicDir(envAssets.dir)
      }
    }
  )
})
