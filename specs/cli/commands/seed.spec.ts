/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'

/**
 * E2E Tests for `sovrium seed` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/seed.md
 *
 * These tests cover the *invocation contract*: argument parsing, flag
 * recognition, exit-code mapping, help text, and the migration guarantee. What
 * the command actually writes — modes, links, dates, refusals — lives in
 * specs/cli/seeding-data.spec.ts under US-CLI-SEEDING-DATA.
 *
 * A scheduled reset (a systemd `Type=oneshot` service, a cron job) has only
 * the exit code to say that the seed succeeded. That is why these assert exact
 * codes rather than "non-zero".
 */

/**
 * Both tables carry exactly one `unique: true` column.
 *
 * That is not decoration: `CLI-COMMANDS-SEED-009` drives `--mode upsert` to
 * prove a value-carrying flag parses as a flag, and `US-CLI-SEEDING-DATA`
 * requires `upsert` to REFUSE a table with neither a `mergeOn` nor exactly one
 * unique field (`CLI-SEED-019`) rather than guess a merge column. Without a
 * unique column here the two specs would contradict each other, and the
 * argument-parsing test would fail for a reason that has nothing to do with
 * argument parsing.
 */
const APP_CONFIG = `name: seed-cmd-test
tables:
  - id: 1
    name: companies
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: tier
        type: single-line-text
  - id: 2
    name: contacts
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: company
        type: relationship
        relatedTable: companies
        relationType: many-to-one
`

const COMPANIES_SEED = `records:
  - key: acme
    fields:
      name: Acme Corporation
      tier: Enterprise
  - key: globex
    fields:
      name: Globex Industries
      tier: Growth
`

const CONTACTS_SEED = `records:
  - key: alice
    fields:
      name: Alice Okonjo
      company: '@companies.acme'
`

/** A quotes app whose quotes carry the client's signature. */
const SIGNED_QUOTES_CONFIG = `name: signed-quotes
tables:
  - id: 1
    name: quotes
    fields:
      - id: 1
        name: reference
        type: single-line-text
        unique: true
      - id: 2
        name: client_signature
        type: signature
`

/** The seed file of quote Q-018, signed with the given image key. */
const quotesSeed = (image: string) => `records:
  - key: q018
    fields:
      reference: Q-018
      client_signature:
        image: ${image}
        signerName: Hélène Lefort
        signedAt: '2026-09-30T14:05:00.000Z'
        statement: I approve the quote of 980 €.
        method: typed
`

/** A newsletter whose articles carry a plain headline and a rich-text body. */
const ARTICLES_CONFIG = `name: seed-rich-text
tables:
  - id: 1
    name: articles
    fields:
      - id: 1
        name: slug
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: headline
        type: single-line-text
      - id: 3
        name: body
        type: rich-text
`

const ARTICLES_SEED = `records:
  - key: welcome
    fields:
      slug: welcome
      headline: '<b>Kept as typed</b>'
      body: '<p class="lead" onclick="track()">Welcome <strong>aboard</strong>.</p><script>track()</script>'
`

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly seedDir: string
  readonly db: SqliteTestManager
  readonly env: Record<string, string>
}

/**
 * A self-contained app: config, `seed/` directory, and an isolated SQLite file.
 *
 * The database is addressed by an explicit `DATABASE_URL=file:` rather than by
 * letting the CLI fall back to `./database.db`, so parallel workers cannot
 * collide on one file and race each other's migrations.
 */
const makeWorkspace = async (seedFiles: Readonly<Record<string, string>>): Promise<Workspace> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-cmd-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, APP_CONFIG, 'utf-8')

  const seedDir = join(dir, 'seed')
  await mkdir(seedDir, { recursive: true })
  await Promise.all(
    Object.entries(seedFiles).map(([name, body]) => writeFile(join(seedDir, name), body, 'utf-8'))
  )

  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')

  return {
    dir,
    configPath,
    seedDir,
    db: new SqliteTestManager(dbPath),
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
  }
}

/**
 * Row count, treating a table that does not exist as zero rows.
 *
 * The tolerance is deliberate and load-bearing for the refusal specs. A
 * refusal raised while validating seed files — before any migration runs — is
 * a legitimate and arguably better implementation, and it leaves no table at
 * all. Letting the query throw would fail a correct implementation for the
 * wrong reason; "no table" and "empty table" are both "nothing was written",
 * which is the property under test.
 */
const countRows = async (ws: Workspace, table: string): Promise<number> => {
  try {
    const result = await ws.db.executeQuery(`SELECT COUNT(*) AS n FROM ${table}`)
    return Number(result.rows[0]?.n ?? 0)
  } catch (error) {
    if (String(error).includes('no such table')) return 0
    throw error
  }
}

const bothTables = { 'companies.yaml': COMPANIES_SEED, 'contacts.yaml': CONTACTS_SEED }

/**
 * The same app as `APP_CONFIG`, written as a TypeScript config.
 *
 * Deliberately NOT YAML: a `.ts` config is the one candidate that
 * distinguishes real discovery from an assumed `./app.yaml`. A YAML fixture
 * would pass either way.
 */
