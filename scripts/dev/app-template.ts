#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Live preview for an app template.
 *
 * Boots `src/templates/<slug>/app.yaml` from source on a deterministic port with an
 * isolated, gitignored data dir, so design/UX work can run against a REAL
 * template the same way `app:admin` does for the operator console. Several previews run side by side and none of them collide
 * with a `playwright test` server (E2E fixtures boot with `PORT=0`, letting the
 * OS assign).
 *
 *     bun run app:template crm
 *     bun run app:template crm --clock 2026-09-24T10:00:00+02:00
 *     bun run app:template crm --fresh                      # wipe THIS template's data dir, then seed
 *     bun run app:template crm --no-seed                    # boot without the demo records
 *     bun run app:template crm --port 5190 # a second preview of one slug
 *     bun run app:template website -- --no-watch
 *
 * A template's former slug, or a tool whose data it receives (`airtable`), resolves to
 * the template too, with a note naming the slug.
 *
 * `--clock <iso>` pins the SERVER's clock: it is passed to the preview as the
 * engine's `SOVRIUM_DEV_CLOCK`, so every "today" and "now" the server computes
 * (a `$today` filter, a formula over `CURRENT_DATE`, the day a calendar opens
 * on) answers at that instant. It is the server half of the parity harness's
 * `--clock`, which pins only the browser — pass the SAME instant to both. Same
 * parser as the harness (`scripts/lib/dev-clock.ts`): an offset or `Z` is
 * required. An engine that does not read the variable yet ignores it, and this
 * script says so rather than implying a pinned server.
 *
 * DEV MODE, AND WHY ITS CREDENTIALS SIGN IN
 * -----------------------------------------
 * The preview turns on the engine's dev mode (the bottom-left panel `sovrium
 * dev` shows) with the template's catalogue name and, as its display
 * credentials, the SAME admin `previewAuthEnv` provisions — derived from it, so
 * the panel can never advertise a password the server does not accept. On the
 * login page the panel's prefill button fills both inputs. The pair is added
 * here and NOT to `previewAuthEnv`, which the behaviour capture shares and whose
 * captures must not suddenly carry the panel. An explicit `SOVRIUM_DEV_*` in
 * the caller's environment wins, key by key: `SOVRIUM_DEV_MODE=off bun run
 * app:template crm` boots without the panel. The admin is provisioned only on a
 * data dir's FIRST start, so a dir created under other credentials keeps them —
 * `--fresh` resets this template's dir, `bun run app:clean` every template's.
 *
 * THE DEMO DATA, AND WHY THE PREVIEW ADMIN IS CREATED BEFORE IT
 * -------------------------------------------------------------
 * A template's `seed/` folder is loaded by default, so a preview opens on the
 * records the template ships rather than an empty grid. The order is forced by
 * the engine: its `AUTH_ADMIN_*` bootstrap creates the admin only while the app
 * holds NO human user, and `seed/users.yaml` creates human users (the CRM's
 * Inès Moreau is an admin). Seed first and the preview admin the panel shows is
 * never created — "User not found" on the panel's own credentials. So, before
 * the server starts and only while the data dir carries no seeded marker:
 *
 *   1. `sovrium admin create admin@<slug>.local` — the same account the
 *      bootstrap would make (idempotent: an existing email is left unchanged),
 *      run only when the template declares `auth:`. It also HEALS a dir seeded
 *      by hand before this script ever booted it: that dir gains the preview
 *      admin and loses nothing.
 *   2. `sovrium seed` in its default `if-empty` mode, writing a JSON report.
 *      Both verbs run migrations themselves and need no server; neither is ever
 *      run beside the server this script starts, so they never share the
 *      SQLite file with a live writer.
 *   3. On success, `<data dir>/preview-seeded.json` records that it ran.
 *
 * Why a marker on top of `if-empty`, which is already idempotent: `if-empty`
 * refills any table that has no rows, so a person who empties a table while
 * designing its empty state would find it refilled on the next boot. The
 * marker makes "seed once per data dir" the rule; `if-empty` stays the safety
 * net for a dir that has data and no marker (seeded by hand, or by an older
 * version of this script), where it skips every non-empty table and every
 * existing account. A failed seed writes no marker, so the next boot retries.
 * `--no-seed` skips the seed and writes no marker either, so a later plain boot
 * still seeds.
 *
 * Every seeded account signs in with the panel's password: the preview sets
 * `SOVRIUM_SEED_PASSWORD` to `<slug>-dev-admin-pw`, the value `previewAuthEnv`
 * gives the admin, so one password opens every demo account and the banner
 * lists them. An account that carries its own `password:` keeps it, and the
 * banner says so. An explicit `SOVRIUM_SEED_PASSWORD` in the caller's
 * environment wins. `--clock` reaches the seed too, so an undated seeded row is
 * created at the pinned instant.
 *
 * WHY THE ENV IS INJECTED HERE AND NOT READ FROM A FILE
 * ----------------------------------------------------
 * `src/admin/.env.example` carries dev-preview secrets because that file is
 * internal. A template's generated `.env.example` is the opposite: it is PUBLISHED to
 * `github.com/sovrium/<slug>-template` and scaffolded by `sovrium init`, so
 * every line in it is a fully-commented placeholder a stranger reads. Writing
 * preview secrets into it would ship them to every user of the template. So the
 * preview env lives in a script no template bundle carries
 * (`previewAuthEnv`, `scripts/lib/template-hosts.ts`, shared with the behaviour
 * capture), and the published `.env.example` stays pristine.
 *
 * The same holds for a template's REQUIRED variables. A template may declare an
 * `env:` entry the engine refuses to start without (`required: true`, or no
 * `required:` and no `default:` — the engine's own `requiredEnvNamesOf` rule):
 * `make`'s webhook token, for one, so a published webhook is never open by
 * accident. That refusal is the design and the template keeps it. The preview
 * reads the names from the config the engine itself loads (`$ref` includes
 * resolved) and gives each one the engine would find unset a fixed dev
 * placeholder, `dev-preview-<slug>-<key in lower case>`, printed in the banner
 * so a person can call the webhook with it. A value the caller exports wins,
 * key by key; an empty one counts as unset, as it does for the engine. The
 * provisioning verbs get the same environment. The behaviour capture does not
 * go through here: it boots from its own committed table (`host-env.json`).
 *
 * PORT NUMBERING DIFFERS FROM THE DEMO FLEET, DELIBERATELY
 * -------------------------------------------------------
 * A demo fleet numbers `5101 + <index>` over the slugs it deploys, and a
 * headless template (`backend`) is not deployed. This script numbers over
 * every template in the catalogue so every one of them is bootable locally,
 * which means the two numberings diverge after the first headless slug. That is fine: these
 * ports are local-only and never appear in a URL anyone shares. Do not "fix"
 * one to match the other — reconciling them would either make two templates
 * unbootable here or renumber a live fleet.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { requiredEnvNamesOf } from '@/application/use-cases/config/validate-required-env-vars'
import { loadSchemaFromFile } from '@/infrastructure/config/file-loader'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { DEV_CLOCK_ENV, parseClock } from '../lib/dev-clock'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { discoverTemplateSlugs, previewAuthEnv, TEMPLATES_DIR } from '../lib/template-hosts'
import { templateNamesOf } from '../lib/template-names'

/** First local preview port. `app:admin` is 5005. */
const PORT_BASE = 5100

/**
 * How long a template preview may run before this wrapper stops waiting on
 * it. Generous, matching `scripts/dev/e2e-run.ts`'s `DEFAULT_TIMEOUT_MS`: this
 * is an interactive `--watch` dev server a person runs for a whole working
 * session, not a quality gate — a short deadline would silently SIGTERM a
 * live preview out from under whoever is using it.
 */
const PREVIEW_TIMEOUT_MS = 12 * 60 * 60 * 1000

/** How long `admin create` or `seed` may take before the preview boots without it. */
const PROVISION_TIMEOUT_MS = 2 * 60 * 1000

/**
 * The server's own shutdown watchdog (`SHUTDOWN_WATCHDOG_MS` in
 * `src/infrastructure/server/lifecycle.ts`): a server that received SIGINT or
 * SIGTERM has exited within this long, cleanly or not.
 */
const SERVER_SHUTDOWN_WATCHDOG_MS = 5000

/**
 * Grace between the SIGTERM this wrapper relays and the SIGKILL that follows.
 * Longer than the server's watchdog, so a graceful stop is never cut short.
 */
const PREVIEW_KILL_GRACE_MS = SERVER_SHUTDOWN_WATCHDOG_MS + 2000

/**
 * How long a SIGINT waits for the preview to stop ON ITS OWN before it is
 * relayed. Longer than the server's watchdog: see {@link createSignalRelay}.
 */
export const SIGINT_SETTLE_MS = SERVER_SHUTDOWN_WATCHDOG_MS + 1000

/** The signals this wrapper relays to its preview server. */
export const RELAYED_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const
export type RelayedSignal = (typeof RELAYED_SIGNALS)[number]

const SIGNAL_NUMBERS: Readonly<Record<RelayedSignal, number>> = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGTERM: 15,
}

/** The shell's `128 + signum` convention, which a stopped wrapper exits with. */
export const signalExitCode = (signal: RelayedSignal): number => 128 + SIGNAL_NUMBERS[signal]

export interface SignalRelay {
  /** Handle one delivery of `signal` to this wrapper. Safe to call repeatedly. */
  readonly receive: (signal: RelayedSignal) => void
  /** The first signal received, which decides the exit code; `undefined` if none. */
  readonly received: () => RelayedSignal | undefined
}

/**
 * Decide when a signal sent to THIS wrapper must stop the preview server too.
 *
 * Without it, `kill <wrapper pid>` exited the wrapper and orphaned the server on
 * its port. `stop` interrupts the spawn, whose release SIGTERMs the child and
 * waits for it — so the server stops through its own graceful handler.
 *
 * SIGINT is the one signal that may ALREADY have reached the child: a terminal
 * ^C goes to the whole foreground process group, and the server treats a
 * SECOND signal as "exit immediately" (`lifecycle.ts`), skipping its graceful
 * stop. So a SIGINT is relayed only if the child is still running
 * {@link SIGINT_SETTLE_MS} later — longer than the server's own watchdog, so a
 * child that got the ^C is gone by then and nothing reaches it twice. A
 * `kill -INT <wrapper pid>` reaches only the wrapper, and is relayed after that
 * wait. SIGTERM and SIGHUP addressed to the wrapper are relayed at once (both
 * as SIGTERM, the signal the server handles); a hangup that also reached the
 * child has already ended it, and the relay then finds nothing to signal.
 *
 * Repeats are harmless: `stop` is idempotent, a repeated SIGINT schedules
 * nothing new, and the exit code is the FIRST signal's. A second ^C still
 * force-stops the server, because the terminal delivers it to the child itself.
 */
export const createSignalRelay = (
  stop: () => void,
  schedule: (handler: () => void, ms: number) => void = (handler, ms) => {
    setTimeout(handler, ms).unref()
  }
): SignalRelay => {
  const state = new Map<'first', RelayedSignal>()
  return {
    receive: (signal) => {
      const first = state.get('first')
      if (first === undefined) state.set('first', signal)
      if (signal !== 'SIGINT') return stop()
      if (first === undefined) schedule(stop, SIGINT_SETTLE_MS)
    },
    received: () => state.get('first'),
  }
}

/**
 * The engine module that reads `SOVRIUM_DEV_CLOCK`. Absent = this checkout's
 * engine ignores the variable, and `--clock` pins nothing on the server.
 */
const ENGINE_DEV_CLOCK_READER = 'src/domain/models/process-env/dev-clock.ts'

/** Written into the data dir once the template's seed has loaded into it. */
export const SEEDED_MARKER = 'preview-seeded.json'

/** The command line, split into the slug, this script's own flags, and the rest. */
export interface PreviewArgs {
  readonly slug: string | undefined
  /** `--clock <iso>` / `--clock=<iso>`, validated, exactly as given. */
  readonly clock: string | undefined
  /** `--port <n>` / `--port=<n>`: overrides the slug's deterministic port. */
  readonly port: number | undefined
  /** False under `--no-seed`. */
  readonly seed: boolean
  /** `--fresh`: delete this template's data dir before booting. */
  readonly fresh: boolean
  /** Everything else, forwarded to `sovrium start` in order. */
  readonly passthrough: readonly string[]
}

/**
 * Take `--<name> <value>` / `--<name>=<value>` out of `args`. A flag with no
 * value throws, naming `example` — a flag silently dropped boots a preview
 * that is not the one asked for.
 */
const takeValueFlag = (
  args: readonly string[],
  name: string,
  example: string
): { readonly value: string | undefined; readonly rest: readonly string[] } => {
  const at = args.findIndex((arg) => arg === name || arg.startsWith(`${name}=`))
  if (at === -1) return { value: undefined, rest: args }
  const flag = args[at] as string
  const inline = flag.startsWith(`${name}=`)
  const value = inline ? flag.slice(name.length + 1) : args[at + 1]
  if (value === undefined || value === '' || (!inline && value.startsWith('--')))
    throw new Error(`${name} needs a value, e.g. ${name} ${example}`)
  return { value, rest: [...args.slice(0, at), ...args.slice(at + (inline ? 1 : 2))] }
}

/** Take a boolean `--<name>` out of `args`, wherever it sits. */
const takeSwitch = (
  args: readonly string[],
  name: string
): { readonly on: boolean; readonly rest: readonly string[] } => ({
  on: args.includes(name),
  rest: args.filter((arg) => arg !== name),
})

const parsePort = (raw: string | undefined): number | undefined => {
  if (raw === undefined) return undefined
  const port = Number(raw)
  if (!/^\d+$/.test(raw) || port < 1 || port > 65_535)
    throw new Error(`--port must be a TCP port between 1 and 65535, got \`${raw}\``)
  return port
}

