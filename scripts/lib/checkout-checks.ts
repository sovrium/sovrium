/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The checks `bun run setup` and `bun run doctor` share: what a clone needs to
 * be worked in, each failure carrying its fix. Pure; the callers read the facts.
 *
 * Imports nothing outside dependency-free siblings: both commands run on a fresh
 * clone, before `node_modules` exists.
 */

import { isUpstreamUrl } from './checkout-role'
import { FORCE_MODEL_SINCE } from './claude-local-settings'
import { missingPortKeys } from './helper-ports'
import { tagOf, VENDOR_DIR } from './vendored-snapshots'
import type { CheckoutRole } from './checkout-role'
import type { CopyReading } from './vendored-snapshots'

export interface Check {
  readonly title: string
  /** `fail` stops work; `warn` limits it; `ok` needs nothing. */
  readonly status: 'ok' | 'warn' | 'fail'
  readonly detail: string
  readonly fix?: string
}

/** The oldest git answering `rev-parse --path-format=absolute`, which every hook asks. */
export const MIN_GIT = '2.31.0'

/** What the heavy gates' largest compiler heap leaves room beside, in GiB. */
export const HEAVY_GATES_GIB = 16

const parts = (version: string): readonly number[] =>
  (/\d+(?:\.\d+)*/.exec(version)?.[0] ?? '').split('.').map(Number)

/** Negative, zero or positive, as `a` is older than, equal to or newer than `b`. */
export const compareVersions = (a: string, b: string): number => {
  const [left, right] = [parts(a), parts(b)]
  for (let k = 0; k < 3; k += 1) {
    const delta = (left[k] ?? 0) - (right[k] ?? 0)
    if (delta !== 0) return delta
  }
  return 0
}

/** The Bun version `package.json` pins in `packageManager`. */
export const bunPin = (packageJson: string): string | undefined =>
  /"packageManager"\s*:\s*"bun@([^"+]+)/.exec(packageJson)?.[1]

export const checkBun = (actual: string, pin: string | undefined): Check => {
  const title = 'Bun'
  if (pin === undefined)
    return { title, status: 'fail', detail: 'package.json pins no Bun version (packageManager)' }
  if (actual === pin) return { title, status: 'ok', detail: `${actual}, the pinned version` }
  const fix = `curl -fsSL https://bun.sh/install | bash -s "bun-v${pin}"`
  const [have, want] = [parts(actual), parts(pin)]
  // A newer patch of the same minor reads the same lockfile; anything else may not.
  const samePatchLine =
    have[0] === want[0] && have[1] === want[1] && compareVersions(actual, pin) > 0
  return {
    title,
    status: samePatchLine ? 'warn' : 'fail',
    detail: `${actual} is running, ${pin} is pinned in package.json`,
    fix,
  }
}

export const checkGit = (version: string | undefined): Check =>
  version === undefined
    ? { title: 'git', status: 'fail', detail: 'not found', fix: 'Install git and run this again.' }
    : compareVersions(version, MIN_GIT) < 0
      ? {
          title: 'git',
          status: 'fail',
          detail: `${version} is too old for the worktree tools`,
          fix: `Install git ${MIN_GIT} or later.`,
        }
      : { title: 'git', status: 'ok', detail: version }

export interface CloneFacts {
  readonly role: CheckoutRole
  /** The primary checkout, `undefined` when the git directory is not a plain `.git`. */
  readonly primary: string | undefined
  readonly shallow: boolean
  readonly hasMain: boolean
  /** Whether git finds where this branch left `main`. */
  readonly hasMergeBase: boolean
  /** Every remote and the URLs a push to it can reach. */
  readonly remotes: readonly { readonly name: string; readonly pushUrls: readonly string[] }[]
}

/**
 * Whether this clone can hand back a pull request: a layout the worktree tools
 * read, a `main` to measure against, and for a contributor a remote that is not
 * the upstream (the maintainer's clone needs none).
 */
