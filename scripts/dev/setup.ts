#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run setup [--role contributor|maintainer]` — the one command after a clone.
 *
 *   1. Bun against the version `package.json` pins; a mismatch stops here.
 *   2. The role (`scripts/lib/checkout-role.ts`): `contributor` unless one is
 *      declared already, or `--role` names one.
 *   3. `bun install --frozen-lockfile`, then Playwright's Chromium.
 *   4. `.env.local`: E2E helper ports no other worktree of this clone uses.
 *   5. For a contributor, `.claude/settings.local.json`
 *      (`scripts/lib/claude-local-settings.ts`).
 *   6. `bun run doctor`, whose exit code is this command's.
 *
 * Run it again at any time: it only adds what is missing, and never changes a
 * value the person set. It asks nothing, reads no secret, and uses the network
 * for the two installs only.
 *
 * It imports nothing outside `node:` and dependency-free siblings, because it is
 * what creates `node_modules`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { bunPin, checkBun, renderCheck } from '../lib/checkout-checks'
import { isRole, readCheckoutRole, writeCheckoutRole } from '../lib/checkout-role'
import { completeLocalSettings } from '../lib/claude-local-settings'
import { claimHelperPorts, completeEnvLocal, missingPortKeys } from '../lib/helper-ports'
import { readRepoFacts } from '../lib/worktree-facts'
import type { CheckoutRole, Role } from '../lib/checkout-role'

const ROOT = resolve(import.meta.dir, '..', '..')

const USAGE = `Usage: bun run setup [--role contributor|maintainer]
  Prepares a clone: dependencies, the E2E browser, helper ports, your role.
  Safe to run again. \`bun run doctor\` checks the same things and changes nothing.`

const OPTIONAL = `Optional, and not installed here:
  Docker        only to run E2E specs yourself: the harness starts Postgres, a mailbox and
                object storage in containers. Without it, CI runs them on your pull request.
  Claude Code   the agents, hooks and rules under .claude/ load when you start it here.
  vendor/       \`bun run vendor:fetch\` brings the sources of Bun, Effect, Hono, Drizzle and
                Better Auth, to look things up in. No command here needs them.`

const print = (line: string): void => void process.stdout.write(`${line}\n`)

/** The role this run leaves declared, and whether the file must be written. Pure. */
export const nextRole = (
  current: Pick<CheckoutRole, 'role' | 'source'>,
  asked: Role | undefined
): { readonly role: Role; readonly write: boolean } => {
  const role = asked ?? current.role
  return { role, write: current.source !== 'declared' || current.role !== role }
}

export type SetupArgs = { readonly role: Role | undefined } | 'help' | { readonly error: string }

/** Pure. */
export const parseSetupArgs = (argv: readonly string[]): SetupArgs => {
  if (argv.includes('--help') || argv.includes('-h')) return 'help'
  const [first, second, ...rest] = argv.flatMap((arg) =>
    arg.startsWith('--role=') ? ['--role', arg.slice('--role='.length)] : [arg]
  )
  if (first === undefined) return { role: undefined }
  if (first !== '--role') return { error: `unknown argument "${first}"` }
  if (!isRole(second)) return { error: '--role is `contributor` or `maintainer`' }
  return rest.length === 0 ? { role: second } : { error: `unknown argument "${rest[0]}"` }
}

/**
 * The browser install. Root on Linux also gets the system libraries; for anyone
 * else that step needs `sudo`, so it is left to the fix `doctor` prints. Pure.
 */
export const browserInstall = (platform: string, uid: number | undefined): readonly string[] => [
  'bunx',
  'playwright',
  'install',
  ...(platform === 'linux' && uid === 0 ? ['--with-deps'] : []),
  'chromium',
]

const readIfAny = (path: string): string | undefined =>
  existsSync(path) ? readFileSync(path, 'utf8') : undefined

/** Run a step in the checkout, its output shown. Returns whether it succeeded. */
const runStep = (argv: readonly string[]): boolean => {
  print(`\n$ ${argv.join(' ')}`)
  const { exitCode } = Bun.spawnSync([...argv], {
    cwd: ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  return exitCode === 0
}

const setUpRole = (asked: Role | undefined): Role => {
  const current = readCheckoutRole(ROOT)
  const { role, write } = nextRole(current, asked)
  if (current.source === 'malformed') print(`Role: ${current.path} was unreadable, rewritten.`)
  if (write && current.path !== undefined) writeCheckoutRole(current.path, role)
  print(
    role === 'contributor'
      ? 'Role: contributor. Your agent pushes to your fork only, never upstream, no tag, no release.'
      : 'Role: maintainer.'
  )
  return role
}

const setUpPorts = (): void => {
  const path = join(ROOT, '.env.local')
  const existing = readIfAny(path)
  if (existing !== undefined && missingPortKeys(existing).length === 0)
    return print('.env.local: already sets the E2E helper ports, left as it is.')
  const facts = readRepoFacts(ROOT)
  const claim =
    facts === undefined
      ? undefined
      : claimHelperPorts([facts.primary, ...facts.linkedWorktrees], facts.primary)
  if (claim === undefined) return print('.env.local: no free port block, left as it is.')
  try {
    writeFileSync(path, completeEnvLocal(existing, claim.ports) ?? '')
  } finally {
    claim.release()
  }
  print(`.env.local: E2E helper ports ${claim.ports.join(', ')} (only the missing ones are added).`)
}

/** Claude Code reads the main checkout's copy in every linked worktree, so that is where it goes. */
const setUpClaude = (): void => {
  const dir = join(readRepoFacts(ROOT)?.primary ?? ROOT, '.claude')
  const path = join(dir, 'settings.local.json')
  const next = completeLocalSettings(readIfAny(path))
  if (next.kind === 'unchanged') return print(`${path}: already set, left as it is.`)
  if (next.kind === 'malformed')
    return print(`${path}: not the expected JSON, left as it is. Fix it and run this again.`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path, next.text)
  print(`${path}: agents run on your session's own model, and the two maintainer agents are off.`)
}

const main = (): number => {
  const args = parseSetupArgs(process.argv.slice(2))
  if (args === 'help') {
    print(USAGE)
    return 0
  }
  if ('error' in args) {
    process.stderr.write(`setup: ${args.error}\n${USAGE}\n`)
    return 2
  }
  const bun = checkBun(Bun.version, bunPin(readFileSync(join(ROOT, 'package.json'), 'utf8')))
  if (bun.status !== 'ok') print(renderCheck(bun))
  if (bun.status === 'fail') return 1

  const role = setUpRole(args.role)
  if (!runStep(['bun', 'install', '--frozen-lockfile'])) {
    process.stderr.write('setup: the dependencies did not install; see the error above.\n')
    return 1
  }
  if (!runStep(browserInstall(process.platform, process.getuid?.())))
    process.stderr.write('setup: the E2E browser did not install; `bun run doctor` says more.\n')
  print('')
  setUpPorts()
  if (role === 'contributor') setUpClaude()
  print(`\n${OPTIONAL}\n`)
  return runStep(['bun', 'run', 'scripts/dev/doctor.ts']) ? 0 : 1
}

if (import.meta.main) process.exit(main())