/**
 * Split `argv` (without the runtime and script) into {@link PreviewArgs}.
 * Every flag of this script is taken wherever it appears after the slug. A
 * `--clock` with no value, or with a value that is not an ISO instant with an
 * offset or `Z`, throws — a clock silently dropped would boot a server on the
 * real day; a `--port` that is not a port throws for the same reason.
 */
export const splitPreviewArgs = (argv: readonly string[]): PreviewArgs => {
  const [slug, ...args] = argv
  const clock = takeValueFlag(args, '--clock', '2026-09-24T10:00:00+02:00')
  if (clock.value !== undefined) parseClock(clock.value)
  const port = takeValueFlag(clock.rest, '--port', '5190')
  const noSeed = takeSwitch(port.rest, '--no-seed')
  const fresh = takeSwitch(noSeed.rest, '--fresh')
  return {
    slug,
    clock: clock.value,
    port: parsePort(port.value),
    seed: !noSeed.on,
    fresh: fresh.on,
    passthrough: fresh.rest,
  }
}

/** The environment `--clock` adds to the preview: the engine's variable, or nothing. */
export const devClockEnv = (clock: string | undefined): Readonly<Record<string, string>> =>
  clock === undefined ? {} : { [DEV_CLOCK_ENV]: clock }

/**
 * The dev-mode environment the preview adds: dev mode on, the panel titled with the
 * template's display name, showing the credentials `previewAuthEnv(slug)`
 * provisions. A key the caller's `env` already defines (even as `''`) is left
 * out, so an explicit value — `SOVRIUM_DEV_MODE=off` — wins. No
 * `SOVRIUM_DEV_URL`: the panel renders without its "more info" link.
 */
