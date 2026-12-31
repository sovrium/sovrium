/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `E2E_DATABASE`: the database a spec gets when it names none, for ONE targeted
 * run (`E2E_DATABASE=sqlite bun test:e2e -- <file> --grep <ID>`).
 *
 * Read here by the runner and the global setup, which refuse an unknown value
 * and every run that is not a list of spec files, and by the fixtures
 * (`specs/fixtures/default-database.ts`), which apply it. Unset or empty, every
 * spec keeps the harness default, PostgreSQL.
 */
export const E2E_DATABASE_ENV = 'E2E_DATABASE'

export type E2eDatabase = 'postgres' | 'sqlite'

/** Every accepted value of {@link E2E_DATABASE_ENV}. */
export const E2E_DATABASES: readonly E2eDatabase[] = ['postgres', 'sqlite']

type Env = Readonly<Record<string, string | undefined>>

/** The requested default, `undefined` when unset. Throws on an unknown value. */
export const requestedE2eDatabase = (env: Env): E2eDatabase | undefined => {
  const raw = env[E2E_DATABASE_ENV]?.trim() ?? ''
  if (raw === '') return undefined
  const known = E2E_DATABASES.find((name) => name === raw)
  if (known === undefined) {
    throw new Error(
      `${E2E_DATABASE_ENV}=${JSON.stringify(raw)} is not a database. ` +
        `Accepted values: ${E2E_DATABASES.join(', ')}.`
    )
  }
  return known
}

/** A spec FILE filter, optionally with `:line[:column]`. */
const SPEC_FILE = /\.spec\.ts(?::\d+)*$/

/** Flags under which Playwright starts no server at all. */
const RUNS_NOTHING: ReadonlySet<string> = new Set(['--list', '--help', '-h'])

/**
 * Why a run with {@link E2E_DATABASE_ENV} set may not start, or `undefined`
 * when it may (or when the variable is unset).
 *
 * `args` are Playwright's own. Only a run naming spec files qualifies: a domain
 * sweep names a directory, the full suite, `@perf` and `@packaging` name no
 * `*.spec.ts`, and the full-suite authorisation is refused whatever it names.
 */
export const e2eDatabaseRefusal = (args: readonly string[], env: Env): string | undefined => {
  try {
    if (requestedE2eDatabase(env) === undefined) return undefined
  } catch (error) {
    return `e2e: refusing: ${error instanceof Error ? error.message : String(error)}`
  }
  if (args.some((arg) => RUNS_NOTHING.has(arg))) return undefined
  const namesFile = args.some((arg) => !arg.startsWith('-') && SPEC_FILE.test(arg))
  const namesDirectory = args.some(
    (arg) => /^(?:\S*[/\\])?specs(?:[/\\]\S*)?$/.test(arg) && !SPEC_FILE.test(arg)
  )
  if (namesFile && !namesDirectory && env['SOVRIUM_FULL_REGRESSION'] !== '1') return undefined
  return (
    `e2e: refusing: ${E2E_DATABASE_ENV} is set, and it is for a run that names its spec files.\n` +
    '  A domain sweep, the full suite, @perf and @packaging run on the databases their specs\n' +
    `  name. Unset ${E2E_DATABASE_ENV}, or run:\n` +
    `    ${E2E_DATABASE_ENV}=sqlite bun test:e2e -- <spec file> --grep <ID>`
  )
}
