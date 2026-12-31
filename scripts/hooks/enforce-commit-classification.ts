#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PreToolUse guard for the commit-classification rules of CLAUDE.md ("Public
 * changelog"), on `Bash`. Wired in `.claude/settings.json` with matcher `Bash`.
 *
 * WHY THIS EXISTS
 *   A commit reaches the public changelog (the GitHub release notes) when it
 *   touches a product path AND is `feat:`/`fix:`/`perf:`. Classification is per
 *   COMMIT, so two mistakes publish the wrong thing, and neither is visible
 *   until the release dry run:
 *     - a commit mixing product and non-product paths publishes its
 *       description to strangers with the internal change riding along;
 *     - a `feat:`/`fix:`/`perf:` with no product path bumps the version for a
 *       change no user receives.
 *
 * WHAT IT DENIES, on a `git commit` segment
 *   1. Staged files that mix product and non-product paths. "Product" is
 *      `isProductCommit` of `scripts/release/analyze-commits.ts`, imported, so
 *      the list (`PRODUCT_PATH_PREFIXES`, `PRODUCT_PATH_FILES`) has one home.
 *      The documented exception holds: `specs/` moves with the `src/` (or
 *      `desktop/`) it covers, so `specs/` files beside a staged `src/` or
 *      `desktop/` file are not counted as mixing.
 *   2. A `feat`/`fix`/`perf` subject (scope and `!` allowed) with no product
 *      path staged.
 *
 * HOW IT READS THE STAGED SET
 *   `git diff --cached --name-only` in the directory the commit runs in (`cd`
 *   and `git -C` followed). Earlier steps of the SAME command that stage are
 *   replayed as dry runs: `git add <paths>` as `git add --dry-run`, `git rm` as
 *   `git rm --dry-run`, so `git add a b && git commit -m …` is judged on what it
 *   will commit. The subject comes from `-m`/`--message`, a here-document inside
 *   `-m "$(cat <<'EOF' …)"`, or the first line of the `-F` file.
 *
 * A MERGE IN PROGRESS (`MERGE_HEAD` exists)
 *   The staged set of a merge is the
 *   union of two histories by definition, so rule 1 would refuse every
 *   hand-resolved merge whose branches touched both sides. A commit made while
 *   `MERGE_HEAD` exists is allowed when its subject (its `-m`/`-F`, else the
 *   first line of `MERGE_MSG`, which `--no-edit` commits) starts `Merge `. That
 *   is not a loophole: git makes every commit taken during a merge a merge
 *   commit (it refuses `--amend` and a pathspec there), and `analyze-commits.ts`
 *   drops a `Merge ` subject (`SKIP_PATTERNS`), so such a commit reaches neither
 *   the changelog nor the bump. The analysis skips merges BY SUBJECT only (a
 *   merge commit subjected `feat: …` would be read), which is why a merge commit
 *   with any other subject is judged by the two rules.
 *
 * WHAT IT ALLOWS (cannot prove)
 *   `git commit -a`/`--all`, a commit with a pathspec, `--amend`, `--fixup`,
 *   `--squash`, `-C`/`--reuse-message`, a command whose earlier step changes the
 *   index in a way it does not replay (`git add -p`, `git reset`, `git restore
 *   --staged`, `git mv`, a dynamic path), a `-F` file it cannot read (rule 1
 *   still applies), and every `release:` / `chore(release):` commit, which is
 *   release-manager's and CI's handling, not this guard's.
 *
 * FAIL-OPEN CONTRACT
 *   Unparseable stdin, an unreadable command line, git not answering: allow.
 *   Always exits 0.
 *
 * ESCAPE HATCH
 *   `SOVRIUM_DISABLE_COMMIT_CLASSIFICATION_GUARD=1` in the environment Claude
 *   Code was started with, or delete this hook's entry from
 *   `.claude/settings.json`.
 */

import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import {
  commandName,
  flattenSegments,
  gitInvocation,
  locateSegments,
  unwrapLaunchers,
} from '../lib/shell-command'
import { denyPayload, gitOutput, readObject, readString } from '../lib/worktree-facts'
import { isProductCommit } from '../release/analyze-commits'
import type { LocatedSegment, Segment, Word } from '../lib/shell-command'

