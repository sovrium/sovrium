#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run doctor` — is this clone ready to work in? Read-only.
 *
 * It reads the facts and prints what `scripts/lib/checkout-checks.ts` decides
 * about them, each problem with its fix. Exit 1 when something fails, 0 when
 * there are only warnings. `bun run setup` ends with it.
 *
 * It runs on a clone with no `node_modules`, so it imports nothing outside
 * `node:` and dependency-free siblings; Playwright is asked where its browser is
 * in a child process.
 */

import { existsSync, readFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import {
  bunPin,
  checkBrowser,
  checkBun,
  checkClaudeCode,
  checkClone,
  checkDocker,
  checkEnvLocal,
  checkGit,
  checkHooks,
  checkMemory,
  checkRole,
  checkVendor,
  exitCodeOf,
  hookCommands,
  renderCheck,
} from '../lib/checkout-checks'
import { pushUrls, readCheckoutRole } from '../lib/checkout-role'
import { readCopies } from '../lib/vendored-snapshots'
import { gitOutput, readRepoFacts } from '../lib/worktree-facts'
import type { BrowserFacts, Check, CloneFacts, HookRun } from '../lib/checkout-checks'
import type { CheckoutRole } from '../lib/checkout-role'

const ROOT = resolve(import.meta.dir, '..', '..')

interface Ran {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/** Run a command in the checkout; one that cannot start or outlives `timeout` has failed. */
const run = (argv: readonly string[], stdin = '', timeout = 20_000): Ran => {
  try {
    const result = Bun.spawnSync([...argv], {
      cwd: ROOT,
      env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
      stdin: Buffer.from(stdin),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout,
    })
    return {
      exitCode: result.exitCode ?? 1,
      stdout: result.stdout.toString().trim(),
      stderr: result.stderr.toString().trim(),
    }
  } catch (error) {
    return { exitCode: 127, stdout: '', stderr: String(error) }
  }
}

const readIfAny = (path: string): string | undefined =>
  existsSync(path) ? readFileSync(path, 'utf8') : undefined

const cloneFacts = (role: CheckoutRole): CloneFacts => ({
  role,
  primary: readRepoFacts(ROOT)?.primary,
  shallow: gitOutput(['rev-parse', '--is-shallow-repository'], ROOT) === 'true',
  hasMain: gitOutput(['rev-parse', '--verify', '--quiet', 'refs/heads/main'], ROOT) !== undefined,
  hasMergeBase: gitOutput(['merge-base', 'HEAD', 'refs/heads/main'], ROOT) !== undefined,
  remotes: (gitOutput(['remote'], ROOT) ?? '')
    .split('\n')
    .filter((name) => name !== '')
    .map((name) => ({ name, pushUrls: pushUrls(name, ROOT, gitOutput) })),
})

const browserFacts = (): BrowserFacts => {
  // Without `--no-install`, Bun downloads a missing package to answer.
  const asked = run([
    'bun',
    '--no-install',
    '-e',
    "import { chromium } from '@playwright/test'; console.log(chromium.executablePath())",
  ])
  const path = asked.exitCode === 0 ? asked.stdout : undefined
  const present = path !== undefined && existsSync(path)
  const started = present ? run([path, '--version']) : undefined
  return {
    path,
    present,
    startError:
      started === undefined || started.exitCode === 0
        ? undefined
        : (started.stderr.split('\n')[0] ?? `exit ${started.exitCode}`),
  }
}

/** Every wired hook, on an empty payload: each must do nothing and exit 0. */
const hookRuns = (): readonly HookRun[] =>
  hookCommands(readFileSync(join(ROOT, '.claude', 'settings.json'), 'utf8')).map((command) => {
    const { exitCode, stderr } = run(['sh', '-c', command], '{}')
    return { command, exitCode, stderr }
  })

const versionOf = (binary: string): string | undefined => {
  if (Bun.which(binary) === null) return undefined
  const { exitCode, stdout } = run([binary, '--version'])
  return exitCode === 0 ? /\d+(?:\.\d+)+/.exec(stdout)?.[0] : undefined
}

const main = (): number => {
  const role = readCheckoutRole(ROOT)
  const installed = existsSync(join(ROOT, 'node_modules', 'effect', 'package.json'))
  const dependencies: Check = installed
    ? { title: 'Dependencies', status: 'ok', detail: 'installed' }
    : { title: 'Dependencies', status: 'fail', detail: 'not installed', fix: 'bun run setup' }
  const checks: readonly Check[] = [
    checkBun(Bun.version, bunPin(readFileSync(join(ROOT, 'package.json'), 'utf8'))),
    checkGit(versionOf('git')),
    ...checkClone(cloneFacts(role)),
    checkRole(role),
    dependencies,
    checkBrowser(browserFacts()),
    checkEnvLocal(readIfAny(join(ROOT, '.env.local'))),
    checkHooks(hookRuns()),
    checkMemory(totalmem(), freemem()),
    checkDocker(Bun.which('docker') !== null, () => run(['docker', 'info']).exitCode === 0),
    checkClaudeCode(versionOf('claude'), role),
    checkVendor(readCopies(ROOT)),
  ]
  const failed = checks.filter((check) => check.status === 'fail').length
  const warned = checks.filter((check) => check.status === 'warn').length
  process.stdout.write(
    `${checks.map(renderCheck).join('\n')}\n\n` +
      (failed > 0
        ? `Not ready: ${failed} to fix.\n`
        : `Ready${warned > 0 ? `, with ${warned} warning(s)` : ''}. Next: bun run worktree new <type>/<slug>\n`)
  )
  return exitCodeOf(checks)
}

if (import.meta.main) process.exit(main())