export const devModeEnv = (
  slug: string,
  displayName: string,
  env: Readonly<Record<string, string | undefined>> = {}
): Readonly<Record<string, string>> => {
  const auth = previewAuthEnv(slug)
  const defaults: Readonly<Record<string, string>> = {
    SOVRIUM_DEV_MODE: 'on',
    SOVRIUM_DEV_NAME: displayName,
    SOVRIUM_DEV_EMAIL: auth.AUTH_ADMIN_EMAIL,
    SOVRIUM_DEV_PASSWORD: auth.AUTH_ADMIN_PASSWORD,
  }
  return Object.fromEntries(Object.entries(defaults).filter(([key]) => env[key] === undefined))
}

/**
 * The password every seeded account without its own `password:` takes: the
 * preview admin's, so the panel's password opens every demo account. An
 * explicit `SOVRIUM_SEED_PASSWORD` in the caller's `env` (even `''`) wins.
 */
export const seedPasswordEnv = (
  slug: string,
  env: Readonly<Record<string, string | undefined>> = {}
): Readonly<Record<string, string>> =>
  env['SOVRIUM_SEED_PASSWORD'] === undefined
    ? { SOVRIUM_SEED_PASSWORD: previewAuthEnv(slug).AUTH_ADMIN_PASSWORD }
    : {}

