#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Workflow Pins Check
 *
 * Four supply-chain rules over every CI definition in the repository, each of
 * which `actionlint` (the Workflow Lint gate) has no option to enforce:
 *
 *   (a) PINNED  — every non-local `uses:` names a full 40-hex commit SHA, with
 *                 the human tag beside it as a comment:
 *                   uses: actions/checkout@<40-hex sha> # v7.0.1
 *                 A tag (`@v7`) is a MUTABLE pointer: whoever controls the
 *                 action's repository can move it, and the moved code then runs
 *                 with this workflow's token and every secret in scope. A SHA
 *                 cannot be moved. The comment is required because a bare SHA
 *                 is unreviewable — nobody can tell which release it is, or
 *                 whether it is the one a bump meant to land.
 *   (b) SCOPED  — a GitHub workflow declares a top-level `permissions:` block,
 *                 and that block grants NO `write`. Write scopes belong on the
 *                 one job whose steps need them. A missing block is a finding
 *                 too: without one the token falls back to the repository
 *                 default, which this file cannot see and which can be write.
 *   (c) GATED   — a GitHub job that reads a RELEASE secret (the archive signing
 *                 key, the Tauri updater key, the Apple and Azure code-signing
 *                 credentials, the Homebrew/Scoop tap token) declares
 *                 `environment: release`. The environment is where those
 *                 secrets live and where the environment's required reviewer sits;
 *                 a job outside it either cannot read them (so the release
 *                 breaks) or reads a repository-level copy any `v*` tag push
 *                 can reach, which is the hole this rule closes. A workflow-
 *                 level `env:` naming one, or `secrets: inherit`, is a finding
 *                 too: both hand the secret to jobs that never asked for it.
 *                 What the rule cannot see is GitHub's settings — whether the
 *                 secrets are environment secrets and the reviewer is set
 *                 (docs/infrastructure/release/release-script.md lists them).
 *   (d) FORKS   — no GitHub workflow is triggered by `pull_request_target`. It
 *                 runs on a stranger's pull request with the base repository's
 *                 secrets and a write token; one checkout of the pull request's
 *                 code there hands both over. `pull_request` gives a fork
 *                 neither, and is the only pull request trigger allowed.
 *
 * Local actions (`./…`) are exempt from (a) — they ARE this commit. A
 * `docker://` image must carry an `@sha256:` digest, the image equivalent of a
 * commit SHA.
 *
 * (a) reads the workflows and the composite actions; (b), (c) and (d) read the
 * workflows, the only files that declare a token, an environment or a trigger.
 *
 * ANTI-SILENT-PASS
 *   1. A FLOOR on the corpus: at least one workflow file and at least one
 *      remote `uses:` line. A glob that stops matching would otherwise report a
 *      clean tree having read nothing.
 *   2. CANARIES in both directions through the same classifiers the scan uses.
 *   3. An unparseable GitHub workflow is a finding, never "no permissions".
 *
 * Usage:
 *   bun run scripts/drift/check-workflow-pins.ts
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-workflow-pins.ts` (standalone)
 *   - `bun run quality` → `scripts/quality/check-drift.ts` (Global Drift Check
 *     gate, skippable with `--skip-workflow-pins`)
 *
 * Exit codes: 0 clean, 1 findings, 2 unexpected error.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

const ROOT = resolve(import.meta.dir, '..', '..')
const TAG = 'workflow-pins'

/** The workflow files: all four rules. */
const WORKFLOW_DIR = '.github/workflows'
/** The composite actions: rule (a). */
const ACTION_DIR = '.github/actions'

export interface Finding {
  readonly file: string
  readonly line: number
  readonly message: string
}

// =============================================================================
// Rule (a) — pinned `uses:`
// =============================================================================

const USES_LINE = /^\s*(?:-\s+)?uses:\s*['"]?([^\s'"#]+)['"]?\s*(#.*)?$/
const SHA_REF = /@[0-9a-f]{40}$/
const DOCKER_DIGEST = /@sha256:[0-9a-f]{64}$/
const TAG_COMMENT = /^#\s*v?\d+(\.\d+)*\S*/

/**
 * Classify one `uses:` reference. Returns the reason it is unpinned, or `null`
 * when it is acceptable. `comment` is the trailing `# …` text, if any.
 */
