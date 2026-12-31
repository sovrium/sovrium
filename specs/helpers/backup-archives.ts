/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Archives for the restore specs: written by hand, one entry at a time, and
 * restored through the real command into empty folders and databases.
 */

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { Pool } from 'pg'
import { captureCliCommand } from '@/specs/fixtures/cli'

/** The invoice the operator uploaded, byte for byte. */
export const INVOICE_BYTES = Buffer.from(
  'Facture F-2026-0412\nBoulangerie Marceau\nTotal TTC : 1 284,60 EUR\n',
  'utf8'
)

export const ADMIN_EMAIL = 'claire.marceau@atelier-marceau.example'

const AUTH_SECRET = 'atelier-marceau-backup-spec-auth-secret-01'

export const ENGINE_VERSION = (
  JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }
).version

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

/** One entry of `manifest.files`. */
interface ManifestFile {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

/** The manifest shape restore reads and backup writes (DEC-272). */
export interface BackupManifest {
  readonly format: string
  readonly formatVersion: number
  readonly engineVersion: string
  readonly createdAt: string
  readonly app: { readonly name: string; readonly config: string }
  readonly database: { readonly dialect: string; readonly path: string }
  readonly encryptionKey:
    | { readonly source: 'file'; readonly path: string }
    | { readonly source: 'environment'; readonly variable: string; readonly included: false }
  readonly storage: { readonly provider: string; readonly path?: string }
  readonly excluded: readonly { readonly path: string; readonly reason: string }[]
  readonly files: readonly ManifestFile[]
}

/** A project directory and its data directory, side by side in one scratch dir. */
export interface Project {
  readonly scratch: string
  readonly projectDir: string
  readonly configPath: string
  readonly dataDir: string
}

/**
 * Environment for every spawned command: SQLite in the data directory, the key
 * generated INTO the data directory, local storage under it.
 */
export const sqliteEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  SOVRIUM_ENCRYPTION_KEY: '',
  DATABASE_URL: '',
  STORAGE_PROVIDER: '',
  STORAGE_LOCAL_DIRECTORY: '',
  AUTH_SECRET,
})

/** An empty project directory and an empty data directory to restore into. */
export async function emptyTarget(scratch: string, name: string): Promise<Project> {
  const projectDir = join(scratch, `${name}-project`)
  const dataDir = join(scratch, `${name}-data`)
  await mkdir(projectDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  return { scratch, projectDir, configPath: join(projectDir, 'app.yaml'), dataDir }
}

/** Read every entry of a `.tar.gz` into memory. */
export async function readArchive(archivePath: string): Promise<Map<string, Uint8Array>> {
  const archive = new Bun.Archive(await readFile(archivePath))
  const files = await archive.files()
  const entries = new Map<string, Uint8Array>()
  for (const [path, file] of files) {
    entries.set(path, new Uint8Array(await file.arrayBuffer()))
  }
  return entries
}

/** A tiny but genuine SQLite database, so a crafted archive restores a real file. */
export async function sqliteBytes(scratch: string): Promise<Uint8Array> {
  const path = join(scratch, `crafted-${Date.now()}.db`)
  const db = new Database(path)
  db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY, name TEXT)')
  db.run("INSERT INTO clients (name) VALUES ('Boulangerie Marceau')")
  db.close()
  return new Uint8Array(await readFile(path))
}

/**
 * Build an archive by hand, in the documented shape, so the refusal criteria do
 * not depend on `sovrium backup` being correct. `tamper` replaces an entry's
 * bytes AFTER its checksum was recorded.
 */