/** The dev value the preview gives a required template variable: fixed, so a person can type it. */
export const requiredEnvPlaceholder = (slug: string, key: string): string =>
  `dev-preview-${slug}-${key.toLowerCase()}`

/**
 * A placeholder for every required variable the caller's `env` leaves unset.
 * Unset is the engine's reading: absent or `''` (`validateRequiredEnvVars`), so
 * a key the caller exports with a value wins and an empty one does not leave
 * the preview unbootable.
 */
export const requiredEnvDefaults = (
  slug: string,
  requiredNames: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {}
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    requiredNames
      .filter((key) => env[key] === undefined || env[key] === '')
      .map((key) => [key, requiredEnvPlaceholder(slug, key)])
  )

/**
 * The variables the template's config needs set to boot, read through the
 * engine's own loader and rule. A config that does not load yields none: the
 * server then reports the real problem itself, which says more than this would.
 */
const templateRequiredEnvNames = async (configPath: string): Promise<readonly string[]> => {
  try {
    const document = await loadSchemaFromFile(configPath)
    return requiredEnvNamesOf(document as unknown as Readonly<Record<string, unknown>>)
  } catch {
    return []
  }
}

/**
 * Whether `app.yaml` declares a top-level `auth:` key. Textual on purpose: the
 * config is decoded by the engine, not by this script, and a template with no
 * `auth:` has no admin to create (`admin create` would refuse).
 */