export const classifyUses = (ref: string, comment: string | undefined): string | null => {
  if (ref.startsWith('./')) return null
  if (ref.startsWith('docker://')) {
    return DOCKER_DIGEST.test(ref) ? null : `\`${ref}\` is not pinned to an @sha256: digest`
  }
  if (!SHA_REF.test(ref)) {
    return `\`${ref}\` is not pinned to a 40-character commit SHA`
  }
  if (comment === undefined || !TAG_COMMENT.test(comment.trim())) {
    return `\`${ref}\` carries no \`# vX.Y.Z\` comment naming the release it pins`
  }
  return null
}

/** Every `uses:` line in a file's text, with its 1-based line number. */
export const scanUses = (
  text: string
): readonly { readonly line: number; readonly ref: string; readonly comment?: string }[] =>
  text.split('\n').flatMap((raw, index) => {
    const match = USES_LINE.exec(raw)
    if (match === null || match[1] === undefined) return []
    return [{ line: index + 1, ref: match[1], comment: match[2] }]
  })

// =============================================================================
// Rule (b) — top-level permissions
// =============================================================================

/**
 * Classify a parsed workflow's TOP-LEVEL `permissions` value. Returns the
 * reason it is unacceptable, or `null`.
 */
export const classifyTopPermissions = (workflow: unknown): string | null => {
  if (workflow === null || typeof workflow !== 'object') {
    return 'the workflow did not parse to a mapping'
  }
  if (!('permissions' in workflow)) {
    return 'no top-level `permissions:` block (the token falls back to the repository default, which may be write)'
  }
  const { permissions } = workflow as { readonly permissions: unknown }
  if (permissions === 'read-all') return null
  if (typeof permissions === 'string') {
    return `top-level \`permissions: ${permissions}\` — declare \`{}\` or \`contents: read\` and scope writes per job`
  }
  if (permissions === null || typeof permissions !== 'object') {
    return 'top-level `permissions:` is neither a mapping nor `read-all`'
  }
  const writes = Object.entries(permissions as Record<string, unknown>)
    .filter(([, value]) => value === 'write')
    .map(([scope]) => scope)
  return writes.length === 0
    ? null
    : `top-level \`permissions:\` grants write on ${writes.join(', ')} — move it to the job that needs it`
}

// =============================================================================
// Rule (c) — release secrets only inside `environment: release`
// =============================================================================

/** The environment that holds the release secrets and carries the required reviewer. */
export const RELEASE_ENVIRONMENT = 'release'

/** Release secrets by exact name. */
export const RELEASE_GATED_SECRETS: readonly string[] = [
  'SOVRIUM_RELEASE_SIGNING_KEY',
  'TAURI_SIGNING_PRIVATE_KEY',
  'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
  'HOMEBREW_TAP_TOKEN',
  'SCOOP_BUCKET_TOKEN',
  // Wrote the template repositories; no workflow reads it since those were
  // retired in 0.48.1. Still named, so a job that brings it back is gated.
  'TEMPLATES_PUBLISH_TOKEN',
]

/** Release secrets by family: every Apple and Azure code-signing credential. */
export const RELEASE_GATED_PREFIXES: readonly string[] = ['APPLE_', 'AZURE_']

export const isReleaseGatedSecret = (name: string): boolean =>
  RELEASE_GATED_SECRETS.includes(name) ||
  RELEASE_GATED_PREFIXES.some((prefix) => name.startsWith(prefix))

