#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Committed-secret guard (Tier-1 quality gate).
 *
 * Two passes, one verdict:
 *
 * - **Content pass** (`check-env-secrets-patterns.ts`): every scannable file — the
 *   whole `git ls-files` set minus `vendor/`, lockfiles and binaries, agent
 *   memory included — is read for provider-prefixed key shapes (private key
 *   blocks, JWTs, Stripe, AWS, GitHub, GitLab, Anthropic, OpenAI, Slack,
 *   SendGrid, Resend, Brevo) and for the three shapes that need an assignment to
 *   be told apart from noise (a Scaleway secret-key UUID, a Forgejo token, a
 *   `*_PASSWORD=` line — commented or not — in an env template, Markdown or YAML).
 * - **Env pass** (below): the key-based rule for tracked `.env*` files.
 *
 * Two ways to run it:
 *
 *   bun run scripts/quality/check-env-secrets.ts                 # tracked files (the quality gate)
 *   bun run scripts/quality/check-env-secrets.ts --dir <path>    # every file under a tree
 *
 * A finding is printed as `file:line — rule`, never with the matched value, so a
 * real hit in a CI or release log does not publish the secret a second time.
 *
 * The env pass:
 *
 * Fails CI when any GIT-TRACKED `.env*` file carries a value that looks like a
 * real secret — i.e. a value for a secret-like key (AUTH_SECRET, *_API_KEY,
 * *_SECRET, *_PASSWORD, *_TOKEN, *_KEY, DATABASE_URL with credentials) that is
 * neither empty nor a recognised placeholder. Placeholders are matched as WHOLE
 * tokens (`<…>`, `change-me`, `your-…`, a `xxx` mask, `dummy`, `example` as a
 * whole segment), never as substrings.
 *
 * Rationale: `.env.example` files are committed as dev-preview templates. They
 * MUST only ever contain placeholders; a real secret pasted into one and
 * committed is exactly the "vibe-coded app leaks credentials" failure mode the
 * pre-launch security baseline (S4) is designed to prevent. Any committed
 * `.env*` that reaches the git index is a template and is held to the
 * placeholder-only contract. The real per-app override is the gitignored
 * `.env.dev` beside the config.
 *
 * Scope: only files actually tracked by git (`git ls-files`) are scanned in the
 * default mode — an operator's local untracked `.env.dev` is never read.
 *
 * Second scope rule: the root `vendor/` is EXCLUDED (`isScannablePath`). It is
 * where `bun run vendor:fetch` puts upstream sources (ADR-031), gitignored, so
 * the rule matters to `--dir`, which walks a folder and not an index: upstream's
 * own templates and dotenv fixtures are full of secret-shaped strings
 * (`LIBSQL_AUTH_TOKEN="ey..."`), and this guard's one remedy, a placeholder, does
 * not exist for a file that is not ours. A file tracked there by force is
 * `Vendored Snapshot Drift`'s to refuse.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import {
  isEnvFilePath,
  isPlaceholderValue,
  isScannablePath,
  scanFileContent,
  type ContentFinding,
} from './check-env-secrets-patterns'

/** Keys whose VALUES must be empty or a recognised placeholder when committed. */
const SECRET_KEY_PATTERNS: readonly RegExp[] = [
  /SECRET/i,
  /PASSWORD/i,
  // `SMTP_PASS` is the canonical abbreviated form (email-config.ts, env/email.ts,
  // 6 of the 19 template .env.example files). `/PASSWORD/i` does not match it,
  // so without this pattern the canonical name is invisible to this guard.
  // (It also appeared in the repo-root PaaS deploy manifests until those were
  // retired.)
  /_PASS$/i,
  /_API_KEY$/i,
  /APIKEY/i,
  /_TOKEN$/i,
  /_KEY$/i,
  /PRIVATE_KEY/i,
  /ACCESS_KEY/i,
  /DATABASE_URL/i,
  /DSN$/i,
]

/** True when `key` names a secret-like value subject to the placeholder rule. */
export const isSecretLikeKey = (key: string): boolean =>
  SECRET_KEY_PATTERNS.some((pattern) => pattern.test(key))