export const declaresAuth = (appYamlText: string): boolean => /^auth\s*:/m.test(appYamlText)

/** One sign-in account `seed/users.yaml` creates. */
export interface SeedAccount {
  readonly email: string
  /** False when the entry carries its own `password:`. */
  readonly sharesPassword: boolean
}

/**
 * The sign-in accounts a `seed/users.yaml` creates, in file order. Pending
 * invitations (`invited: true`) are left out: they cannot sign in. Text that
 * does not parse, or has no `users:` list, yields none — the banner is never
 * a reason for a preview not to boot.
 */
export const seedAccountsOf = (usersYamlText: string | undefined): readonly SeedAccount[] => {
  try {
    const doc = Bun.YAML.parse(usersYamlText ?? '') as { readonly users?: unknown } | null
    const users = Array.isArray(doc?.users) ? (doc.users as readonly unknown[]) : []
    return users.flatMap((entry) => {
      if (typeof entry !== 'object' || entry === null) return []
      const user = entry as Readonly<Record<string, unknown>>
      if (typeof user['email'] !== 'string' || user['invited'] === true) return []
      return [{ email: user['email'], sharesPassword: user['password'] === undefined }]
    })
  } catch {
    return []
  }
}

/** What one `sovrium seed --report` run wrote, totalled for the banner. */
export interface SeedSummary {
  readonly tablesSeeded: number
  readonly tablesSkipped: number
  readonly recordsCreated: number
}

/**
 * Total a `sovrium seed --report` file: the tables seeded, the tables skipped
 * because they already held rows, and the records created. `undefined` when
 * the text is not a report (a refused run writes `{ "error": … }`).
 */
export const summariseSeedReport = (reportText: string | undefined): SeedSummary | undefined => {
  try {
    const report = JSON.parse(reportText ?? '') as { readonly tables?: unknown }
    if (!Array.isArray(report.tables)) return undefined
    const tables = report.tables as readonly {
      readonly outcome?: unknown
      readonly created?: unknown
    }[]
    return {
      tablesSeeded: tables.filter((t) => t.outcome === 'seeded').length,
      tablesSkipped: tables.filter((t) => t.outcome === 'skipped').length,
      recordsCreated: tables.reduce(
        (sum, t) => sum + (typeof t.created === 'number' ? t.created : 0),
        0
      ),
    }
  } catch {
    return undefined
  }
}