export async function craftArchive(
  scratch: string,
  options: {
    readonly engineVersion: string
    readonly entries: Readonly<Record<string, Uint8Array>>
    readonly tamper?: Readonly<Record<string, Uint8Array>>
    /** The manifest's `app.config`; `project/app.yaml` when omitted. */
    readonly appConfig?: string
    /** The manifest's `database`; the SQLite copy when omitted. */
    readonly database?: { readonly dialect: string; readonly path: string }
  }
): Promise<string> {
  const manifest: BackupManifest = {
    format: 'sovrium-backup',
    formatVersion: 1,
    engineVersion: options.engineVersion,
    createdAt: '2026-10-05T18:30:00.000Z',
    app: { name: 'atelier-marceau', config: options.appConfig ?? 'project/app.yaml' },
    database: options.database ?? { dialect: 'sqlite', path: 'database/database.db' },
    encryptionKey: { source: 'file', path: 'encryption-key' },
    storage: { provider: 'local', path: 'storage/' },
    excluded: [{ path: '.env', reason: 'secrets stay in your own secret store' }],
    files: Object.entries(options.entries).map(([path, bytes]) => ({
      path,
      size: bytes.byteLength,
      sha256: sha256(bytes),
    })),
  }
  const archivePath = join(
    scratch,
    `crafted-${Date.now()}-${Math.random().toString(36).slice(2)}.tar.gz`
  )
  await Bun.Archive.write(
    archivePath,
    { ...options.entries, ...options.tamper, 'manifest.json': JSON.stringify(manifest, null, 2) },
    { compress: 'gzip' }
  )
  return archivePath
}

/** The entries of a crafted Atelier Marceau backup. */
export async function craftedEntries(scratch: string): Promise<Record<string, Uint8Array>> {
  return {
    'database/database.db': await sqliteBytes(scratch),
    'encryption-key': Buffer.from(`${'ab'.repeat(32)}\n`),
    'project/app.yaml': Buffer.from('name: atelier-marceau\n'),
    'storage/invoices/facture-F-2026-0412.txt': INVOICE_BYTES,
  }
}

/** Every file below a directory, recursively, relative to it. */
export async function listTree(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort()
}

/** Restore an archive into a target, from the target's project directory. */
export function restore(
  archivePath: string,
  target: Project,
  extraArgs: readonly string[] = [],
  env: Record<string, string> = {}
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  return captureCliCommand('restore', [archivePath, '--data-dir', target.dataDir, ...extraArgs], {
    cwd: target.projectDir,
    env: { ...sqliteEnv(target.dataDir), ...env },
    timeout: 60_000,
  })
}

/**
 * Every row a PostgreSQL query returns. The `executeQuery` fixture targets the
 * per-test clone of the harness template, never the database a spec created
 * itself, so the restore target needs its own connection.
 */
export async function pgRows<T>(databaseUrl: string, query: string): Promise<readonly T[]> {
  const pool = new Pool({ connectionString: databaseUrl })
  try {
    return (await pool.query(query)).rows as T[]
  } finally {
    await pool.end()
  }
}

/**
 * How many relations a PostgreSQL database holds outside its catalogue, not
 * counting the ones an installed extension owns — the definition of "empty" a
 * cross-dialect restore checks. `createEmptyDatabase()` installs `vector`, which
 * owns no relation, so a fresh target counts 0.
 */
export async function userRelationCount(databaseUrl: string): Promise<number> {
  const [row] = await pgRows<{ readonly n: number }>(
    databaseUrl,
    `SELECT count(*)::int AS n
       FROM pg_class c
       JOIN pg_namespace ns ON ns.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
        AND ns.nspname NOT IN ('pg_catalog', 'information_schema')
        AND ns.nspname NOT LIKE 'pg\\_toast%'
        AND NOT EXISTS (
          SELECT 1 FROM pg_depend d
           WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
        )`
  )
  return row?.n ?? -1
}

/** Restore an archive into a target whose `DATABASE_URL` names a PostgreSQL database. */
export function restoreIntoPostgres(
  archivePath: string,
  target: Project,
  databaseUrl: string,
  options: { readonly args?: readonly string[]; readonly env?: Record<string, string> } = {}
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  const { args: extraArgs = [], env = {} } = options
  return captureCliCommand('restore', [archivePath, '--data-dir', target.dataDir, ...extraArgs], {
    cwd: target.projectDir,
    env: { ...sqliteEnv(target.dataDir), DATABASE_URL: databaseUrl, ...env },
    timeout: 180_000,
  })
}