/** One offending line in a committed `.env*` file. */
export interface EnvSecretViolation {
  readonly file: string
  readonly line: number
  readonly key: string
}

/**
 * Scan a single `.env*` file's text content for committed-secret violations.
 * Pure (no I/O) so it is unit-testable. Comments (`#`) and blank / non-`KEY=`
 * lines are ignored here — a commented `*_PASSWORD=` line is the content pass's
 * `password-assignment` rule.
 */
export const scanEnvContent = (file: string, content: string): readonly EnvSecretViolation[] =>
  content.split('\n').flatMap((rawLine, index) => {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) return []
    const eq = line.indexOf('=')
    if (eq <= 0) return []
    const key = line
      .slice(0, eq)
      .trim()
      .replace(/^export\s+/, '')
    const value = line.slice(eq + 1)
    if (!isSecretLikeKey(key)) return []
    if (isPlaceholderValue(value)) return []
    return [{ file, line: index + 1, key }]
  })

/**
 * A finding the gate accepts on purpose. Matched on the path and on the rule's
 * subject — the assigned key where the rule reads one, the pattern id otherwise —
 * never on a line number (lines move) and never on the value (which would put
 * the value in this file, and this file is public).
 *
 * Every entry is a standing decision with a reason. An entry is not a way to go
 * green: the remedy for a real secret is to rotate it and replace the value with
 * a placeholder.
 */
export interface AllowedFinding {
  readonly file: string
  readonly subject: string
  readonly reason: string
}

export const ALLOWED_FINDINGS: readonly AllowedFinding[] = [
  // ── Deliberate, standing ──────────────────────────────────────────────────
  {
    file: 'src/admin/.env.example',
    subject: 'AUTH_ADMIN_PASSWORD',
    reason:
      'the documented sign-in of the local console preview (`bun run app:admin`, ' +
      '.claude/rules/app-preview.md); a loopback-only dev credential',
  },
  // Fixtures whose subject IS a secret-shaped value. Made-up values; the test
  // cannot prove the behaviour without the shape.
  {
    file: 'specs/automations/triggers/webhook-signatures.spec.ts',
    subject: 'stripe-key',
    reason: 'fixture: the signing secret of a simulated Stripe webhook',
  },
  {
    file: 'src/infrastructure/database/repositories/connections/connection-token-repository-live.test.ts',
    subject: 'jwt',
    reason: 'fixture: an unsigned token round-tripped through the encrypted store',
  },
]

/** One reported line, from either pass. */
export interface SecretFinding {
  readonly file: string
  readonly line: number
  /** The key (env pass, password rule) or the pattern id (content pass). */
  readonly subject: string
  readonly rule: string
}

export const isAllowedFinding = (
  finding: SecretFinding,
  allowed: readonly AllowedFinding[] = ALLOWED_FINDINGS
): boolean =>
  allowed.some(
    (entry) =>
      entry.subject === finding.subject &&
      (entry.file.endsWith('/') ? finding.file.startsWith(entry.file) : entry.file === finding.file)
  )

const fromContent = (finding: ContentFinding): SecretFinding => ({
  file: finding.file,
  line: finding.line,
  subject: finding.key ?? finding.patternId,
  rule: finding.patternId,
})

const fromEnv = (violation: EnvSecretViolation): SecretFinding => ({
  file: violation.file,
  line: violation.line,
  subject: violation.key,
  rule: 'env-secret-value',
})

/**
 * Both passes over one file's text, de-duplicated per line (an uncommented
 * `AUTH_ADMIN_PASSWORD=` line is both an env violation and a password
 * assignment; it is reported once) and filtered through the allowlist.
 */