const APP_CONFIG_TS = `export default ${JSON.stringify(
  {
    name: 'seed-cmd-test',
    tables: [
      {
        id: 1,
        name: 'companies',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true, unique: true },
          { id: 2, name: 'tier', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        id: 2,
        name: 'contacts',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true, unique: true },
          {
            id: 2,
            name: 'company',
            type: 'relationship',
            relatedTable: 'companies',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  },
  null,
  2
)}\n`

/**
 * Convert a workspace's config from `app.yaml` to `app.ts`, leaving the seed
 * directory, database and env untouched.
 */
const useTypeScriptConfig = async (ws: Workspace): Promise<void> => {
  await rm(ws.configPath, { force: true })
  await writeFile(join(ws.dir, 'app.ts'), APP_CONFIG_TS, 'utf-8')
}

/**
 * Bundle the workspace with `sovrium bundle`, then unpack the archive the way a
 * host does: `manifest.json` at `root`, the config at `root/project/app.json`
 * and the seed files under `root/seed/` — beside `project/`, not inside it.
 * Returns the config path a host's `sovrium seed` is given.
 */
const bundleAndExtract = async (ws: Workspace, root: string): Promise<string> => {
  const archivePath = join(ws.dir, 'bundle.tar.gz')
  const bundled = await captureCliCommand('bundle', [ws.configPath, '--output', archivePath])
  expect(bundled.exitCode).toBe(0)
  const archive = new Bun.Archive(await readFile(archivePath))
  for (const [path, file] of await archive.files()) {
    const target = join(root, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, new Uint8Array(await file.arrayBuffer()))
  }
  return join(root, 'project', 'app.json')
}