/**
 * Atelier Marceau's objects on PostgreSQL, as `pg_dump` lays them out: the
 * three engine schemas, an enum, a trigger function, tables with sequences,
 * and these clients. `extra` statements run last.
 */
export const atelierOnPostgres = (
  clients: readonly (readonly [number, string])[],
  extra: readonly string[] = []
): string =>
  [
    'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;',
    'CREATE SCHEMA auth;',
    'CREATE SCHEMA drizzle;',
    'CREATE SCHEMA system;',
    'CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint);',
    'CREATE TABLE auth."user" (id text PRIMARY KEY, email text NOT NULL);',
    'CREATE TABLE system.activity_logs (id serial PRIMARY KEY, action text NOT NULL);',
    "CREATE TYPE public.invoice_status AS ENUM ('draft', 'sent', 'paid');",
    'CREATE FUNCTION public.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;',
    'CREATE TABLE public.clients (id integer PRIMARY KEY, name text NOT NULL, updated_at timestamptz);',
    'CREATE TRIGGER clients_touch BEFORE UPDATE ON public.clients FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();',
    'CREATE TABLE public.invoices (id serial PRIMARY KEY, client_id integer NOT NULL REFERENCES public.clients (id), status public.invoice_status NOT NULL);',
    "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('0001_init', 1759600000000);",
    `INSERT INTO auth."user" (id, email) VALUES ('usr_claire', '${ADMIN_EMAIL}');`,
    "INSERT INTO system.activity_logs (action) VALUES ('create');",
    ...clients.map(
      ([id, name]) => `INSERT INTO public.clients (id, name) VALUES (${id}, '${name}');`
    ),
    "INSERT INTO public.invoices (client_id, status) VALUES (1, 'paid');",
    ...extra,
  ].join('\n')

/** The record PostgreSQL keeps of one stored upload, as statements to add to a dump. */
export const describedUpload = (key: string): readonly string[] => [
  'CREATE TABLE system.file_storage_metadata (id text PRIMARY KEY, key text NOT NULL, filename text NOT NULL, mime_type text NOT NULL, size integer NOT NULL, storage_provider text NOT NULL, bucket text, created_at timestamptz NOT NULL DEFAULT now());',
  `INSERT INTO system.file_storage_metadata (id, key, filename, mime_type, size, storage_provider) VALUES ('file_ticket_12', '${key}', '${key.split('/').at(-1)}', 'text/plain', 54, 'local');`,
]

/** The two clients the backup was taken with. */
export const BACKED_UP_CLIENTS = [
  [1, 'Boulangerie Marceau'],
  [2, 'Librairie des Halles'],
] as const

/** A crafted PostgreSQL backup of Atelier Marceau whose dump is `dump`. */
export async function craftPostgresArchive(scratch: string, dump: string): Promise<string> {
  return craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    database: { dialect: 'postgres', path: 'database/dump.sql' },
    entries: {
      'database/dump.sql': Buffer.from(dump),
      'encryption-key': Buffer.from(`${'ab'.repeat(32)}\n`),
      'project/app.yaml': Buffer.from('name: atelier-marceau\n'),
    },
  })
}

/** The clients a PostgreSQL database holds, by id. */
export async function postgresClients(databaseUrl: string): Promise<readonly string[]> {
  const rows = await pgRows<{ readonly name: string }>(
    databaseUrl,
    'SELECT name FROM public.clients ORDER BY id'
  )
  return rows.map((row) => row.name)
}

/** Whether a relation exists, by its qualified name. */
export async function relationExists(databaseUrl: string, name: string): Promise<boolean> {
  const [row] = await pgRows<{ readonly found: boolean }>(
    databaseUrl,
    `SELECT to_regclass('${name}') IS NOT NULL AS found`
  )
  return row?.found ?? false
}