export const scanFile = (
  file: string,
  content: string,
  allowed: readonly AllowedFinding[] = ALLOWED_FINDINGS
): readonly SecretFinding[] => {
  const all = [
    ...(isEnvFilePath(file) ? scanEnvContent(file, content).map(fromEnv) : []),
    ...scanFileContent(file, content).map(fromContent),
  ]
  const seen = new Set<string>()
  return all.filter((finding) => {
    if (isAllowedFinding(finding, allowed)) return false
    const id = `${finding.line}:${finding.subject}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

/**
 * List every git-tracked file, minus what {@link isScannablePath} leaves out. Resolves to `[]` when not in a git repo (`throwOnError: false` plus
 * a catch for the rarer case where `git` itself cannot be spawned) — and the
 * caller FAILS on an empty corpus, so that fallback can never read as clean.
 *
 * Runs through {@link spawn} (SC2) rather than `node:child_process.execFileSync`,
 * which blocks the event loop for the whole call and accepts no deadline; a
 * repo with a slow or hung git index (a concurrent `gc`, a network mount)
 * would otherwise hang this gate indefinitely instead of timing out.
 */
const listTrackedFiles = (): Effect.Effect<readonly string[]> =>
  spawn(['git', 'ls-files', '-z'], {
    timeout: 30_000,
    throwOnError: false,
  }).pipe(
    Effect.map((result) =>
      result.exitCode === 0
        ? result.stdout.split('\0').filter((f) => f !== '' && isScannablePath(f))
        : []
    ),
    // effect-swallow: a `git ls-files` that cannot run lists no file, and main() fails closed on an empty corpus
    Effect.orElseSucceed(() => []),
    Effect.provide(CommandServiceLive)
  )

/** Every regular file under `root`, as root-relative paths, minus the unscannable ones. */
export const listTreeFiles = (root: string): readonly string[] =>
  readdirSync(root, { recursive: true, encoding: 'utf-8' })
    .map((entry) => entry.replaceAll('\\', '/'))
    .filter((entry) => isScannablePath(entry))
    .filter((entry) => {
      try {
        return statSync(join(root, entry)).isFile()
      } catch {
        return false
      }
    })

/** Read `path` as text, or `undefined` for an unreadable or binary (NUL-bearing) file. */
const readText = (path: string): string | undefined => {
  try {
    const bytes = readFileSync(path)
    if (bytes.subarray(0, 8000).includes(0)) return undefined
    return bytes.toString('utf-8')
  } catch {
    return undefined
  }
}

type Mode = { readonly kind: 'tracked' } | { readonly kind: 'dir'; readonly root: string }

export const parseArgs = (argv: readonly string[]): Mode => {
  const [flag, ...rest] = argv
  if (flag === undefined) return { kind: 'tracked' }
  if (flag === '--dir' && rest.length === 1 && rest[0] !== undefined) {
    return { kind: 'dir', root: rest[0] }
  }
  throw new Error('usage: check-env-secrets.ts [--dir <path>] (no argument = git-tracked files)')
}

const main = async (): Promise<void> => {
  const mode = parseArgs(process.argv.slice(2))
  const root = mode.kind === 'dir' ? mode.root : process.cwd()
  const files =
    mode.kind === 'tracked' ? await Effect.runPromise(listTrackedFiles()) : listTreeFiles(mode.root)

  // Fail closed: an empty corpus reports "no committed secrets" and is
  // indistinguishable from a clean tree.
  if (files.length === 0) {
    printStderr('check-env-secrets: scanned 0 files — refusing to report a clean tree')
    process.exit(1)
  }

  const findings = files
    .flatMap((file) => {
      const text = readText(join(root, file))
      return text === undefined ? [] : scanFile(file, text)
    })
    .toSorted((a, b) => a.file.localeCompare(b.file) || a.line - b.line)

  if (findings.length === 0) {
    console.log(`check-env-secrets: ${files.length} file(s) scanned — no committed secrets`)
    return
  }

  printStderr('check-env-secrets: secret-shaped value(s) detected (values withheld):')
  for (const finding of findings) {
    printStderr(`  ${finding.file}:${finding.line} — ${finding.rule} (${finding.subject})`)
  }
  printStderr(
    '\nIf a value is real: rotate it first, then replace it with a placeholder\n' +
      '(`change-me`, `<generate with …>`, or empty). Committed templates hold placeholders\n' +
      'only; real values belong in a gitignored .env.dev or the deployment environment.\n' +
      'A deliberate exception goes in ALLOWED_FINDINGS with its reason.'
  )
  process.exit(1)
}

// Run only when invoked directly (not when imported by the unit test).
if (import.meta.main) {
  await main()
}