const SECRET_REF = /secrets\.([A-Za-z0-9_]+)/g

/** The release secrets an arbitrary YAML subtree names, sorted and deduplicated. */
export const gatedSecretsIn = (node: unknown): readonly string[] => {
  const text = JSON.stringify(node ?? null)
  const names = [...text.matchAll(SECRET_REF)].flatMap((match) =>
    match[1] !== undefined && isReleaseGatedSecret(match[1]) ? [match[1]] : []
  )
  return [...new Set(names)].sort()
}

/** The environment name a job declares (`environment: x` or `environment: { name: x }`). */
const environmentName = (job: Record<string, unknown>): string | undefined => {
  const { environment } = job
  if (typeof environment === 'string') return environment
  if (environment !== null && typeof environment === 'object' && 'name' in environment) {
    const { name } = environment as { readonly name: unknown }
    return typeof name === 'string' ? name : undefined
  }
  return undefined
}

export interface GateFinding {
  /** The job id, or `undefined` for a workflow-level finding. */
  readonly job?: string
  readonly message: string
}

/** Classify a parsed GitHub workflow against rule (c). */
export const classifyReleaseGating = (workflow: unknown): readonly GateFinding[] => {
  if (workflow === null || typeof workflow !== 'object') return []
  const { env, jobs } = workflow as { readonly env?: unknown; readonly jobs?: unknown }
  const topLevel = gatedSecretsIn(env)
  const workflowFindings: readonly GateFinding[] =
    topLevel.length === 0
      ? []
      : [
          {
            message: `workflow-level \`env:\` names release secret(s) ${topLevel.join(', ')} — every job would receive them; move them to a step of a job in \`environment: ${RELEASE_ENVIRONMENT}\``,
          },
        ]
  if (jobs === null || typeof jobs !== 'object') return workflowFindings
  const jobFindings = Object.entries(jobs as Record<string, unknown>).flatMap(
    ([id, raw]): readonly GateFinding[] => {
      if (raw === null || typeof raw !== 'object') return []
      const job = raw as Record<string, unknown>
      if (job.secrets === 'inherit') {
        return [
          {
            job: id,
            message: `job \`${id}\` passes \`secrets: inherit\` — name the secrets the called workflow needs, and keep release secrets inside \`environment: ${RELEASE_ENVIRONMENT}\``,
          },
        ]
      }
      const named = gatedSecretsIn(job)
      if (named.length === 0) return []
      const environment = environmentName(job)
      if (environment === RELEASE_ENVIRONMENT) return []
      return [
        {
          job: id,
          message: `job \`${id}\` reads release secret(s) ${named.join(', ')} ${
            environment === undefined
              ? 'outside any environment'
              : `in environment \`${environment}\``
          } — declare \`environment: ${RELEASE_ENVIRONMENT}\` (the environment holds them and its reviewer approves the run)`,
        },
      ]
    }
  )
  return [...workflowFindings, ...jobFindings]
}

/** The 1-based line of a job's key (`  <id>:`) in the workflow text, or 1. */
const jobLine = (text: string, job: string | undefined): number => {
  if (job === undefined) return 1
  const index = text.split('\n').findIndex((raw) => raw.replace(/\s+$/, '') === `  ${job}:`)
  return index === -1 ? 1 : index + 1
}

// =============================================================================
// Rule (d) — a fork's pull request never meets a secret
// =============================================================================

const BANNED_TRIGGER = 'pull_request_target'

/** Whether a parsed workflow is triggered by `pull_request_target`, in any of the three `on:` forms. */
export const classifyTriggers = (workflow: unknown): string | null => {
  const on =
    workflow !== null && typeof workflow === 'object'
      ? (workflow as { readonly on?: unknown }).on
      : undefined
  const triggers = Array.isArray(on)
    ? on
    : on !== null && typeof on === 'object'
      ? Object.keys(on)
      : [on]
  return triggers.includes(BANNED_TRIGGER)
    ? `\`${BANNED_TRIGGER}\` runs on a fork's pull request with this repository's secrets and a write token; use \`pull_request\``
    : null
}

