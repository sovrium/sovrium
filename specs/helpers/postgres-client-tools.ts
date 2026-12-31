/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `psql` and `pg_dump` for the commands a spec runs, on hosts whose PATH has
 * neither: the real ones, inside the PostgreSQL container the harness runs.
 */

import { execFile } from 'node:child_process'
import { chmod, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** The harness's PostgreSQL container, found by the port it publishes. */
async function postgresContainer(): Promise<string> {
  const { port } = new URL(process.env.TEST_DATABASE_CONTAINER_URL ?? 'postgres://unset')
  if (port === '') {
    throw new Error('TEST_DATABASE_CONTAINER_URL names no port: specs/global-setup.ts did not run')
  }
  const { stdout } = await run('docker', ['ps', '--quiet', '--filter', `publish=${port}`])
  const container = stdout.trim().split('\n')[0] ?? ''
  if (container === '') throw new Error(`No running container publishes port ${port}`)
  return container
}

/** How this machine reaches Docker, written into the program: a caller may not pass it on. */
const DOCKER_SETTINGS = {
  // Found from the home folder, which a spec may move.
  DOCKER_CONFIG: join(homedir(), '.docker'),
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('DOCKER_'))),
}

/** A program that logs its arguments, then hands them and its input to the container's own. */
const inContainer = (container: string, tool: string): string => `#!/usr/bin/env bun
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
const args = Bun.argv.slice(2)
appendFileSync(join(import.meta.dir, '${tool}-calls.log'), JSON.stringify(args) + '\\n')
// The address counts from this machine; inside the container the server is on its own port.
const inside = args.map((arg) =>
  arg.startsWith('--dbname=') ? arg.replace(/@[^@/]+\\//, '@127.0.0.1:5432/') : arg
)
const env = { ...process.env, ...${JSON.stringify(DOCKER_SETTINGS)} }
// A settings file the person names is read inside as it is here.
const copied = (name) => {
  const path = '/tmp/' + name.toLowerCase() + '-' + process.pid
  const copy = ['docker', 'exec', '-i', '${container}', 'sh', '-c', 'cat > ' + path]
  Bun.spawnSync(copy, { env, stdin: Bun.file(process.env[name]) })
  return path
}
// So is every other PostgreSQL setting, but the two that give this machine's port.
const named = Object.keys(process.env)
  .filter((name) => /^(?:PG[A-Z]|PSQLRC$)/.test(name) && !['PGHOST', 'PGPORT'].includes(name))
  .filter((name) => process.env[name])
  .flatMap((name) => {
    const isFile = ['PSQLRC', 'PGSERVICEFILE'].includes(name)
    return ['--env', name + '=' + (isFile ? copied(name) : process.env[name])]
  })
const child = Bun.spawnSync(['docker', 'exec', '-i', ...named, '${container}', '${tool}', ...inside], {
  env,
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
})
process.exit(child.exitCode)
`

/**
 * What two versions of `psql` a restore cannot use say of themselves, read from
 * the real ones: 16.9 is the last of its series without the mode a replay runs in,
 * and 14.19 has the mode, in a series too old for the rest.
 */
const OLD_PSQL = {
  '16.9': { version: 'psql (PostgreSQL) 16.9 (Debian 16.9-1.pgdg130+1)', commands: [] },
  '14.19': {
    version: 'psql (PostgreSQL) 14.19',
    commands: [
      '  \\\\restrict RESTRICT_KEY',
      '                         enter restricted mode with provided key',
    ],
  },
} as const

/** A `psql` that answers as that version. It proves what Sovrium says, never what psql does. */
const answeringAs = ({
  version,
  commands,
}: (typeof OLD_PSQL)[keyof typeof OLD_PSQL]): string => `#!/usr/bin/env bun
const args = Bun.argv.slice(2)
if (args.includes('--version') || args.includes('-V')) {
  console.log('${version}')
  process.exit(0)
}
if (args.some((arg) => arg.startsWith('--help'))) {
  console.log('General\\n  \\\\copyright             show PostgreSQL usage and distribution terms${commands.map((line) => `\\n${line}`).join('')}')
  process.exit(0)
}
const unknown = args.map((arg) => /\\\\(?:un)?restrict/.exec(arg)?.[0]).find((name) => name)
console.error(unknown === undefined ? 'psql: this stand-in replays nothing' : 'invalid command ' + unknown)
process.exit(1)
`

/** A folder for PATH, and the calls that reached a database through it. */
export interface PostgresClientTools {
  /** A PATH that finds these tools first. */
  readonly path: string
  /** The arguments of each `psql` call that named a database, in order. */
  readonly replays: () => Promise<readonly (readonly string[])[]>
}

/** `psql` and `pg_dump` of the harness's PostgreSQL, or a `psql` that answers as an old one does. */
export async function postgresClientTools(
  scratch: string,
  options: { readonly psql?: 'container' | keyof typeof OLD_PSQL } = {}
): Promise<PostgresClientTools> {
  const { psql = 'container' } = options
  const container = await postgresContainer()
  const bin = join(scratch, `postgres-bin-${psql}`)
  await mkdir(bin, { recursive: true })
  await symlink(process.execPath, join(bin, 'bun'))
  const programs = {
    psql: psql === 'container' ? inContainer(container, 'psql') : answeringAs(OLD_PSQL[psql]),
    pg_dump: inContainer(container, 'pg_dump'),
  }
  for (const [name, program] of Object.entries(programs)) {
    await writeFile(join(bin, name), program)
    await chmod(join(bin, name), 0o755)
  }
  return {
    path: `${bin}:${process.env.PATH ?? ''}`,
    replays: async () =>
      (await readFile(join(bin, 'psql-calls.log'), 'utf8').catch(() => ''))
        .split('\n')
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as readonly string[])
        .filter((args) => args.some((arg) => arg.startsWith('--dbname='))),
  }
}

/** Whether a file is there, inside the container the tools run in. */
export async function isFileInContainer(path: string): Promise<boolean> {
  const container = await postgresContainer()
  return run('docker', ['exec', container, 'test', '-e', path]).then(
    () => true,
    (failure: { readonly code?: unknown }) => {
      // 1 is the answer of `test`; anything else is Docker's own failure.
      if (failure.code === 1) return false
      throw failure
    }
  )
}

/** Feed `script` to the container's `psql` as anybody would, with no option of a restore. */
export async function replayByHand(
  tools: PostgresClientTools,
  databaseUrl: string,
  script: string
): Promise<number> {
  const child = Bun.spawn(['psql', '--quiet', `--dbname=${databaseUrl}`], {
    env: { ...process.env, PATH: tools.path },
    stdin: new Blob([script]),
    stdout: 'ignore',
    stderr: 'ignore',
  })
  return child.exited
}
