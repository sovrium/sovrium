/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium usage`
 *
 * User Story: US-CLI-COMMANDS-USAGE
 * Source: docs/user-stories/as-developer/cli/commands/usage.md
 *
 * Scenario: a small bookbinding workshop runs its order book on Sovrium, on
 * the embedded SQLite with its uploads on disk, and its host bills by what an
 * app holds. `sovrium usage` answers how many bytes the install holds — its
 * database and its stored files — reading the same config, `DATABASE_URL` and
 * data directory a `sovrium start` would, and changing nothing. It is also the
 * command the host's one-shot usage unit runs as the app, for
 * `instance/usage` (`specs/automations/actions/instance/unit-control.spec.ts`).
 *
 * Every figure below is compared with bytes the spec wrote or measured itself
 * on disk, so a command that reported a constant, the database alone, or the
 * files of another directory fails.
 */

const APP_YAML = [
  'name: atelier-reliure',
  'tables:',
  '  - id: 1',
  '    name: commandes',
  '    fields:',
  '      - id: 1',
  '        name: client',
  '        type: single-line-text',
  '',
].join('\n')

interface Workshop {
  readonly scratch: string
  readonly configPath: string
  readonly dataDir: string
}

/** The workshop's project directory and an empty data directory beside it. */
async function writeWorkshop(): Promise<Workshop> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-usage-'))
  const dataDir = join(scratch, 'data')
  await mkdir(dataDir, { recursive: true })
  const configPath = join(scratch, 'app.yaml')
  await writeFile(configPath, APP_YAML)
  return { scratch, configPath, dataDir }
}

/** SQLite in the data directory, uploads on disk under it: the zero-config install a plain `sovrium start` makes. */
const sqliteLocalEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: '',
  STORAGE_PROVIDER: '',
  STORAGE_LOCAL_DIRECTORY: '',
})

/**
 * PostgreSQL with the uploads still on disk. Local storage beside PostgreSQL
 * names its directory, as `sovrium start` requires: with no storage variable a
 * PostgreSQL install stores its files in the database.
 */
const postgresLocalEnv = (dataDir: string, databaseUrl: string): Record<string, string> => ({
  ...sqliteLocalEnv(dataDir),
  DATABASE_URL: databaseUrl,
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIRECTORY: join(dataDir, 'storage'),
})

/**
 * A PostgreSQL stand-in that completes the handshake — declines TLS, accepts
 * the login, says it is ready — and never answers a query.
 */
async function startStalledPostgres(): Promise<{
  readonly port: number
  readonly close: () => Promise<void>
}> {
  const held: Socket[] = []
  const server = createServer((socket) => {
    held.push(socket)
    let greeted = false
    socket.on('data', (chunk: Buffer) => {
      if (greeted) return
      if (chunk.length >= 8 && chunk.readInt32BE(4) === 80_877_103) {
        socket.write('N')
        return
      }
      greeted = true
      socket.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    port: typeof address === 'object' && address !== null ? address.port : 0,
    close: async () => {
      for (const socket of held) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** What `--json` and `--report` carry. */
interface UsageReport {
  readonly database?: string
  readonly databaseBytes?: number | null
  readonly storage?: string
  readonly filesBytes?: number | null
  readonly measuredAt?: string
  readonly unmeasured?: readonly { readonly figure?: string; readonly reason?: string }[]
}

const sizeOf = async (path: string): Promise<number> => (await stat(path)).size

test.describe('US-CLI-COMMANDS-USAGE: sovrium usage', () => {
  test(
    'CLI-COMMANDS-USAGE-001: on SQLite with local storage, usage --json answers the database file with its write-ahead log and every stored file, follows no link out of the storage directory, and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const workshop = await writeWorkshop()
      try {
        // GIVEN: the workshop's install — a 20 KiB database with 3 100 bytes
        // of write-ahead log not yet checkpointed, two uploads in nested
        // folders, and a link in the uploads pointing at a 1 MiB file outside
        await writeFile(join(workshop.dataDir, 'database.db'), Buffer.alloc(20_480, 1))
        await writeFile(join(workshop.dataDir, 'database.db-wal'), Buffer.alloc(3100, 2))
        await mkdir(join(workshop.dataDir, 'storage', 'devis', '2026'), { recursive: true })
        await writeFile(
          join(workshop.dataDir, 'storage', 'devis', '2026', 'devis-carnet-cuir.pdf'),
          Buffer.alloc(6400, 3)
        )
        await writeFile(
          join(workshop.dataDir, 'storage', 'logo-atelier.webp'),
          Buffer.alloc(900, 4)
        )
        const outside = join(workshop.scratch, 'archives-personnelles.tar')
        await writeFile(outside, Buffer.alloc(1_048_576, 5))
        await symlink(outside, join(workshop.dataDir, 'storage', 'raccourci-archives.tar'))
        const databaseBefore = await readFile(join(workshop.dataDir, 'database.db'))

        // WHEN: the workshop asks what its install holds
        const result = await captureCliCommand('usage', [workshop.configPath, '--json'], {
          env: sqliteLocalEnv(workshop.dataDir),
        })

        // THEN: the command succeeds and answers the bytes on disk — the
        // database and its log added up, the two uploads added up, the linked
        // archive left out because it is not in the storage directory
        expect(result.exitCode, result.stderr).toBe(0)
        const report = JSON.parse(result.stdout) as UsageReport
        expect(report).toMatchObject({
          database: 'sqlite',
          databaseBytes: 20_480 + 3100,
          storage: 'local',
          filesBytes: 6400 + 900,
          unmeasured: [],
        })
        expect(Date.parse(String(report.measuredAt))).not.toBeNaN()

        // AND: nothing was written — the database is the file it was, and no
        // schema was applied to it on the way
        expect(await readFile(join(workshop.dataDir, 'database.db'))).toEqual(databaseBefore)
        expect(await sizeOf(join(workshop.dataDir, 'database.db-wal'))).toBe(3100)
      } finally {
        await rm(workshop.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-USAGE-002: usage --report writes the same figures to the named file and prints no figure of its own',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const workshop = await writeWorkshop()
      try {
        // GIVEN: the workshop's install, a database and one upload
        await writeFile(join(workshop.dataDir, 'database.db'), Buffer.alloc(8192, 1))
        await mkdir(join(workshop.dataDir, 'storage'), { recursive: true })
        await writeFile(
          join(workshop.dataDir, 'storage', 'facture-0107.pdf'),
          Buffer.alloc(1500, 2)
        )
        const reportPath = join(workshop.scratch, 'usage', 'report.json')
        await mkdir(join(workshop.scratch, 'usage'), { recursive: true })

        // WHEN: the usage unit's command line runs: a report file, no terminal
        const result = await captureCliCommand(
          'usage',
          [workshop.configPath, '--report', reportPath],
          { env: sqliteLocalEnv(workshop.dataDir) }
        )

        // THEN: the report holds the figures
        expect(result.exitCode, result.stderr).toBe(0)
        const report = JSON.parse(await readFile(reportPath, 'utf8')) as UsageReport
        expect(report).toMatchObject({
          database: 'sqlite',
          databaseBytes: 8192,
          storage: 'local',
          filesBytes: 1500,
          unmeasured: [],
        })

        // AND: the terminal carries no figure — the report is the answer
        expect(result.stdout).not.toContain('8192')
        expect(result.stdout).not.toContain('1500')
      } finally {
        await rm(workshop.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-USAGE-003: a database that cannot be reached is reported as unmeasured, never as zero, the stored files are still measured, and the command still succeeds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const workshop = await writeWorkshop()
      try {
        // GIVEN: the workshop moved to PostgreSQL, whose server is down, while
        // its uploads stayed on disk
        await mkdir(join(workshop.dataDir, 'storage'), { recursive: true })
        await writeFile(
          join(workshop.dataDir, 'storage', 'bon-de-commande.pdf'),
          Buffer.alloc(2048, 1)
        )

        // WHEN: the workshop asks what its install holds
        const result = await captureCliCommand('usage', [workshop.configPath, '--json'], {
          env: postgresLocalEnv(
            workshop.dataDir,
            'postgresql://atelier:atelier@127.0.0.1:1/atelier'
          ),
          timeout: 60_000,
        })

        // THEN: it succeeds: the database figure is null — not 0, which would
        // read as an empty database — and the reason names the database
        expect(result.exitCode, result.stderr).toBe(0)
        const report = JSON.parse(result.stdout) as UsageReport
        expect(report.database).toBe('postgresql')
        expect(report.databaseBytes).toBeNull()
        expect(report.unmeasured).toEqual([
          { figure: 'databaseBytes', reason: expect.stringMatching(/database|connect|refused/i) },
        ])

        // AND: the files were still measured
        expect(report).toMatchObject({ storage: 'local', filesBytes: 2048 })

        // AND: the reason carries no credential from the connection URL
        expect(result.stdout).not.toContain('atelier:atelier')
      } finally {
        await rm(workshop.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-USAGE-004: with files in an S3 bucket, usage counts every file the storage catalogue records, whatever store its record names, from the sizes Sovrium recorded and without a request to the bucket; an upload still in flight is not counted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const workshop = await writeWorkshop()
      try {
        // GIVEN: the workshop's database, migrated, whose storage catalogue
        // records three files in its S3 bucket, one kept in the database and
        // one written on disk before the move to S3 (records that still name
        // the store they came from), an upload still in flight, and an S3
        // endpoint nobody answers on
        const migrated = await captureCliCommand('migrate', [workshop.configPath], {
          env: sqliteLocalEnv(workshop.dataDir),
        })
        expect(migrated.exitCode, migrated.stderr).toBe(0)
        const database = new Database(join(workshop.dataDir, 'database.db'))
        const rows: readonly (readonly [string, number, string])[] = [
          ['devis/devis-carnet-cuir.pdf', 6400, 's3'],
          ['factures/facture-0107.pdf', 1500, 's3'],
          ['photos/reliure-japonaise.avif', 48_000, 's3'],
          ['archives/bon-de-livraison-2024.pdf', 2048, 'bytea'],
          ['ancien/logo-atelier.webp', 900, 'local'],
          ['devis/devis-en-cours.pdf', 5000, `claim:s3:${crypto.randomUUID()}`],
        ]
        for (const [key, size, provider] of rows) {
          database.run(
            `INSERT INTO system_file_storage_metadata (id, key, filename, mime_type, size, storage_provider, created_at)
             VALUES (?, ?, ?, 'application/octet-stream', ?, ?, ?)`,
            [crypto.randomUUID(), key, key.split('/').at(-1) ?? key, size, provider, Date.now()]
          )
        }
        database.close()

        // WHEN: the workshop asks what its install holds, its bucket unreachable
        const result = await captureCliCommand('usage', [workshop.configPath, '--json'], {
          env: {
            ...sqliteLocalEnv(workshop.dataDir),
            STORAGE_PROVIDER: 's3',
            STORAGE_S3_ENDPOINT: 'http://127.0.0.1:1',
            STORAGE_S3_BUCKET: 'atelier-reliure',
            STORAGE_S3_REGION: 'fr-par',
            STORAGE_S3_ACCESS_KEY_ID: 'atelier-access',
            STORAGE_S3_SECRET_ACCESS_KEY: 'atelier-secret',
          },
          timeout: 60_000,
        })

        // THEN: the five stored files are added up, whatever store their
        // record names; the upload in flight is not a stored file; and nothing
        // was left unmeasured, because the bucket was never asked
        expect(result.exitCode, result.stderr).toBe(0)
        const report = JSON.parse(result.stdout) as UsageReport
        expect(report).toMatchObject({
          storage: 's3',
          filesBytes: 6400 + 1500 + 48_000 + 2048 + 900,
          unmeasured: [],
        })

        // AND: the database is measured from its files, as on any SQLite install
        const onDisk =
          (await sizeOf(join(workshop.dataDir, 'database.db'))) +
          (await sizeOf(join(workshop.dataDir, 'database.db-wal')).catch(() => 0))
        expect(report.databaseBytes).toBe(onDisk)
      } finally {
        await rm(workshop.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-USAGE-005: a database that accepts the connection and never answers is reported as unmeasured and timed out within a bound, and the stored files are still measured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the workshop's PostgreSQL behind a server that completes the
      // handshake — it declines TLS, accepts the login and says it is ready —
      // and then never answers a query: a database that hangs after connecting,
      // which a connection timeout alone does not bound
      const held: Socket[] = []
      const SSL_REQUEST_CODE = 80_877_103
      const stalled = createServer((socket) => {
        held.push(socket)
        let greeted = false
        socket.on('data', (chunk: Buffer) => {
          if (greeted) return // a query: never answered
          if (chunk.length >= 8 && chunk.readInt32BE(4) === SSL_REQUEST_CODE) {
            socket.write('N')
            return
          }
          greeted = true
          // AuthenticationOk ('R', length 8, code 0), then ReadyForQuery ('Z', length 5, idle)
          socket.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]))
        })
      })
      await new Promise<void>((resolve) => stalled.listen(0, '127.0.0.1', resolve))
      const address = stalled.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      const workshop = await writeWorkshop()
      try {
        await mkdir(join(workshop.dataDir, 'storage'), { recursive: true })
        await writeFile(
          join(workshop.dataDir, 'storage', 'bon-de-commande.pdf'),
          Buffer.alloc(2048, 1)
        )

        // WHEN: the workshop asks what its install holds
        const startedAt = Date.now()
        const result = await captureCliCommand('usage', [workshop.configPath, '--json'], {
          env: postgresLocalEnv(
            workshop.dataDir,
            `postgresql://atelier:atelier@127.0.0.1:${String(port)}/atelier`
          ),
          timeout: 45_000,
        })

        // THEN: it answers within a bound instead of waiting forever — the
        // usage unit of a host would otherwise hold its slot until systemd kills it
        expect(Date.now() - startedAt).toBeLessThan(30_000)
        expect(result.exitCode, result.stderr).toBe(0)
        const report = JSON.parse(result.stdout) as UsageReport
        expect(report.databaseBytes).toBeNull()
        expect(report.unmeasured).toEqual([
          { figure: 'databaseBytes', reason: expect.stringMatching(/timed out/i) },
        ])

        // AND: the files were still measured, and no credential reached the report
        expect(report).toMatchObject({ storage: 'local', filesBytes: 2048 })
        expect(result.stdout).not.toContain('atelier:atelier')
      } finally {
        for (const socket of held) socket.destroy()
        await new Promise<void>((resolve) => stalled.close(() => resolve()))
        await rm(workshop.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-USAGE-006: usage reads the storage environment exactly as start does — local storage with no directory is refused naming STORAGE_LOCAL_DIRECTORY, and with no storage variable SQLite files are measured under the data directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const workshop = await writeWorkshop()
      try {
        // GIVEN: the workshop's install with one upload under the data directory
        await writeFile(join(workshop.dataDir, 'database.db'), Buffer.alloc(4096, 1))
        await mkdir(join(workshop.dataDir, 'storage'), { recursive: true })
        await writeFile(
          join(workshop.dataDir, 'storage', 'facture-0107.pdf'),
          Buffer.alloc(1500, 2)
        )

        // WHEN: the environment says local storage but names no directory — a
        // setting `sovrium start` refuses
        const refused = await captureCliCommand('usage', [workshop.configPath, '--json'], {
          env: { ...sqliteLocalEnv(workshop.dataDir), STORAGE_PROVIDER: 'local' },
        })

        // THEN: usage refuses it too, naming the variable, and measures nothing —
        // a figure for a directory the app would never write to is not its usage
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('STORAGE_LOCAL_DIRECTORY')
        expect(refused.stdout).not.toContain('filesBytes')

        // WHEN (control): no storage variable at all, the zero-config install
        const zeroConfig = await captureCliCommand('usage', [workshop.configPath, '--json'], {
          env: { ...sqliteLocalEnv(workshop.dataDir), STORAGE_PROVIDER: '' },
        })

        // THEN (control): SQLite's default storage is measured — the data
        // directory's storage folder, as start writes it
        expect(zeroConfig.exitCode, zeroConfig.stderr).toBe(0)
        expect(JSON.parse(zeroConfig.stdout)).toMatchObject({
          database: 'sqlite',
          databaseBytes: 4096,
          storage: 'local',
          filesBytes: 1500,
        })
      } finally {
        await rm(workshop.scratch, { recursive: true, force: true })
      }
    }
  )
})