/** The banner's `seed` line for a run that completed. */
export const seedSummaryLine = (summary: SeedSummary): string => {
  const skipped = `${summary.tablesSkipped} ${summary.tablesSkipped === 1 ? 'table' : 'tables'} already had rows`
  if (summary.tablesSeeded === 0) return `nothing new: ${skipped}`
  const seeded = `seeded ${summary.recordsCreated} records into ${summary.tablesSeeded} tables`
  return summary.tablesSkipped === 0 ? seeded : `${seeded}; ${skipped}`
}

/** What this boot does about the template's demo data. */
export type SeedDecision = 'seed' | 'already-seeded' | 'opted-out' | 'no-seed-dir'

/**
 * Decide the seed step. A template with no `seed/` has nothing to load; a dir
 * already carrying the marker was seeded once and is left as the person left
 * it; `--no-seed` skips. The preview admin is created whenever the decision is
 * not `already-seeded` (see the header) — it is what keeps the panel truthful.
 */
export const seedDecision = (input: {
  readonly seed: boolean
  readonly hasSeedDir: boolean
  readonly markerPresent: boolean
}): SeedDecision =>
  !input.hasSeedDir
    ? 'no-seed-dir'
    : input.markerPresent
      ? 'already-seeded'
      : input.seed
        ? 'seed'
        : 'opted-out'

/**
 * The template's `name` in `src/templates/catalog.json`, or the slug when the
 * catalogue is unreadable or has no name for it — a preview never fails to boot
 * over its panel title.
 */
export const templateDisplayName = (slug: string, catalogText: string | undefined): string => {
  try {
    const catalog = JSON.parse(catalogText ?? '') as Record<string, { readonly name?: unknown }>
    const name = catalog[slug]?.name
    return typeof name === 'string' && name.trim() !== '' ? name : slug
  } catch {
    return slug
  }
}

const readText = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf-8')
  } catch {
    return undefined
  }
}

/**
 * The template slug a typed name means: the slug itself, or another name the one
 * template answers to (a former slug, a tool whose data it receives). `undefined` when
 * no template answers to it, or several do. Pure.
 */
export const resolveTemplateSlug = (
  typed: string,
  slugs: readonly string[],
  namesOf: (slug: string) => readonly string[] = templateNamesOf
): { readonly slug: string; readonly renamedFrom?: string } | undefined => {
  if (slugs.includes(typed)) return { slug: typed }
  const [slug, ...others] = slugs.filter((candidate) => namesOf(candidate).includes(typed))
  return slug !== undefined && others.length === 0 ? { slug, renamedFrom: typed } : undefined
}

const usage = (slugs: readonly string[], unknown?: string): never => {
  const lead =
    unknown === undefined
      ? 'Usage: [SOVRIUM_DEV_MODE=off] bun run app:template <slug> [--clock <iso>] [--port <n>] [--no-seed] [--fresh] [-- <extra sovrium start args>]'
      : `Unknown template: ${unknown}`
  printStderr(`${lead}\n\nAvailable templates (${slugs.length}):`)
  slugs.forEach((slug, index) => {
    printStderr(`  ${String(PORT_BASE + index + 1).padStart(5)}  ${slug}`)
  })
  process.exit(1)
}

/** Run one engine verb to completion, captured. Never throws: the caller reads the result. */
const runEngineVerb = (args: readonly string[], env: Record<string, string>) =>
  Effect.runPromise(
    spawn(['bun', 'run', 'src/cli/index.ts', ...args], {
      throwOnError: false,
      timeout: PROVISION_TIMEOUT_MS,
      env,
    }).pipe(
      Effect.provide(CommandServiceLive),
      Effect.match({
        onFailure: (error) => ({ ok: false, output: String(error) }),
        onSuccess: (result) => ({
          ok: result.exitCode === 0 && result.signal === null,
          output: `${result.stdout}${result.stderr}`.trim(),
        }),
      })
    )
  )

const indented = (text: string): string =>
  text
    .split('\n')
    .map((line) => `            ${line}`)
    .join('\n')