export const checkClone = (facts: CloneFacts): readonly Check[] => {
  const title = 'Clone'
  const checks: Check[] = []
  if (facts.primary === undefined)
    checks.push({
      title,
      status: 'fail',
      detail: 'no plain `.git` directory: a bare or separate-git-dir clone has no worktree support',
      fix: 'Clone again with a plain `git clone <your fork>`.',
    })
  // A partial history that still reaches the merge base works today; a contributor's
  // `clone --depth` stops reaching it at the first fetch.
  if (facts.shallow && (!facts.hasMergeBase || facts.role.role === 'contributor'))
    checks.push({
      title,
      status: facts.hasMergeBase ? 'warn' : 'fail',
      detail: 'shallow history: `gates:lane` must find where a branch left `main`',
      fix: 'git fetch --unshallow',
    })
  if (!facts.hasMain)
    checks.push({
      title,
      status: 'fail',
      detail: 'no local `main`: worktrees are cut from it and the gates measure against it',
      fix: 'git fetch origin main:main',
    })
  const fork = facts.remotes.find((remote) => !remote.pushUrls.some(isUpstreamUrl))
  if (facts.role.role === 'contributor' && fork === undefined)
    checks.push({
      title,
      status: 'warn',
      detail: 'no fork among the remotes, and a contributor never pushes upstream',
      fix: 'gh repo fork --remote   (or: git remote add fork <your fork URL>)',
    })
  if (checks.length > 0) return checks
  const pushes = facts.role.role === 'contributor' ? `, pushes go to "${fork?.name}"` : ''
  return [{ title, status: 'ok', detail: `${facts.primary}${pushes}` }]
}

export const checkRole = (role: CheckoutRole): Check =>
  role.source === 'declared'
    ? { title: 'Role', status: 'ok', detail: role.role }
    : {
        title: 'Role',
        status: role.source === 'absent' ? 'warn' : 'fail',
        detail: `${role.source}, read as contributor${role.path === undefined ? '' : ` (${role.path})`}`,
        fix: 'bun run setup',
      }

export const checkEnvLocal = (text: string | undefined): Check => {
  const missing = missingPortKeys(text ?? '')
  return missing.length === 0
    ? { title: '.env.local', status: 'ok', detail: 'the three E2E helper ports are set' }
    : {
        title: '.env.local',
        status: 'warn',
        detail: `${missing.join(', ')} not set: two checkouts running E2E at once would collide`,
        fix: 'bun run setup',
      }
}

const gib = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1)

export const checkMemory = (totalBytes: number, freeBytes: number): Check => {
  const detail = `${gib(totalBytes)} GiB, ${gib(freeBytes)} GiB free now`
  const scope = "`bun run gates:lane` is a contributor's gate, and CI runs the heavy ones"
  // A machine sold as 16 GB reports a little less than 16 GiB.
  return totalBytes >= (HEAVY_GATES_GIB - 1) * 1024 ** 3
    ? { title: 'Memory', status: 'ok', detail: `${detail}; ${scope}` }
    : {
        title: 'Memory',
        status: 'warn',
        detail: `${detail}; the heavy gates want ${HEAVY_GATES_GIB} GB or more. ${scope}`,
        fix: 'Nothing to install. If `gates:lane` runs out of memory, say so in the pull request: CI repeats every step.',
      }
}

export interface BrowserFacts {
  /** Where Playwright expects Chromium; `undefined` when Playwright is not installed. */
  readonly path: string | undefined
  readonly present: boolean
  /** What starting it with `--version` said, when it failed. */
  readonly startError: string | undefined
}

export const checkBrowser = (facts: BrowserFacts): Check => {
  const title = 'E2E browser'
  if (facts.path === undefined)
    return { title, status: 'fail', detail: 'Playwright is not installed', fix: 'bun run setup' }
  if (!facts.present)
    return { title, status: 'fail', detail: `no Chromium at ${facts.path}`, fix: 'bun run setup' }
  return facts.startError === undefined
    ? { title, status: 'ok', detail: 'Chromium, the version Playwright pins' }
    : {
        title,
        status: 'fail',
        detail: `Chromium does not start: ${facts.startError}`,
        fix: 'sudo env "PATH=$PATH" bunx playwright install-deps chromium',
      }
}

/** Every hook command a settings file wires, once each, in file order. */
export const hookCommands = (settings: string): readonly string[] => {
  const parsed = JSON.parse(settings) as {
    readonly hooks?: Readonly<
      Record<string, readonly { readonly hooks: readonly { readonly command?: string }[] }[]>
    >
  }
  const commands = Object.values(parsed.hooks ?? {})
    .flat()
    .flatMap((group) => group.hooks.map((hook) => hook.command))
    .filter((command) => command !== undefined)
  return [...new Set(commands)]
}