/** Environment variable that turns this guard into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_COMMIT_CLASSIFICATION_GUARD'

const ESCAPE = `escape hatch: ${DISABLE_ENV_VAR}=1 in the session environment`

/** Commit types that reach the public changelog. */
const PUBLIC_TYPE = /^(feat|fix|perf)(\([^)]*\))?!?:/

/** Subjects this guard never polices; `enforce-contributor-role.ts` refuses them to a contributor. */
export const RELEASE_SUBJECT = /^(release|chore\(release\))(\([^)]*\))?!?:/

/** The subject git writes for a merge, and the analysis skips. */
const MERGE_SUBJECT = /^Merge /

/** `git commit` options that make the committed set or message unknowable here. */
const UNPROVABLE_COMMIT_OPTIONS: ReadonlySet<string> = new Set([
  '-a',
  '--all',
  '--amend',
  '--fixup',
  '--squash',
  '-C',
  '-c',
  '--reuse-message',
  '--reedit-message',
  '--include',
  '-i',
  '--only',
  '-o',
  '--interactive',
  '-p',
  '--patch',
  '--pathspec-from-file',
])

/** `git commit` options that consume the next word. */
const COMMIT_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-m',
  '--message',
  '-F',
  '--file',
  '--author',
  '--date',
  '-t',
  '--template',
  '--cleanup',
  '--trailer',
])

export interface CommitPlan {
  /** The subject line, when it could be read. */
  readonly subject: string | undefined
  /** True when the committed set cannot be known from the index. */
  readonly unprovable: boolean
}