// =============================================================================
// Corpus
// =============================================================================

const isYaml = (name: string): boolean => name.endsWith('.yml') || name.endsWith('.yaml')

const listFiles = (dir: string, recursive: boolean): readonly string[] => {
  const abs = join(ROOT, dir)
  if (!existsSync(abs)) return []
  return readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
    const rel = join(dir, entry.name)
    if (entry.isDirectory()) return recursive ? listFiles(rel, true) : []
    return isYaml(entry.name) ? [rel] : []
  })
}

const corpus = (): readonly string[] => [
  ...listFiles(WORKFLOW_DIR, false),
  ...listFiles(ACTION_DIR, true),
]

// =============================================================================
// Canaries
// =============================================================================

interface UsesProbe {
  readonly ref: string
  readonly comment?: string
}

const USES_CANARIES: readonly Canary<UsesProbe>[] = [
  {
    name: 'major tag',
    input: { ref: 'actions/checkout@v7' },
    expect: 'flag',
    why: 'A floating major tag, the exact shape this check exists to refuse, reads as pinned.',
  },
  {
    name: 'full URL with a tag',
    input: { ref: 'https://code.example.org/actions/cache@v4' },
    expect: 'flag',
    why: 'An action named by its full URL slips past, so the short spelling is the only one policed.',
  },
  {
    name: 'SHA without a tag comment',
    input: { ref: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1' },
    expect: 'flag',
    why: 'An unreviewable bare SHA passes, so a pin nobody can trace to a release is accepted.',
  },
  {
    name: 'SHA with a tag comment',
    input: {
      ref: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      comment: '# v7.0.1',
    },
    expect: 'silent',
    why: 'The correct shape is flagged, so the check flags everything and discriminates nothing.',
  },
  {
    name: 'local action',
    input: { ref: './.github/actions/setup-sovrium' },
    expect: 'silent',
    why: 'Local actions are part of this commit; flagging them makes the gate unpassable.',
  },
]

const PERMISSION_CANARIES: readonly Canary<unknown>[] = [
  {
    name: 'top-level write',
    input: { permissions: { contents: 'write' } },
    expect: 'flag',
    why: 'A top-level write grant, the shape that armed every release job, reads as scoped.',
  },
  {
    name: 'missing block',
    input: { on: 'push', jobs: {} },
    expect: 'flag',
    why: 'A workflow inheriting the repository default token is accepted unseen.',
  },
  {
    name: 'write-all',
    input: { permissions: 'write-all' },
    expect: 'flag',
    why: 'The string form of a blanket write grant passes.',
  },
  {
    name: 'empty block',
    input: { permissions: {} },
    expect: 'silent',
    why: 'The recommended `permissions: {}` is flagged, so no workflow can pass.',
  },
  {
    name: 'read-only block',
    input: { permissions: { contents: 'read' } },
    expect: 'silent',
    why: 'A read-only top-level block is flagged, so the check refuses a correct workflow.',
  },
]

const SIGN_STEP = {
  steps: [{ env: { SOVRIUM_RELEASE_SIGNING_KEY: '${{ secrets.SOVRIUM_RELEASE_SIGNING_KEY }}' } }],
}

const GATING_CANARIES: readonly Canary<unknown>[] = [
  {
    name: 'signing key outside any environment',
    input: { jobs: { sign: SIGN_STEP } },
    expect: 'flag',
    why: 'A job reading the release signing key with no environment (a tag pushed anywhere gets a signed release) reads as gated.',
  },
  {
    name: 'tap token in another environment',
    input: {
      jobs: {
        tap: {
          environment: 'staging',
          steps: [{ with: { token: '${{ secrets.HOMEBREW_TAP_TOKEN }}' } }],
        },
      },
    },
    expect: 'flag',
    why: 'Any environment name is accepted, so a reviewer-less environment satisfies the rule.',
  },
  {
    name: 'Apple credential family',
    input: { jobs: { build: { steps: [{ env: { X: '${{ secrets.APPLE_API_KEY_P8 }}' } }] } } },
    expect: 'flag',
    why: 'The prefix families are not matched, so the code-signing credentials slip past.',
  },
  {
    name: 'workflow-level env',
    input: { env: { K: '${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}' }, jobs: {} },
    expect: 'flag',
    why: 'A workflow-wide `env:` hands the key to every job and is not seen.',
  },
  {
    name: 'gated job, string form',
    input: { jobs: { sign: { environment: 'release', ...SIGN_STEP } } },
    expect: 'silent',
    why: 'The correct `environment: release` is flagged, so no release job can pass.',
  },
  {
    name: 'gated job, mapping form',
    input: { jobs: { sign: { environment: { name: 'release' }, ...SIGN_STEP } } },
    expect: 'silent',
    why: 'The `environment: { name: release }` form is flagged, so a valid spelling is refused.',
  },
  {
    name: 'ordinary secret',
    input: {
      jobs: { mirror: { steps: [{ env: { T: '${{ secrets.GITHUB_TOKEN }}' } }] } },
    },
    expect: 'silent',
    why: 'Secrets outside the release set are flagged, so the rule is a blanket ban.',
  },
]

const TRIGGER_CANARIES: readonly Canary<unknown>[] = [
  {
    name: 'pull_request_target, mapping form',
    input: Bun.YAML.parse('on:\n  pull_request_target:\n    branches: [main]'),
    expect: 'flag',
    why: 'The parser reads `on` as something other than a key, or the mapping form is not seen.',
  },
  {
    name: 'pull_request_target, list form',
    input: { on: ['push', 'pull_request_target'] },
    expect: 'flag',
    why: 'The list form is not read, so the trigger passes in its short spelling.',
  },
  {
    name: 'pull_request',
    input: { on: { pull_request: null } },
    expect: 'silent',
    why: 'The safe trigger is flagged, so no pull request can be tested.',
  },
]

// =============================================================================
// Entry
// =============================================================================

export const evaluateFile = (file: string, text: string): readonly Finding[] => {
  const pinFindings = scanUses(text).flatMap((use) => {
    const reason = classifyUses(use.ref, use.comment)
    return reason === null ? [] : [{ file, line: use.line, message: reason }]
  })
  if (!file.startsWith(`${WORKFLOW_DIR}/`)) return pinFindings
  const parsed = ((): { readonly ok: true; readonly value: unknown } | { readonly ok: false } => {
    try {
      return { ok: true, value: Bun.YAML.parse(text) }
    } catch {
      return { ok: false }
    }
  })()
  const reason = parsed.ok
    ? classifyTopPermissions(parsed.value)
    : 'the workflow does not parse as YAML'
  const permissionFindings = reason === null ? [] : [{ file, line: 1, message: reason }]
  const gatingFindings = parsed.ok
    ? classifyReleaseGating(parsed.value).map((finding) => ({
        file,
        line: jobLine(text, finding.job),
        message: finding.message,
      }))
    : []
  const trigger = parsed.ok ? classifyTriggers(parsed.value) : null
  const triggerFindings =
    trigger === null
      ? []
      : [
          {
            file,
            line:
              text.split('\n').findIndex((raw) => /^[^#]*\bpull_request_target\b/.test(raw)) + 1,
            message: trigger,
          },
        ]
  return [...pinFindings, ...permissionFindings, ...gatingFindings, ...triggerFindings]
}

export const runWorkflowPins = (): DriftOutcome => {
  runCanaries(
    'Workflow Pins (uses)',
    USES_CANARIES,
    (probe) => classifyUses(probe.ref, probe.comment) !== null
  )
  runCanaries(
    'Workflow Pins (permissions)',
    PERMISSION_CANARIES,
    (probe) => classifyTopPermissions(probe) !== null
  )
  runCanaries(
    'Workflow Pins (release environment)',
    GATING_CANARIES,
    (probe) => classifyReleaseGating(probe).length > 0
  )
  runCanaries(
    'Workflow Pins (triggers)',
    TRIGGER_CANARIES,
    (probe) => classifyTriggers(probe) !== null
  )

  const files = corpus()
  const texts = files.map((file) => ({ file, text: readFileSync(join(ROOT, file), 'utf8') }))
  const remoteUses = texts
    .flatMap(({ text }) => scanUses(text))
    .filter((use) => !use.ref.startsWith('./')).length
  const githubWorkflows = files.filter((file) => file.startsWith(`${WORKFLOW_DIR}/`)).length
  const gatedJobs = texts
    .filter(({ file }) => file.startsWith(`${WORKFLOW_DIR}/`))
    .flatMap(({ text }) => {
      try {
        const { jobs } = (Bun.YAML.parse(text) ?? {}) as { readonly jobs?: unknown }
        return jobs !== null && typeof jobs === 'object'
          ? Object.values(jobs as Record<string, unknown>).filter(
              (job) => gatedSecretsIn(job).length > 0
            )
          : []
      } catch {
        return []
      }
    }).length

  assertFloors([
    {
      check: 'check-workflow-pins',
      name: `workflow file(s) under ${WORKFLOW_DIR}/`,
      actual: githubWorkflows,
      min: 1,
      why: 'The release workflow lives there; reading none means the walk no longer reaches it.',
    },
    {
      check: 'check-workflow-pins',
      name: 'job(s) reading a release secret',
      actual: gatedJobs,
      min: 1,
      why: 'release.yml signs every archive; finding no job that reads a release secret means the secret pattern stopped matching and rule (c) checks nothing.',
    },
    {
      check: 'check-workflow-pins',
      name: 'remote `uses:` line(s)',
      actual: remoteUses,
      min: 1,
      why: 'Every workflow checks out code with a remote action; counting none means the line pattern stopped matching.',
    },
  ])

  censusLine(TAG, [
    `${files.length} file(s) (${githubWorkflows} GitHub workflow(s) for the permissions rule)`,
    `${remoteUses} remote uses: line(s)`,
    `${gatedJobs} job(s) reading a release secret`,
    canaryCensus([
      ...USES_CANARIES,
      ...PERMISSION_CANARIES,
      ...GATING_CANARIES,
      ...TRIGGER_CANARIES,
    ]),
  ])

  const findings = texts.flatMap(({ file, text }) => evaluateFile(file, text))
  if (findings.length === 0) return { ok: true, report: '' }

  const lines = findings.map((f) => `  ${relative('.', f.file)}:${f.line}  ${f.message}`)
  return {
    ok: false,
    report: [
      `${findings.length} workflow supply-chain finding(s):`,
      ...lines,
      '',
      'Fix: pin with `owner/action@<40-hex sha> # vX.Y.Z` — resolve the sha with',
      '  gh api repos/<owner>/<repo>/git/ref/tags/<tag>   (dereference an annotated tag:',
      '  gh api repos/<owner>/<repo>/git/tags/<sha> --jq .object.sha)',
      'and give each GitHub workflow `permissions: {}` (or `contents: read`) at the top,',
      'with any write scope on the one job that needs it.',
      `A job reading a release secret declares \`environment: ${RELEASE_ENVIRONMENT}\`.`,
    ].join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = runWorkflowPins()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(
      'Workflow Pins: every action is SHA-pinned, no workflow grants write at the top level or runs on `pull_request_target`, and every release secret is read inside `environment: release`.'
    )
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-workflow-pins failed: ${message}`)
    process.exit(2)
  }
}