/** Step 1 of the header: the preview admin, before any seeded user can block the bootstrap. */
const ensurePreviewAdmin = async (input: {
  readonly configPath: string
  readonly dataDir: string
  readonly slug: string
  readonly env: Record<string, string>
}): Promise<void> => {
  const auth = previewAuthEnv(input.slug)
  const result = await runEngineVerb(
    [
      'admin',
      'create',
      auth.AUTH_ADMIN_EMAIL,
      input.configPath,
      '--password',
      auth.AUTH_ADMIN_PASSWORD,
    ],
    input.env
  )
  if (result.ok) {
    const created = result.output.includes('Created admin user')
    console.log(`  admin     ${created ? 'created' : 'already present'}: ${auth.AUTH_ADMIN_EMAIL}`)
    return
  }
  printStderr(
    `  warning: could not create ${auth.AUTH_ADMIN_EMAIL}; the panel's credentials may not sign in.\n` +
      `           Fix: bun run app:template ${input.slug} --fresh   (deletes ${input.dataDir})\n` +
      indented(result.output)
  )
}

/** Steps 2 and 3 of the header: load `seed/`, then mark the dir. */
const seedTemplate = async (input: {
  readonly configPath: string
  readonly dataDir: string
  readonly env: Record<string, string>
}): Promise<void> => {
  const reportPath = join(input.dataDir, 'preview-seed-report.json')
  const result = await runEngineVerb(
    ['seed', input.configPath, '--report', resolve(reportPath)],
    input.env
  )
  const summary = summariseSeedReport(readText(reportPath))
  if (!result.ok || summary === undefined) {
    printStderr(
      '  warning: seeding failed; the preview boots without its demo data and retries next boot.\n' +
        indented(result.output)
    )
    return
  }
  writeFileSync(
    join(input.dataDir, SEEDED_MARKER),
    `${JSON.stringify({ seededAt: new Date().toISOString(), ...summary }, undefined, 2)}\n`
  )
  console.log(`  seed      ${seedSummaryLine(summary)}`)
}

/** The banner's `seed` line for every decision that runs nothing. */
const SEED_SKIP_LINES: Readonly<Record<Exclude<SeedDecision, 'seed'>, string>> = {
  'already-seeded': 'already seeded on an earlier boot (--fresh to start over)',
  'opted-out': 'skipped (--no-seed)',
  'no-seed-dir': 'skipped (this template ships no seed/ folder)',
}

const printSeedAccounts = (slug: string, decision: SeedDecision, configDir: string): void => {
  if (decision === 'no-seed-dir' || decision === 'opted-out') return
  const accounts = seedAccountsOf(readText(join(configDir, 'seed', 'users.yaml')))
  if (accounts.length === 0) return
  const password = Bun.env.SOVRIUM_SEED_PASSWORD ?? previewAuthEnv(slug).AUTH_ADMIN_PASSWORD
  console.log(`  accounts  seeded, each signing in with ${password}:`)
  accounts.forEach((account) => {
    const note = account.sharesPassword ? '' : '  (own password, in seed/users.yaml)'
    console.log(`            ${account.email}${note}`)
  })
}