/** The first line of a here-document inside `$(cat <<'EOF' … EOF)`. */
const subjectFromSubstitution = (text: string): string | undefined => {
  const match = /^\$\(\s*cat\s+<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n([\s\S]*)$/.exec(
    text
  )
  if (match === null) return undefined
  const firstLine = (match[3] ?? '').split('\n').find((line) => line.trim() !== '')
  return firstLine?.trim()
}

/** Read a `git commit` invocation: its subject and whether its set is provable. */
export const readCommit = (
  rest: readonly Word[],
  repo: string,
  readFile: (path: string) => string | undefined
): CommitPlan => {
  const messages: string[] = []
  let unprovable = false
  for (let k = 0; k < rest.length; k += 1) {
    const w = rest[k]!
    if (w.dynamic) {
      // Option values are consumed below, so a dynamic word here is a pathspec.
      unprovable = true
      continue
    }
    const { text } = w
    const inline = /^(--message=|-m)(.+)$/.exec(text)
    if (!w.dynamic && inline !== null && (inline[1] === '--message=' || text.length > 2)) {
      messages.push(inline[2]!)
      continue
    }
    if (!w.dynamic && (text === '-m' || text === '--message')) {
      const value = rest[k + 1]
      k += 1
      if (value === undefined) continue
      messages.push(value.dynamic ? (subjectFromSubstitution(value.text) ?? '\u0000') : value.text)
      continue
    }
    if (!w.dynamic && (text === '-F' || text === '--file' || text.startsWith('--file='))) {
      const value = text.startsWith('--file=')
        ? { text: text.slice(7), dynamic: false }
        : rest[k + 1]
      if (!text.startsWith('--file=')) k += 1
      if (value === undefined || value.dynamic || value.text === '-') {
        messages.push('\u0000')
        continue
      }
      const body = readFile(isAbsolute(value.text) ? value.text : resolve(repo, value.text))
      messages.push(body ?? '\u0000')
      continue
    }
    if (!w.dynamic && UNPROVABLE_COMMIT_OPTIONS.has(text.split('=')[0]!)) {
      unprovable = true
      continue
    }
    if (!w.dynamic && COMMIT_VALUE_OPTIONS.has(text)) {
      k += 1
      continue
    }
    if (!w.dynamic && text === '--') {
      if (k + 1 < rest.length) unprovable = true
      break
    }
    if (!w.dynamic && text.startsWith('-')) {
      // A short-option cluster carrying `a` (`-am`) commits every tracked change.
      if (/^-[a-zA-Z]+$/.test(text) && text.includes('a')) unprovable = true
      if (/^-[a-zA-Z]*m$/.test(text) && text.length > 2) {
        const value = rest[k + 1]
        k += 1
        if (value !== undefined) {
          messages.push(
            value.dynamic ? (subjectFromSubstitution(value.text) ?? '\u0000') : value.text
          )
        }
      }
      continue
    }
    // A positional argument: a pathspec.
    unprovable = true
  }
  const first = messages[0]
  const subject =
    first === undefined || first.startsWith('\u0000')
      ? undefined
      : first
          .split('\n')
          .find((line) => line.trim() !== '' && !line.startsWith('#'))
          ?.trim()
  return { subject, unprovable }
}

/**
 * Replay an earlier staging step of the same command as a dry run, returning
 * the paths it would add to (or remove from) the index; `undefined` when the
 * step changes the index in a way this guard does not model.
 */
const replayStaging = (
  sub: string,
  rest: readonly Word[],
  repo: string,
  git: (args: readonly string[], cwd: string) => string | undefined
): { readonly paths: readonly string[] } | undefined => {
  if (sub !== 'add' && sub !== 'rm') return undefined
  if (rest.some((w) => w.dynamic)) return undefined
  const args = rest.map((w) => w.text)
  if (args.some((a) => /^(-p|--patch|-i|--interactive|-e|--edit|-N|--intent-to-add)$/.test(a)))
    return undefined
  const out = git([sub, '--dry-run', ...args], repo)
  if (out === undefined) return args.length === 0 ? { paths: [] } : undefined
  const paths = out
    .split('\n')
    .map((line) => /^(?:add|rm|remove) '(.+)'$/.exec(line.trim())?.[1])
    .filter((p): p is string => p !== undefined)
  return { paths }
}

export type CommitDecision =
  | { readonly kind: 'allow'; readonly reason: string }
  | { readonly kind: 'deny'; readonly reason: string }

/** The two rules over a staged set and a subject. Pure. */
export const classify = (
  staged: readonly string[],
  subject: string | undefined
): CommitDecision => {
  if (subject !== undefined && RELEASE_SUBJECT.test(subject)) {
    return { kind: 'allow', reason: 'release commits are not policed here' }
  }
  const product = staged.filter((f) => isProductCommit([f]))
  const hasSrc = product.some((f) => f.startsWith('src/') || f.startsWith('desktop/'))
  const other = staged.filter((f) => !isProductCommit([f]) && !(hasSrc && f.startsWith('specs/')))
  if (product.length > 0 && other.length > 0) {
    return {
      kind: 'deny',
      reason:
        `Blocked by the commit-classification guard (CLAUDE.md, Public changelog): the staged set mixes ` +
        `product paths (${product.slice(0, 3).join(', ')}${product.length > 3 ? ', …' : ''}) with ` +
        `non-product paths (${other.slice(0, 3).join(', ')}${other.length > 3 ? ', …' : ''}); unstage ` +
        `one side with \`git restore --staged <paths>\` and commit it separately (${ESCAPE}).`,
    }
  }
  if (
    subject !== undefined &&
    PUBLIC_TYPE.test(subject) &&
    product.length === 0 &&
    staged.length > 0
  ) {
    return {
      kind: 'deny',
      reason:
        `Blocked by the commit-classification guard (CLAUDE.md, Commit Messages): "${subject.slice(0, 60)}" ` +
        `is a version-bumping type but no product path is staged; use a non-bumping type ` +
        `(\`chore:\`, \`docs:\`, \`test:\`, \`ci:\`, \`build:\`, \`refactor:\`) instead (${ESCAPE}).`,
    }
  }
  return { kind: 'allow', reason: 'classification consistent' }
}

const readFileOr = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/** The first line of the repository's `MERGE_MSG`, the message `--no-edit` commits. */
const mergeMessageSubject = (
  repo: string,
  deps: {
    readonly git: (args: readonly string[], cwd: string) => string | undefined
    readonly readFile: (path: string) => string | undefined
  }
): string | undefined => {
  const path = deps.git(['rev-parse', '--git-path', 'MERGE_MSG'], repo)
  if (path === undefined) return undefined
  return deps
    .readFile(isAbsolute(path) ? path : resolve(repo, path))
    ?.split('\n')
    .find((line) => line.trim() !== '' && !line.startsWith('#'))
    ?.trim()
}

/** Decide over a whole command line, from `cwd`. Git and files are injected for tests. */
export const decideCommit = (
  command: string,
  cwd: string,
  deps: {
    readonly git: (args: readonly string[], cwd: string) => string | undefined
    readonly readFile: (path: string) => string | undefined
  } = { git: gitOutput, readFile: readFileOr }
): CommitDecision => {
  if (!/\bcommit\b/.test(command)) return { kind: 'allow', reason: 'no commit' }
  const segments = flattenSegments(command)
  if (segments === undefined) return { kind: 'allow', reason: 'unreadable command' }
  const located: readonly LocatedSegment[] = locateSegments(segments, cwd, (b, p) => resolve(b, p))

  // Paths staged by earlier steps of this command, per repository.
  const pending = new Map<string, string[]>()
  const poisoned = new Set<string>()

  for (const { segment, cwd: segCwd } of located) {
    const { words } = unwrapLaunchers(segment as Segment)
    if (commandName(words[0]) !== 'git') continue
    const invocation = gitInvocation(words.slice(1), segCwd)
    if (invocation?.repo === undefined || invocation.sub === undefined) continue
    const { repo } = invocation
    const top = deps.git(['rev-parse', '--show-toplevel'], repo)
    if (top === undefined) continue

    if (invocation.sub !== 'commit') {
      if (
        [
          'reset',
          'restore',
          'mv',
          'checkout',
          'stash',
          'apply',
          'merge',
          'cherry-pick',
          'revert',
          'switch',
          'rebase',
          'pull',
          'am',
        ].includes(invocation.sub)
      ) {
        poisoned.add(top)
        continue
      }
      if (invocation.sub === 'add' || invocation.sub === 'rm') {
        const replay = replayStaging(invocation.sub, invocation.rest, repo, deps.git)
        if (replay === undefined) poisoned.add(top)
        else pending.set(top, [...(pending.get(top) ?? []), ...replay.paths])
      }
      continue
    }

    if (poisoned.has(top)) continue
    const plan = readCommit(invocation.rest, repo, deps.readFile)
    if (plan.unprovable) continue
    const cached = deps.git(['diff', '--cached', '--name-only'], repo)
    const staged = Array.from(
      new Set([...(cached === undefined ? [] : cached.split('\n')), ...(pending.get(top) ?? [])])
    ).filter((f) => f !== '')
    const merging = deps.git(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], repo) !== undefined
    const subject = plan.subject ?? (merging ? mergeMessageSubject(repo, deps) : undefined)
    if (merging && subject !== undefined && MERGE_SUBJECT.test(subject)) continue
    const decision = classify(staged, subject)
    if (decision.kind === 'deny') {
      return merging
        ? {
            kind: 'deny',
            reason:
              `${decision.reason} A merge is in progress: conclude it with its own \`Merge …\` ` +
              'subject (`git commit --no-edit` or `git merge --continue`), which the changelog skips.',
          }
        : decision
    }
  }
  return { kind: 'allow', reason: 'no commit to refuse' }
}

/** Map a raw PreToolUse payload to a decision. */
export const decideFromPayload = (payload: unknown): CommitDecision => {
  if (readString(payload, 'tool_name') !== 'Bash') return { kind: 'allow', reason: 'not Bash' }
  const command = readString(readObject(payload, 'tool_input'), 'command')
  if (command === undefined) return { kind: 'allow', reason: 'no command' }
  return decideCommit(command, readString(payload, 'cwd') ?? process.cwd())
}

const main = async (): Promise<void> => {
  if (process.env[DISABLE_ENV_VAR] === '1') return
  const payload: unknown = JSON.parse(await Bun.stdin.text())
  const decision = decideFromPayload(payload)
  if (decision.kind === 'deny') process.stdout.write(denyPayload(decision.reason))
}

if (import.meta.main) {
  await main().catch(() => undefined)
  process.exit(0)
}