test(
  'CLI-COMMANDS-USAGE-REGRESSION: an install answers what it holds, to the terminal and to the usage unit, and says what it could not measure',
  { tag: ['@regression', '@domain:cli'] },
  async () => {
    const workshop = await writeWorkshop()
    try {
      await test.step('CLI-COMMANDS-USAGE-001: SQLite with its log and the files on disk, nothing changed', async () => {
        await writeFile(join(workshop.dataDir, 'database.db'), Buffer.alloc(20_480, 1))
        await writeFile(join(workshop.dataDir, 'database.db-wal'), Buffer.alloc(3100, 2))
        await mkdir(join(workshop.dataDir, 'storage', 'devis'), { recursive: true })
        await writeFile(
          join(workshop.dataDir, 'storage', 'devis', 'devis.pdf'),
          Buffer.alloc(6400, 3)
        )
        const outside = join(workshop.scratch, 'hors-stockage.tar')
        await writeFile(outside, Buffer.alloc(65_536, 5))
        await symlink(outside, join(workshop.dataDir, 'storage', 'lien.tar'))
        const result = await captureCliCommand('usage', [workshop.configPath, '--json'], {
          env: sqliteLocalEnv(workshop.dataDir),
        })
        expect(result.exitCode, result.stderr).toBe(0)
        expect(JSON.parse(result.stdout)).toMatchObject({
          database: 'sqlite',
          databaseBytes: 23_580,
          storage: 'local',
          filesBytes: 6400,
          unmeasured: [],
        })
      })

      await test.step('CLI-COMMANDS-USAGE-002: --report writes the figures to the file', async () => {
        const reportPath = join(workshop.scratch, 'report.json')
        const result = await captureCliCommand(
          'usage',
          [workshop.configPath, '--report', reportPath],
          { env: sqliteLocalEnv(workshop.dataDir) }
        )
        expect(result.exitCode, result.stderr).toBe(0)
        expect(JSON.parse(await readFile(reportPath, 'utf8'))).toMatchObject({
          databaseBytes: 23_580,
          filesBytes: 6400,
        })
      })

      await test.step('CLI-COMMANDS-USAGE-003: an unreachable database is unmeasured, the files still counted', async () => {
        const result = await captureCliCommand('usage', [workshop.configPath, '--json'], {
          env: postgresLocalEnv(
            workshop.dataDir,
            'postgresql://atelier:atelier@127.0.0.1:1/atelier'
          ),
          timeout: 60_000,
        })
        expect(result.exitCode, result.stderr).toBe(0)
        const report = JSON.parse(result.stdout) as UsageReport
        expect(report.databaseBytes).toBeNull()
        expect(report.unmeasured?.map((entry) => entry.figure)).toEqual(['databaseBytes'])
        expect(report.filesBytes).toBe(6400)
      })

      // Its own install: a migrated database, where the steps above used raw bytes
      const migratedWorkshop = await writeWorkshop()
      try {
        await test.step('CLI-COMMANDS-USAGE-004: every stored file counted from the catalogue, whatever store its record names, the bucket never asked', async () => {
          const migrated = await captureCliCommand('migrate', [migratedWorkshop.configPath], {
            env: sqliteLocalEnv(migratedWorkshop.dataDir),
          })
          expect(migrated.exitCode, migrated.stderr).toBe(0)
          const database = new Database(join(migratedWorkshop.dataDir, 'database.db'))
          const rows: readonly (readonly [string, number, string])[] = [
            ['devis/devis.pdf', 6400, 's3'],
            ['archives/bon-de-livraison-2024.pdf', 2048, 'bytea'],
            ['devis/devis-en-cours.pdf', 5000, `claim:s3:${crypto.randomUUID()}`],
          ]
          for (const [key, size, provider] of rows) {
            database.run(
              `INSERT INTO system_file_storage_metadata (id, key, filename, mime_type, size, storage_provider, created_at)
               VALUES (?, ?, ?, 'application/pdf', ?, ?, ?)`,
              [crypto.randomUUID(), key, key.split('/').at(-1) ?? key, size, provider, Date.now()]
            )
          }
          database.close()
          const result = await captureCliCommand('usage', [migratedWorkshop.configPath, '--json'], {
            env: {
              ...sqliteLocalEnv(migratedWorkshop.dataDir),
              STORAGE_PROVIDER: 's3',
              STORAGE_S3_ENDPOINT: 'http://127.0.0.1:1',
              STORAGE_S3_BUCKET: 'atelier-reliure',
              STORAGE_S3_REGION: 'fr-par',
              STORAGE_S3_ACCESS_KEY_ID: 'atelier-access',
              STORAGE_S3_SECRET_ACCESS_KEY: 'atelier-secret',
            },
            timeout: 60_000,
          })
          expect(result.exitCode, result.stderr).toBe(0)
          expect(JSON.parse(result.stdout)).toMatchObject({
            storage: 's3',
            filesBytes: 6400 + 2048,
            unmeasured: [],
          })
        })
      } finally {
        await rm(migratedWorkshop.scratch, { recursive: true, force: true })
      }

      await test.step('CLI-COMMANDS-USAGE-005: a database that never answers after connecting is unmeasured and timed out within a bound', async () => {
        const stalled = await startStalledPostgres()
        try {
          const startedAt = Date.now()
          const result = await captureCliCommand('usage', [workshop.configPath, '--json'], {
            env: postgresLocalEnv(
              workshop.dataDir,
              `postgresql://atelier:atelier@127.0.0.1:${String(stalled.port)}/atelier`
            ),
            timeout: 45_000,
          })
          expect(Date.now() - startedAt).toBeLessThan(30_000)
          expect(result.exitCode, result.stderr).toBe(0)
          const report = JSON.parse(result.stdout) as UsageReport
          expect(report.databaseBytes).toBeNull()
          expect(report.unmeasured).toEqual([
            { figure: 'databaseBytes', reason: expect.stringMatching(/timed out/i) },
          ])
          expect(report.filesBytes).toBe(6400)
        } finally {
          await stalled.close()
        }
      })

      // Its own install: raw bytes of known sizes and no storage variable
      const zeroConfigWorkshop = await writeWorkshop()
      try {
        await test.step('CLI-COMMANDS-USAGE-006: the storage environment is read as start reads it', async () => {
          await writeFile(join(zeroConfigWorkshop.dataDir, 'database.db'), Buffer.alloc(4096, 1))
          await mkdir(join(zeroConfigWorkshop.dataDir, 'storage'), { recursive: true })
          await writeFile(
            join(zeroConfigWorkshop.dataDir, 'storage', 'facture-0107.pdf'),
            Buffer.alloc(1500, 2)
          )
          const refused = await captureCliCommand(
            'usage',
            [zeroConfigWorkshop.configPath, '--json'],
            { env: { ...sqliteLocalEnv(zeroConfigWorkshop.dataDir), STORAGE_PROVIDER: 'local' } }
          )
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('STORAGE_LOCAL_DIRECTORY')
          const zeroConfig = await captureCliCommand(
            'usage',
            [zeroConfigWorkshop.configPath, '--json'],
            { env: sqliteLocalEnv(zeroConfigWorkshop.dataDir) }
          )
          expect(zeroConfig.exitCode, zeroConfig.stderr).toBe(0)
          expect(JSON.parse(zeroConfig.stdout)).toMatchObject({
            databaseBytes: 4096,
            storage: 'local',
            filesBytes: 1500,
          })
        })
      } finally {
        await rm(zeroConfigWorkshop.scratch, { recursive: true, force: true })
      }
    } finally {
      await rm(workshop.scratch, { recursive: true, force: true })
    }
  }
)