const main = async (): Promise<void> => {
  const slugs = await discoverTemplateSlugs()
  if (slugs.length === 0) {
    printStderr(`No templates found under ${TEMPLATES_DIR}/ — is the tree intact?`)
    process.exit(1)
  }

  const parsed = (() => {
    try {
      return splitPreviewArgs(process.argv.slice(2))
    } catch (error) {
      printStderr(error instanceof Error ? error.message : String(error))
      return process.exit(1)
    }
  })()
  const { slug: typed, clock, passthrough } = parsed
  // `return` is load-bearing, not decoration: `usage` returns `never`, but TS
  // narrows on a never-returning call only when the VARIABLE carries the type
  // annotation, not when the arrow's return type does. Without the `return`,
  // `typed` stays `string | undefined` and every use below is a type error.
  if (typed === undefined || typed === '--help' || typed === '-h') return usage(slugs)

  const resolved = resolveTemplateSlug(typed, slugs)
  if (resolved === undefined) return usage(slugs, typed)
  const { slug } = resolved
  if (resolved.renamedFrom !== undefined) {
    printStderr(`note: \`${resolved.renamedFrom}\` is now the template \`${slug}\``)
  }
  const index = slugs.indexOf(slug)

  const port = parsed.port ?? PORT_BASE + index + 1
  const configDir = join(TEMPLATES_DIR, slug)
  const configPath = join(configDir, 'app.yaml')
  // Built from a slug `discoverTemplateSlugs` returned, never from raw input,
  // so `--fresh` can only ever delete one template's own gitignored dir.
  const dataDir = join(configDir, '.sovrium')
  const auth = previewAuthEnv(slug)
  const devEnv = devModeEnv(
    slug,
    templateDisplayName(slug, readText(join(TEMPLATES_DIR, 'catalog.json'))),
    process.env
  )

  console.log(`\n  ${slug}  →  http://localhost:${port}`)
  console.log(`  config    ${configPath}`)
  console.log(`  data dir  ${dataDir}  (gitignored)`)
  if (parsed.fresh && existsSync(dataDir)) {
    rmSync(dataDir, { recursive: true, force: true })
    console.log(`  fresh     deleted ${dataDir} (--fresh)`)
  }
  console.log(`  sign in   ${auth.AUTH_ADMIN_EMAIL} / ${auth.AUTH_ADMIN_PASSWORD}`)
  const requiredEnv = requiredEnvDefaults(
    slug,
    await templateRequiredEnvNames(configPath),
    process.env
  )
  Object.entries(requiredEnv).forEach(([key, value]) => {
    console.log(`  env       ${key}=${value}  (dev placeholder; export ${key} to override)`)
  })
  if (clock !== undefined)
    console.log(
      `  clock     ${DEV_CLOCK_ENV}=${clock}  (server; pass the same --clock to the harness)`
    )

  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PORT: String(port),
    // Keeps the SQLite db, lock file and uploads beside the template
    // instead of at the repo root — a stray root `.sovrium/output.css`
    // makes the CLI banner and building-static specs flake.
    SOVRIUM_DATA_DIR: dataDir,
    ...auth,
    ...requiredEnv,
    ...devEnv,
    ...seedPasswordEnv(slug, process.env),
    ...devClockEnv(clock),
  }

  const decision = seedDecision({
    seed: parsed.seed,
    hasSeedDir: existsSync(join(configDir, 'seed')),
    markerPresent: existsSync(join(dataDir, SEEDED_MARKER)),
  })
  if (decision !== 'already-seeded' && declaresAuth(readText(configPath) ?? ''))
    await ensurePreviewAdmin({ configPath, dataDir, slug, env })
  if (decision === 'seed') await seedTemplate({ configPath, dataDir, env })
  else console.log(`  seed      ${SEED_SKIP_LINES[decision]}`)
  printSeedAccounts(slug, decision, configDir)
  console.log('')
  if (clock !== undefined && !existsSync(ENGINE_DEV_CLOCK_READER))
    printStderr(
      `  note: this engine does not read ${DEV_CLOCK_ENV} yet (${ENGINE_DEV_CLOCK_READER} ` +
        'is absent) — the server runs on the real clock; only the browser side is pinned.\n'
    )

  // Installed only now, around the long-lived child: before this point the
  // default (exit) is right, since every provisioning spawn is bounded by its
  // own timeout. From here, a signal must stop the server, not orphan it.
  const abort = new AbortController()
  const relay = createSignalRelay(() => abort.abort())
  RELAYED_SIGNALS.forEach((signal) => process.on(signal, () => relay.receive(signal)))

  const exit = await Effect.runPromiseExit(
    spawn(['bun', 'run', 'src/cli/index.ts', 'start', configPath, '--watch', ...passthrough], {
      inherit: true,
      throwOnError: false,
      timeout: PREVIEW_TIMEOUT_MS,
      killGraceMs: PREVIEW_KILL_GRACE_MS,
      env,
    }).pipe(Effect.provide(CommandServiceLive)),
    { signal: abort.signal }
  )

  const signalled = relay.received()
  if (signalled !== undefined) process.exit(signalExitCode(signalled))
  if (!Exit.isSuccess(exit)) {
    printStderr(Cause.pretty(exit.cause))
    process.exit(1)
  }
  // `CommandResult.exitCode` already applies Bun's own 128+signum convention,
  // but this wrapper keeps the ORIGINAL `node:child_process` behaviour rather
  // than passing that number through: any signal death reports 1, matching
  // `child.on('exit', (code, signal) => ...)` above before this conversion.
  process.exit(exit.value.signal !== null ? 1 : exit.value.exitCode)
}

if (import.meta.main) await main()