export interface HookRun {
  readonly command: string
  readonly exitCode: number
  readonly stderr: string
}

/**
 * Hooks run on an empty payload, which each of them must answer with silence and
 * exit 0. `|| true` hides a script that cannot even load, so stderr counts too.
 */
export const checkHooks = (runs: readonly HookRun[]): Check => {
  const title = 'Claude Code hooks'
  const broken = runs.filter((run) => run.exitCode !== 0 || run.stderr.trim() !== '')
  const [first] = broken
  if (first === undefined)
    return { title, status: 'ok', detail: `${runs.length} hooks run on this machine` }
  const script = /scripts\/hooks\/[\w-]+\.ts/.exec(first.command)?.[0] ?? first.command
  const said = first.stderr.trim().split('\n')[0] ?? ''
  return {
    title,
    status: 'fail',
    detail: `${broken.length} of ${runs.length} do not run, first ${script}: exit ${first.exitCode} ${said}`,
    fix: 'bun run setup (a hook needs the installed dependencies), then run this again',
  }
}

/** Optional, so never a failure: only an E2E run needs it. */
export const checkDocker = (installed: boolean, answers: () => boolean): Check => {
  const title = 'Docker'
  if (!installed)
    return {
      title,
      status: 'ok',
      detail: 'not installed (optional: CI runs the E2E specs; you need it to run one yourself)',
    }
  return answers()
    ? { title, status: 'ok', detail: 'running, so E2E specs run here' }
    : {
        title,
        status: 'warn',
        detail: 'installed but not answering, so no E2E spec runs here',
        fix: 'Start Docker (or Colima).',
      }
}

/** Optional too: nothing here reads it, an agent looks upstream behaviour up in it. */
export const checkVendor = (copies: readonly CopyReading[]): Check => {
  const title = `${VENDOR_DIR}/`
  const named = (state: CopyReading['state']) => copies.filter((copy) => copy.state === state)
  const [stale, foreign, current] = [named('stale'), named('foreign'), named('current')]
  const only = stale.map(({ snapshot }) => ` --only ${snapshot.name}`).join('')
  if (stale.length > 0)
    return {
      title,
      status: 'warn',
      detail: `not the versions installed: ${stale
        .map(
          ({ snapshot, copy }) => `${snapshot.name} is ${copy?.tag}, the pin is ${tagOf(snapshot)}`
        )
        .join('; ')}`,
      fix: `bun run vendor:fetch${only}`,
    }
  if (foreign.length > 0)
    return {
      title,
      status: 'warn',
      detail: `not fetched by \`vendor:fetch\`, so of an unknown version: ${foreign
        .map(({ snapshot }) => snapshot.name)
        .join(', ')}`,
      fix: 'Move them away, then `bun run vendor:fetch`.',
    }
  return {
    title,
    status: 'ok',
    detail:
      current.length === 0
        ? "not fetched (optional: `bun run vendor:fetch` brings the frameworks' sources to read)"
        : `${current.length} of ${copies.length} upstream sources, at the versions installed`,
  }
}

export const checkClaudeCode = (version: string | undefined, role: CheckoutRole): Check => {
  const title = 'Claude Code'
  if (version === undefined)
    return { title, status: 'ok', detail: 'not installed (optional: any editor or agent works)' }
  return role.role === 'contributor' && compareVersions(version, FORCE_MODEL_SINCE) < 0
    ? {
        title,
        status: 'warn',
        detail: `${version} ignores the setting that keeps agents on your session's model`,
        fix: `claude update   (${FORCE_MODEL_SINCE} or later)`,
      }
    : { title, status: 'ok', detail: version }
}

/** One check as the lines both commands print. */
export const renderCheck = (check: Check): string =>
  [
    `  ${check.status.padEnd(4)}  ${check.title}: ${check.detail}`,
    ...(check.fix === undefined ? [] : [`        fix: ${check.fix}`]),
  ].join('\n')

/** 1 when any check failed; a warning never fails. */
export const exitCodeOf = (checks: readonly Check[]): number =>
  checks.some((check) => check.status === 'fail') ? 1 : 0