test.describe('US-CLI-COMMANDS-SEED: `sovrium seed` Command Surface', () => {
  test(
    'CLI-COMMANDS-SEED-001: seeds an empty table and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app with two tables and a seed file for each
      const ws = await makeWorkspace(bothTables)
      try {
        // WHEN: seed runs against the config
        const { stdout, exitCode } = await captureCliCommand('seed', [ws.configPath], {
          env: ws.env,
        })

        // THEN: it exits 0 and the rows are actually in the database
        expect(exitCode).toBe(0)
        expect(await countRows(ws, 'companies')).toBe(2)
        expect(await countRows(ws, 'contacts')).toBe(1)

        // AND: it reports what it wrote, per table, so an operator reading a
        // systemd journal can tell a real seed from a silent no-op
        expect(stdout).toContain('companies')
        expect(stdout).toContain('contacts')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-002: a missing config file exits 1 naming the path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a workspace whose config path does not exist
      const ws = await makeWorkspace(bothTables)
      const missing = join(ws.dir, 'does-not-exist.yaml')
      try {
        // WHEN: seed is pointed at it
        const { stderr, exitCode } = await captureCliCommand('seed', [missing], { env: ws.env })

        // THEN: it exits 1 and the message names the path the operator typed
        expect(exitCode).toBe(1)
        expect(stderr).toContain('does-not-exist.yaml')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-003: a missing seed directory exits 1 naming the resolved path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a valid config with no seed/ directory at all
      const ws = await makeWorkspace({})
      await rm(ws.seedDir, { recursive: true, force: true })
      try {
        // WHEN: seed runs with an explicit --dir that does not exist
        const absent = join(ws.dir, 'not-a-seed-dir')
        const { stderr, exitCode } = await captureCliCommand(
          'seed',
          [ws.configPath, '--dir', absent],
          { env: ws.env }
        )

        // THEN: it exits 1 naming the RESOLVED path, not the relative token —
        // "./seed not found" is unactionable when the CWD is a systemd unit's
        expect(exitCode).toBe(1)
        expect(stderr).toContain(absent)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-004: an unrecognised --mode exits 1 and lists the accepted modes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a seedable workspace
      const ws = await makeWorkspace(bothTables)
      try {
        // WHEN: --mode carries a plausible typo for `replace`
        const { stderr, exitCode } = await captureCliCommand(
          'seed',
          [ws.configPath, '--mode', 'replaec'],
          { env: ws.env }
        )

        // THEN: it exits 1 and names every accepted mode. Silently defaulting
        // here would run `if-empty` when the operator meant `replace`, and the
        // nightly reset would report success while refreshing nothing.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('replaec')
        expect(stderr).toContain('if-empty')
        expect(stderr).toContain('upsert')
        expect(stderr).toContain('replace')

        // AND: nothing was written on the way to the refusal
        expect(await countRows(ws, 'companies')).toBe(0)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-005: --table is repeatable and restricts the run to those tables',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: seed files for both tables
      const ws = await makeWorkspace(bothTables)
      try {
        // WHEN: only `companies` is requested
        const single = await captureCliCommand('seed', [ws.configPath, '--table', 'companies'], {
          env: ws.env,
        })

        // THEN: companies is populated and contacts is untouched
        expect(single.exitCode).toBe(0)
        expect(await countRows(ws, 'companies')).toBe(2)
        expect(await countRows(ws, 'contacts')).toBe(0)

        // WHEN: the flag is repeated for both tables
        const both = await captureCliCommand(
          'seed',
          [ws.configPath, '--table', 'companies', '--table', 'contacts'],
          { env: ws.env }
        )

        // THEN: the SECOND occurrence is honoured too. A reader that takes only
        // the first match would silently ignore it and leave contacts empty,
        // with a green exit code either way — which is why this asserts the row
        // count rather than the exit code alone.
        expect(both.exitCode).toBe(0)
        expect(await countRows(ws, 'contacts')).toBe(1)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-006: --table naming a table with no seed file exits 1 and lists what exists',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: only companies.yaml is present
      const ws = await makeWorkspace({ 'companies.yaml': COMPANIES_SEED })
      try {
        // WHEN: a table with no seed file is requested
        const { stderr, exitCode } = await captureCliCommand(
          'seed',
          [ws.configPath, '--table', 'contacts'],
          { env: ws.env }
        )

        // THEN: it exits 1 rather than succeeding with nothing done. Exit 0 on
        // an empty selection is the failure mode that makes a broken nightly
        // reset invisible for weeks.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('contacts')
        expect(stderr).toContain('companies')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-007: --dry-run reports the plan and writes no rows',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a seedable workspace
      const ws = await makeWorkspace(bothTables)
      try {
        // WHEN: seed runs with --dry-run
        const { stdout, exitCode } = await captureCliCommand('seed', [ws.configPath, '--dry-run'], {
          env: ws.env,
        })

        // THEN: it exits 0 and reports the counts it WOULD write
        expect(exitCode).toBe(0)
        expect(stdout).toContain('companies')
        expect(stdout).toMatch(/2/)

        // AND: the tables are still empty. The tables must EXIST — a dry run
        // still migrates, so this also proves the report was produced against
        // the real schema rather than by reading files alone.
        expect(await countRows(ws, 'companies')).toBe(0)
        expect(await countRows(ws, 'contacts')).toBe(0)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-020: --dry-run given a value still reports the plan and writes no rows',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a workspace whose seed files hold two companies and their contacts
      const ws = await makeWorkspace(bothTables)
      try {
        for (const asked of ['--dry-run=true', '--dry-run=false']) {
          // WHEN: seed runs with --dry-run given a value
          const { stdout, stderr, exitCode } = await captureCliCommand(
            'seed',
            [ws.configPath, asked],
            { env: ws.env }
          )

          // THEN: the tables exist and are still empty
          expect(await countRows(ws, 'companies'), asked).toBe(0)
          expect(await countRows(ws, 'contacts'), asked).toBe(0)

          // THEN: it reported the plan, as the bare flag does
          expect(stdout, `${asked}: ${stderr}`).toContain('companies: would create 2 records')
          expect(exitCode, `${asked}: ${stderr}`).toBe(0)
        }
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-008: seed appears in the help text with its flags',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN/WHEN: the global help is printed
      const { stdout, exitCode } = await captureCliCommand('--help', [])

      // THEN: the command and each of its flags are discoverable. An
      // undocumented flag on a permanent public CLI surface is a flag nobody
      // uses and nobody can remove.
      expect(exitCode).toBe(0)
      expect(stdout).toContain('sovrium seed')
      expect(stdout).toContain('--mode')
      expect(stdout).toContain('--dry-run')
      expect(stdout).toContain('--table')
    }
  )

  test(
    'CLI-COMMANDS-SEED-009: value-carrying flags parse as flags, not as the positional config',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a seedable workspace
      const ws = await makeWorkspace(bothTables)
      try {
        // WHEN: a flag precedes the positional config path
        const { stderr, exitCode } = await captureCliCommand(
          'seed',
          ['--mode', 'upsert', '--dir', ws.seedDir, ws.configPath],
          { env: ws.env }
        )

        // THEN: the run succeeds. `parseArgs` derives the config from
        // `nonFlagArgs[1]`, so a flag missing from FLAG_VALUE_OPTIONS leaves
        // its value in the positional stream and the CLI reports
        // "file not found: upsert" — and `findUnknownFlag` rejects a flag
        // missing from KNOWN_VALUE_FLAGS outright. Both are silent-adjacent
        // failures that look like a user error.
        expect(stderr).not.toContain('Unknown flag')
        expect(stderr).not.toContain('upsert')
        expect(exitCode).toBe(0)
        expect(await countRows(ws, 'companies')).toBe(2)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-010: seeds a fresh database, migrating it first, with no server running',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a workspace whose database file has never been created — no `sovrium
      // start` has ever run against it. This is the state a scheduled reset starts
      // from once the database file is removed.
      const ws = await makeWorkspace(bothTables)
      await rm(join(ws.dir, '.sovrium', 'database.db'), { force: true })
      try {
        // WHEN: seed runs as the very first thing to touch the database
        const { exitCode } = await captureCliCommand('seed', [ws.configPath], { env: ws.env })

        // THEN: it ran both migration steps itself and the rows landed
        expect(exitCode).toBe(0)
        expect(await countRows(ws, 'companies')).toBe(2)

        // AND: the app's own tables exist because `initializeSchema` ran, not
        // merely the system tables `runMigrations` creates
        const columns = await ws.db.executeQuery(`PRAGMA table_info(contacts)`)
        expect(columns.rows.map((row) => row.name)).toContain('company')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-011: no --config discovers a non-YAML candidate (app.ts)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a workspace whose config is `app.ts`, not `app.yaml`
      const ws = await makeWorkspace(bothTables)
      try {
        await useTypeScriptConfig(ws)

        // WHEN: seed runs from that directory with no positional config
        const { stdout, stderr, exitCode } = await captureCliCommand('seed', [], {
          cwd: ws.dir,
          env: ws.env,
        })

        // THEN: it resolved `app.ts` and actually wrote the rows. Asserting the
        // row counts rather than the exit code is what separates "discovered the
        // config" from "exited 0 having found nothing to do".
        expect(exitCode).toBe(0)
        expect(await countRows(ws, 'companies')).toBe(2)
        expect(await countRows(ws, 'contacts')).toBe(1)

        // AND: it did not look for `./app.yaml` alone
        expect(stderr).not.toContain('app.yaml')
        expect(stdout).toContain('companies')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-012: seeding the config of an extracted bundle reads the bundle seed/ by default, and an explicit --dir still wins',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an app with a seed file per table, bundled and unpacked the way a
      // host unpacks it — the seed files land in <root>/seed/, beside project/
      const ws = await makeWorkspace(bothTables)
      const other = await makeWorkspace({})
      try {
        const root = join(ws.dir, 'rev-1')
        const configPath = await bundleAndExtract(ws, root)
        expect(await readFile(join(root, 'seed', 'companies.yaml'), 'utf-8')).toBe(COMPANIES_SEED)

        // WHEN: the host seeds that config, naming no --dir
        const { stdout, stderr, exitCode } = await captureCliCommand('seed', [configPath], {
          env: ws.env,
        })

        // THEN: it read the bundle's seed/ and wrote every row
        expect(stderr).not.toContain('seed directory not found')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('companies')
        expect(await countRows(ws, 'companies')).toBe(2)
        expect(await countRows(ws, 'contacts')).toBe(1)

        // WHEN: the same config is seeded into another database with an explicit
        // --dir holding a single, different company
        const altSeed = join(other.dir, 'staging-seed')
        await mkdir(altSeed)
        await writeFile(
          join(altSeed, 'companies.yaml'),
          `records:\n  - key: initech\n    fields:\n      name: Initech\n      tier: Starter\n`,
          'utf-8'
        )
        const pointed = await captureCliCommand(
          'seed',
          [configPath, '--dir', altSeed, '--table', 'companies'],
          { env: other.env }
        )

        // THEN: --dir wins over the bundle's seed/ — only Initech is written
        expect(pointed.exitCode).toBe(0)
        const names = await other.db.executeQuery('SELECT name FROM companies ORDER BY name')
        expect(names.rows.map((row) => row.name)).toEqual(['Initech'])
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
        await rm(other.dir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // The request and report files — how a hosting machine drives the command.
  // ==========================================================================

  test(
    'CLI-COMMANDS-SEED-013: --report writes the per-table report as JSON, with the lines the command prints',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app with two tables and a seed file for each
      const ws = await makeWorkspace(bothTables)
      const reportPath = join(ws.dir, 'report.json')
      try {
        // WHEN: seed runs with a report file
        const first = await captureCliCommand('seed', [ws.configPath, '--report', reportPath], {
          env: ws.env,
        })

        // THEN: it seeds, and the file holds the mode, one entry per table and the printed lines
        expect(first.exitCode).toBe(0)
        const seeded = JSON.parse(await readFile(reportPath, 'utf-8'))
        expect(seeded).toEqual({
          mode: 'if-empty',
          dryRun: false,
          tables: [
            { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
            { table: 'contacts', outcome: 'seeded', created: 1, updated: 0 },
          ],
          lines: ['companies: created 2 records', 'contacts: created 1 records'],
        })
        for (const line of seeded.lines as string[]) expect(first.stdout).toContain(line)

        // WHEN: it runs again on the tables it just filled
        const again = await captureCliCommand('seed', [ws.configPath, '--report', reportPath], {
          env: ws.env,
        })

        // THEN: the report says each table was skipped, with the rows it already held
        expect(again.exitCode).toBe(0)
        const skipped = JSON.parse(await readFile(reportPath, 'utf-8'))
        expect(skipped.tables).toEqual([
          { table: 'companies', outcome: 'skipped', created: 0, updated: 0, present: 2 },
          { table: 'contacts', outcome: 'skipped', created: 0, updated: 0, present: 1 },
        ])
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-014: --request takes the mode, the tables and the dry run from the file instead of the flags',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app with two tables, and a request to preview the companies table only
      const ws = await makeWorkspace(bothTables)
      const requestPath = join(ws.dir, 'request.json')
      const reportPath = join(ws.dir, 'report.json')
      await writeFile(
        requestPath,
        JSON.stringify({ mode: 'if-empty', tables: ['companies'], dryRun: true }),
        'utf-8'
      )
      try {
        // WHEN: seed runs on that request
        const preview = await captureCliCommand(
          'seed',
          [ws.configPath, '--request', requestPath, '--report', reportPath],
          { env: ws.env }
        )

        // THEN: it reports the plan for companies alone, and writes nothing
        expect(preview.exitCode).toBe(0)
        const planned = JSON.parse(await readFile(reportPath, 'utf-8'))
        expect(planned.dryRun).toBe(true)
        expect(planned.tables).toEqual([
          { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
        ])
        expect(await countRows(ws, 'companies')).toBe(0)

        // WHEN: the request asks for the real run
        await writeFile(
          requestPath,
          JSON.stringify({ mode: 'if-empty', tables: ['companies'] }),
          'utf-8'
        )
        const run = await captureCliCommand('seed', [ws.configPath, '--request', requestPath], {
          env: ws.env,
        })

        // THEN: companies is seeded, and contacts is left alone
        expect(run.exitCode).toBe(0)
        expect(await countRows(ws, 'companies')).toBe(2)
        expect(await countRows(ws, 'contacts')).toBe(0)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-015: a refused run still writes --report, holding the refusal as error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app with seed files for companies and contacts only
      const ws = await makeWorkspace(bothTables)
      const reportPath = join(ws.dir, 'report.json')
      try {
        // WHEN: seed is asked for a table no seed file covers
        const refused = await captureCliCommand(
          'seed',
          [ws.configPath, '--table', 'invoices', '--report', reportPath],
          { env: ws.env }
        )

        // THEN: it exits 1, and the report file holds the refusal it printed
        expect(refused.exitCode).toBe(1)
        const report = JSON.parse(await readFile(reportPath, 'utf-8'))
        expect(report.error).toContain('invoices')
        expect(refused.stderr).toContain(report.error)

        // AND: nothing was written
        expect(await countRows(ws, 'companies')).toBe(0)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-COMMANDS-SEED-016: an upsert record leaving empty the table's only unique field is refused by the dry run and the real run alike, naming the file, the record, the field and the mergeOn fix",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: `proposals` declares one unique field, `code`, and its seed file
      // no mergeOn, so upsert matches on `code`; the record p1 leaves it empty
      const ws = await makeWorkspace({
        'proposals.yaml': `records:
  - key: p1
    fields:
      title: First proposal
`,
      })
      await writeFile(
        ws.configPath,
        `name: seed-upsert-key-test
tables:
  - id: 1
    name: proposals
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true
      - id: 2
        name: code
        type: single-line-text
        unique: true
`,
        'utf-8'
      )
      const reportPath = join(ws.dir, 'report.json')
      try {
        // WHEN: the dry run, then the real run with --report, in upsert mode
        const dryRun = await captureCliCommand(
          'seed',
          [ws.configPath, '--mode', 'upsert', '--dry-run'],
          { env: ws.env }
        )
        const run = await captureCliCommand(
          'seed',
          [ws.configPath, '--mode', 'upsert', '--report', reportPath],
          { env: ws.env }
        )

        // THEN: both exit 1 before any write, and each message names the file,
        // the record key, the field upsert matches on and the declaration that
        // fixes it, rather than a bare "Batch validation failed"
        for (const result of [dryRun, run]) {
          expect(result.exitCode, result.stdout + result.stderr).toBe(1)
          expect(result.stderr).toContain('proposals.yaml')
          expect(result.stderr).toContain('p1')
          expect(result.stderr).toContain('code')
          expect(result.stderr).toContain('mergeOn')
        }
        expect(dryRun.stdout).not.toContain('would write')
        expect(await countRows(ws, 'proposals')).toBe(0)

        // AND: the report holds the same refusal the run printed
        const report = JSON.parse(await readFile(reportPath, 'utf-8'))
        expect(report.error).toContain('p1')
        expect(report.error).toContain('code')
        expect(run.stderr).toContain(report.error)

        // GIVEN: the record now fills its code
        await writeFile(
          join(ws.seedDir, 'proposals.yaml'),
          `records:
  - key: p1
    fields:
      title: First proposal
      code: p1
`,
          'utf-8'
        )

        // WHEN: upsert runs again
        const filled = await captureCliCommand('seed', [ws.configPath, '--mode', 'upsert'], {
          env: ws.env,
        })

        // THEN: the table seeds, so the refusal was about the empty key alone
        expect(filled.exitCode, filled.stdout + filled.stderr).toBe(0)
        expect(await countRows(ws, 'proposals')).toBe(1)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-017: an upsert that would change a stored signature refuses that record, keeps the signature and exits non-zero',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a quotes app whose Q-018 already holds Hélène Lefort's signature, seeded once
      const ws = await makeWorkspace({ 'quotes.yaml': quotesSeed('signatures/q-018-lefort.png') })
      await writeFile(ws.configPath, SIGNED_QUOTES_CONFIG, 'utf-8')
      try {
        const first = await captureCliCommand('seed', [ws.configPath, '--mode', 'upsert'], {
          env: ws.env,
        })
        expect(first.exitCode).toBe(0)

        // WHEN: the seed file now carries another signature for the same quote, and runs again
        await writeFile(
          join(ws.seedDir, 'quotes.yaml'),
          quotesSeed('signatures/q-018-someone-else.png'),
          'utf-8'
        )
        const second = await captureCliCommand('seed', [ws.configPath, '--mode', 'upsert'], {
          env: ws.env,
        })

        // THEN: the run is refused, naming the field
        expect(second.exitCode).not.toBe(0)
        expect(second.stderr).toContain('client_signature')

        // THEN: the stored signature is still the first one
        const stored = await ws.db.executeQuery(
          "SELECT client_signature FROM quotes WHERE reference = 'Q-018'"
        )
        expect(String(stored.rows[0]?.client_signature)).toContain('q-018-lefort.png')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-018: a rich-text value seeded from a file is stored cleaned, as the records API stores it, while a plain text value is stored as typed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a newsletter's welcome article, whose seeded body carries a class,
      // an event attribute and a script beside its formatting
      const ws = await makeWorkspace({ 'articles.yaml': ARTICLES_SEED })
      await writeFile(ws.configPath, ARTICLES_CONFIG, 'utf-8')
      try {
        // WHEN: the operator seeds it
        const { stderr, exitCode } = await captureCliCommand('seed', [ws.configPath], {
          env: ws.env,
        })
        expect(exitCode, stderr).toBe(0)

        const stored = await ws.db.executeQuery(
          "SELECT headline, body FROM articles WHERE slug = 'welcome'"
        )

        // THEN (control): the plain headline is stored byte for byte
        expect(stored.rows[0]?.headline).toBe('<b>Kept as typed</b>')

        // AND: the body is stored cleaned: its formatting kept, nothing else
        expect(stored.rows[0]?.body).toBe('<p>Welcome <strong>aboard</strong>.</p>')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SEED-019: a record refused mid-table leaves that table empty, keeps the tables written before it, and names the file and the key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: two companies, then three contacts whose third repeats the first
      // one's unique name. contacts depends on companies, so companies is written first.
      const ws = await makeWorkspace({
        'companies.yaml': COMPANIES_SEED,
        'contacts.yaml': `records:
  - key: alice
    fields:
      name: Alice Okonjo
      company: '@companies.acme'
  - key: bruno
    fields:
      name: Bruno Lefebvre
      company: '@companies.globex'
  - key: alice-again
    fields:
      name: Alice Okonjo
      company: '@companies.globex'
`,
      })
      try {
        // WHEN: the operator seeds the app in the default mode
        const { stdout, stderr, exitCode } = await captureCliCommand('seed', [ws.configPath], {
          env: ws.env,
        })

        // THEN: the run is refused, naming the seed file and the refused record's key
        expect(exitCode, stdout + stderr).toBe(1)
        expect(stderr).toContain('contacts.yaml (key "alice-again")')

        // THEN: none of the contacts remain, not even the two written before the refused one
        expect(await countRows(ws, 'contacts')).toBe(0)

        // THEN (control): the table written before the failing one keeps its records
        expect(await countRows(ws, 'companies')).toBe(2)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test verifying the command surface works together.
  // Generated from the 20 @spec tests above — see those for exhaustive criteria.
  // ==========================================================================

  test(
    'CLI-COMMANDS-SEED-REGRESSION: operator can drive the full sovrium seed command surface',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)

      const workspaces: Workspace[] = []
      const track = async (files: Readonly<Record<string, string>>): Promise<Workspace> => {
        const ws = await makeWorkspace(files)
        workspaces.push(ws)
        return ws
      }

      try {
        await test.step('CLI-COMMANDS-SEED-008: seed is discoverable in the help text', async () => {
          const { stdout, exitCode } = await captureCliCommand('--help', [])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('sovrium seed')
          expect(stdout).toContain('--mode')
          expect(stdout).toContain('--dry-run')
          expect(stdout).toContain('--table')
        })

        const ws = await track(bothTables)

        await test.step('CLI-COMMANDS-SEED-007: --dry-run reports the plan and writes nothing', async () => {
          const { stdout, exitCode } = await captureCliCommand(
            'seed',
            [ws.configPath, '--dry-run'],
            { env: ws.env }
          )
          expect(exitCode).toBe(0)
          expect(stdout).toContain('companies')
          expect(await countRows(ws, 'companies')).toBe(0)
        })

        await test.step('CLI-COMMANDS-SEED-020: --dry-run given a value reports the plan and writes nothing', async () => {
          for (const asked of ['--dry-run=true', '--dry-run=false']) {
            const { stdout, stderr, exitCode } = await captureCliCommand(
              'seed',
              [ws.configPath, asked],
              { env: ws.env }
            )
            expect(await countRows(ws, 'companies'), asked).toBe(0)
            expect(await countRows(ws, 'contacts'), asked).toBe(0)
            expect(stdout, `${asked}: ${stderr}`).toContain('companies: would create 2 records')
            expect(exitCode, `${asked}: ${stderr}`).toBe(0)
          }
        })

        await test.step('CLI-COMMANDS-SEED-010: a fresh database is migrated before writing', async () => {
          const columns = await ws.db.executeQuery(`PRAGMA table_info(contacts)`)
          expect(columns.rows.map((row) => row.name)).toContain('company')
        })

        await test.step('CLI-COMMANDS-SEED-001: seeding an empty app writes every table', async () => {
          const { stdout, exitCode } = await captureCliCommand('seed', [ws.configPath], {
            env: ws.env,
          })
          expect(exitCode).toBe(0)
          expect(stdout).toContain('companies')
          expect(await countRows(ws, 'companies')).toBe(2)
          expect(await countRows(ws, 'contacts')).toBe(1)
        })

        await test.step('CLI-COMMANDS-SEED-009: flags before the positional config still parse', async () => {
          const fresh = await track(bothTables)
          const { stderr, exitCode } = await captureCliCommand(
            'seed',
            ['--mode', 'upsert', '--dir', fresh.seedDir, fresh.configPath],
            { env: fresh.env }
          )
          expect(stderr).not.toContain('Unknown flag')
          expect(exitCode).toBe(0)
          expect(await countRows(fresh, 'companies')).toBe(2)
        })

        await test.step('CLI-COMMANDS-SEED-005: --table is repeatable and scopes the run', async () => {
          const scoped = await track(bothTables)
          expect(
            (
              await captureCliCommand('seed', [scoped.configPath, '--table', 'companies'], {
                env: scoped.env,
              })
            ).exitCode
          ).toBe(0)
          expect(await countRows(scoped, 'companies')).toBe(2)
          expect(await countRows(scoped, 'contacts')).toBe(0)

          expect(
            (
              await captureCliCommand(
                'seed',
                [scoped.configPath, '--table', 'companies', '--table', 'contacts'],
                { env: scoped.env }
              )
            ).exitCode
          ).toBe(0)
          expect(await countRows(scoped, 'contacts')).toBe(1)
        })

        await test.step('CLI-COMMANDS-SEED-002: a missing config exits 1 naming the path', async () => {
          const missing = join(ws.dir, 'does-not-exist.yaml')
          const { stderr, exitCode } = await captureCliCommand('seed', [missing], { env: ws.env })
          expect(exitCode).toBe(1)
          expect(stderr).toContain('does-not-exist.yaml')
        })

        await test.step('CLI-COMMANDS-SEED-003: a missing --dir exits 1 naming the resolved path', async () => {
          const absent = join(ws.dir, 'not-a-seed-dir')
          const { stderr, exitCode } = await captureCliCommand(
            'seed',
            [ws.configPath, '--dir', absent],
            { env: ws.env }
          )
          expect(exitCode).toBe(1)
          expect(stderr).toContain(absent)
        })

        await test.step('CLI-COMMANDS-SEED-004: an unrecognised --mode exits 1 listing the modes', async () => {
          const { stderr, exitCode } = await captureCliCommand(
            'seed',
            [ws.configPath, '--mode', 'replaec'],
            { env: ws.env }
          )
          expect(exitCode).toBe(1)
          expect(stderr).toContain('if-empty')
          expect(stderr).toContain('replace')
        })

        await test.step('CLI-COMMANDS-SEED-011: no --config discovers app.ts', async () => {
          const tsWs = await track(bothTables)
          await useTypeScriptConfig(tsWs)
          const { exitCode } = await captureCliCommand('seed', [], {
            cwd: tsWs.dir,
            env: tsWs.env,
          })
          expect(exitCode).toBe(0)
          expect(await countRows(tsWs, 'companies')).toBe(2)
        })

        await test.step('CLI-COMMANDS-SEED-012: an extracted bundle seeds from its own seed/', async () => {
          const bundled = await track(bothTables)
          const configPath = await bundleAndExtract(bundled, join(bundled.dir, 'rev-1'))
          const { exitCode } = await captureCliCommand('seed', [configPath], { env: bundled.env })
          expect(exitCode).toBe(0)
          expect(await countRows(bundled, 'companies')).toBe(2)
          expect(await countRows(bundled, 'contacts')).toBe(1)
        })

        await test.step('CLI-COMMANDS-SEED-006: --table with no seed file exits 1', async () => {
          const partial = await track({ 'companies.yaml': COMPANIES_SEED })
          const { stderr, exitCode } = await captureCliCommand(
            'seed',
            [partial.configPath, '--table', 'contacts'],
            { env: partial.env }
          )
          expect(exitCode).toBe(1)
          expect(stderr).toContain('contacts')
        })

        const handed = await track(bothTables)
        const requestPath = join(handed.dir, 'request.json')
        const reportPath = join(handed.dir, 'report.json')

        await test.step('CLI-COMMANDS-SEED-014: a dry-run request reports and writes nothing', async () => {
          await writeFile(requestPath, JSON.stringify({ mode: 'if-empty', dryRun: true }), 'utf-8')
          const preview = await captureCliCommand(
            'seed',
            [handed.configPath, '--request', requestPath, '--report', reportPath],
            { env: handed.env }
          )
          expect(preview.exitCode).toBe(0)
          expect(JSON.parse(await readFile(reportPath, 'utf-8')).dryRun).toBe(true)
          expect(await countRows(handed, 'companies')).toBe(0)
        })

        await test.step('CLI-COMMANDS-SEED-013: a real request writes the per-table report', async () => {
          await writeFile(requestPath, JSON.stringify({ mode: 'if-empty' }), 'utf-8')
          const run = await captureCliCommand(
            'seed',
            [handed.configPath, '--request', requestPath, '--report', reportPath],
            { env: handed.env }
          )
          expect(run.exitCode).toBe(0)
          const report = JSON.parse(await readFile(reportPath, 'utf-8'))
          expect(report.tables).toEqual([
            { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
            { table: 'contacts', outcome: 'seeded', created: 1, updated: 0 },
          ])
          expect(report.lines).toContain('companies: created 2 records')
        })

        await test.step('CLI-COMMANDS-SEED-015: a refused request leaves its refusal in the report', async () => {
          await writeFile(
            requestPath,
            JSON.stringify({ mode: 'if-empty', tables: ['invoices'] }),
            'utf-8'
          )
          const refused = await captureCliCommand(
            'seed',
            [handed.configPath, '--request', requestPath, '--report', reportPath],
            { env: handed.env }
          )
          expect(refused.exitCode).toBe(1)
          expect(JSON.parse(await readFile(reportPath, 'utf-8')).error).toContain('invoices')
        })

        await test.step('CLI-COMMANDS-SEED-016: an upsert record leaving its merge key empty is refused, dry run included', async () => {
          const keyless = await track({
            'proposals.yaml': `records:
  - key: p1
    fields:
      title: First proposal
`,
          })
          await writeFile(
            keyless.configPath,
            `name: seed-upsert-key-test
tables:
  - id: 1
    name: proposals
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true
      - id: 2
        name: code
        type: single-line-text
        unique: true
`,
            'utf-8'
          )
          const keylessReport = join(keyless.dir, 'report.json')
          const dryRun = await captureCliCommand(
            'seed',
            [keyless.configPath, '--mode', 'upsert', '--dry-run'],
            { env: keyless.env }
          )
          const run = await captureCliCommand(
            'seed',
            [keyless.configPath, '--mode', 'upsert', '--report', keylessReport],
            { env: keyless.env }
          )
          for (const result of [dryRun, run]) {
            expect(result.exitCode, result.stdout + result.stderr).toBe(1)
            expect(result.stderr).toContain('proposals.yaml')
            expect(result.stderr).toContain('p1')
            expect(result.stderr).toContain('code')
            expect(result.stderr).toContain('mergeOn')
          }
          expect(await countRows(keyless, 'proposals')).toBe(0)
          const report = JSON.parse(await readFile(keylessReport, 'utf-8'))
          expect(run.stderr).toContain(report.error)
          await writeFile(
            join(keyless.seedDir, 'proposals.yaml'),
            `records:
  - key: p1
    fields:
      title: First proposal
      code: p1
`,
            'utf-8'
          )
          const filled = await captureCliCommand('seed', [keyless.configPath, '--mode', 'upsert'], {
            env: keyless.env,
          })
          expect(filled.exitCode, filled.stdout + filled.stderr).toBe(0)
          expect(await countRows(keyless, 'proposals')).toBe(1)
        })

        await test.step('CLI-COMMANDS-SEED-017: an upsert changing a stored signature is refused and keeps it', async () => {
          const signed = await track({ 'quotes.yaml': quotesSeed('signatures/q-018-lefort.png') })
          await writeFile(signed.configPath, SIGNED_QUOTES_CONFIG, 'utf-8')
          const first = await captureCliCommand('seed', [signed.configPath, '--mode', 'upsert'], {
            env: signed.env,
          })
          expect(first.exitCode, first.stdout + first.stderr).toBe(0)
          await writeFile(
            join(signed.seedDir, 'quotes.yaml'),
            quotesSeed('signatures/q-018-someone-else.png'),
            'utf-8'
          )
          const second = await captureCliCommand('seed', [signed.configPath, '--mode', 'upsert'], {
            env: signed.env,
          })
          expect(second.exitCode).not.toBe(0)
          expect(second.stderr).toContain('client_signature')
          const stored = await signed.db.executeQuery(
            "SELECT client_signature FROM quotes WHERE reference = 'Q-018'"
          )
          expect(String(stored.rows[0]?.client_signature)).toContain('q-018-lefort.png')
        })

        await test.step('CLI-COMMANDS-SEED-018: a seeded rich-text value is stored cleaned, a plain text value as typed', async () => {
          const articles = await track({ 'articles.yaml': ARTICLES_SEED })
          await writeFile(articles.configPath, ARTICLES_CONFIG, 'utf-8')
          const { stderr, exitCode } = await captureCliCommand('seed', [articles.configPath], {
            env: articles.env,
          })
          expect(exitCode, stderr).toBe(0)
          const stored = await articles.db.executeQuery(
            "SELECT headline, body FROM articles WHERE slug = 'welcome'"
          )
          expect(stored.rows[0]?.headline).toBe('<b>Kept as typed</b>')
          expect(stored.rows[0]?.body).toBe('<p>Welcome <strong>aboard</strong>.</p>')
        })

        await test.step('CLI-COMMANDS-SEED-019: a record refused mid-table leaves that table empty and keeps the tables before it', async () => {
          const refused = await track({
            'companies.yaml': COMPANIES_SEED,
            'contacts.yaml': `records:
  - key: alice
    fields:
      name: Alice Okonjo
      company: '@companies.acme'
  - key: alice-again
    fields:
      name: Alice Okonjo
      company: '@companies.globex'
`,
          })
          const { stdout, stderr, exitCode } = await captureCliCommand(
            'seed',
            [refused.configPath],
            { env: refused.env }
          )
          expect(exitCode, stdout + stderr).toBe(1)
          expect(stderr).toContain('contacts.yaml (key "alice-again")')
          expect(await countRows(refused, 'contacts')).toBe(0)
          expect(await countRows(refused, 'companies')).toBe(2)
        })
      } finally {
        await Promise.all(workspaces.map((ws) => rm(ws.dir, { recursive: true, force: true })))
      }
    }
  )
})
