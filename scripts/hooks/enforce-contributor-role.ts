#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PreToolUse guard for the clone's role, on `Bash`. Wired in
 * `.claude/settings.json` with matcher `Bash`.
 *
 * WHY THIS EXISTS
 *   A contributor's agent works as the maintainer's does, but hands back a pull
 *   request from the contributor's own fork. Pushing upstream, tagging and
 *   writing a release commit are the maintainer's. GitHub refuses the first two
 *   to an account without the rights; this guard refuses them before the
 *   attempt, and says what to do instead.
 *
 * WHAT IT DENIES, when the role (`scripts/lib/checkout-role.ts`) is `contributor`
 *   1. `git push` to the upstream repository, recognised by the URL the push
 *      resolves to, as configured and after `insteadOf`, never by the remote's
 *      name.
 *   2. `git push` that carries a tag: `--tags`, `--follow-tags`, `--mirror`,
 *      `tag <name>`, a `refs/tags/` refspec, a refspec naming a local tag or a
 *      version, or the git configuration that adds tags to a plain push.
 *   3. `git commit` with a `release:` / `chore(release):` subject.
 *   4. `bun run setup --role maintainer`: the person declares that, in their own
 *      terminal, not the agent.
 *   A push whose repository or destination it cannot read (a variable, a command
 *   line it cannot tokenise) is denied too, asking for the literal form.
 *
 * WHAT IT ALLOWS
 *   Everything under `maintainer`. A branch pushed to any other repository, the
 *   contributor's fork included; asking the person first is the agent's
 *   instructions, not this guard's. Rules 2 and 3 bind this clone only, so
 *   tagging another project is untouched. A push hidden in a script, `eval` or
 *   `xargs` is not seen: this is a guard, not a sandbox.
 *
 * WHICH WAY IT FAILS
 *   The ROLE fails closed: absent or malformed reads as `contributor`. The hook
 *   itself fails open like its siblings on a payload it cannot parse. Always
 *   exits 0; a denial is the JSON payload.
 *
 * NO ESCAPE VARIABLE
 *   The way out is the role: the maintainer runs `bun run setup --role
 *   maintainer` once per clone.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  CANONICAL_REPOSITORY,
  gitCommonDirOf,
  isUpstreamUrl,
  pushUrls,
  readCheckoutRole,
} from '../lib/checkout-role'
import {
  commandName,
  flattenSegments,
  gitInvocation,
  locateSegments,
  unwrapLaunchers,
} from '../lib/shell-command'
import { denyPayload, gitOutput, readObject, readString } from '../lib/worktree-facts'
import { readCommit, RELEASE_SUBJECT } from './enforce-commit-classification'
import type { CheckoutRole, Git } from '../lib/checkout-role'
import type { Word } from '../lib/shell-command'

export type RoleDecision =
  | { readonly kind: 'allow'; readonly reason: string }
  | { readonly kind: 'deny'; readonly reason: string }

const allow = (reason: string): RoleDecision => ({ kind: 'allow', reason })

/** `git push` options that consume the next word when written without `=`. */
const PUSH_VALUE_OPTIONS: ReadonlySet<string> = new Set([
  '-o',
  '--push-option',
  '--receive-pack',
  '--exec',
])

/** The tag-carrying flags, and the shortest abbreviation git accepts for each. */
const TAG_FLAGS: readonly (readonly [string, number])[] = [
  ['--tags', '--ta'.length],
  ['--follow-tags', '--fol'.length],
  ['--mirror', '--m'.length],
]

const isTagFlag = (text: string): boolean =>
  TAG_FLAGS.some(([flag, shortest]) => text.length >= shortest && flag.startsWith(text))

/** A release tag's name, whether or not the tag exists yet. */
const VERSION_NAME = /^v?\d+\.\d+/

export interface PushPlan {
  /** The repository argument: a remote's name, a URL or a path. */
  readonly repository: Word | undefined
  readonly refspecs: readonly Word[]
  readonly tagFlag: string | undefined
  readonly noFollowTags: boolean
}

/** Read the words after `git push`. Pure. */
export const readPush = (rest: readonly Word[]): PushPlan => {
  const positional: Word[] = []
  let repo: Word | undefined
  let tagFlag: string | undefined
  let noFollowTags = false
  for (let k = 0; k < rest.length; k += 1) {
    const word = rest[k]!
    if (word.dynamic || !word.text.startsWith('-') || word.text === '-') {
      positional.push(word)
      continue
    }
    const { text } = word
    if (text === '--repo') {
      repo = rest[k + 1]
      k += 1
    } else if (text.startsWith('--repo=')) repo = { text: text.slice(7), dynamic: false }
    else if (PUSH_VALUE_OPTIONS.has(text)) k += 1
    else if (text === '--no-follow-tags') noFollowTags = true
    else if (isTagFlag(text)) tagFlag = text
  }
  return { repository: positional[0] ?? repo, refspecs: positional.slice(1), tagFlag, noFollowTags }
}

/** The remote a bare `git push` uses, in git's own order. */
const defaultRemote = (repo: string, git: Git): string => {
  const branch = git(['symbolic-ref', '--short', '-q', 'HEAD'], repo)
  const config = (key: string): string | undefined => git(['config', '--get', key], repo)
  const remotes = (git(['remote'], repo) ?? '').split('\n').filter((name) => name !== '')
  return (
    (branch === undefined ? undefined : config(`branch.${branch}.pushRemote`)) ??
    config('remote.pushDefault') ??
    (branch === undefined ? undefined : config(`branch.${branch}.remote`)) ??
    (remotes.length === 1 ? remotes[0]! : 'origin')
  )
}

/** Why the refspecs carry a tag, or `undefined`. */
const taggedRefspec = (refspecs: readonly Word[], repo: string, git: Git): string | undefined => {
  const exists = (ref: string): boolean =>
    git(['rev-parse', '--verify', '--quiet', ref], repo) !== undefined
  const namesTag = (name: string): boolean => {
    if (name === '' || name === 'HEAD') return false
    if (/^(?:refs\/)?tags\//.test(name)) return true
    if (name.startsWith('refs/') || exists(`refs/heads/${name}`)) return false
    return VERSION_NAME.test(name) || exists(`refs/tags/${name}`)
  }
  for (const [index, word] of refspecs.entries()) {
    if (word.dynamic) continue
    const next = refspecs[index + 1]
    if (word.text === 'tag' && next !== undefined) return `tag ${next.text}`
    if (word.text.replace(/^\+/, '').split(':').some(namesTag)) return word.text
  }
  return undefined
}

/** The git configuration that adds tags to a plain push, or `undefined`. */
const taggingConfig = (
  plan: PushPlan,
  remote: string,
  repo: string,
  git: Git
): string | undefined => {
  const isOn = (key: string): boolean =>
    git(['config', '--type=bool', '--get', key], repo) === 'true'
  if (!plan.noFollowTags && isOn('push.followTags')) return 'push.followTags=true'
  if (isOn(`remote.${remote}.mirror`)) return `remote.${remote}.mirror=true`
  const refspecs = git(['config', '--get-all', `remote.${remote}.push`], repo) ?? ''
  return plan.refspecs.length === 0 && refspecs.includes('refs/tags/')
    ? `remote.${remote}.push=${refspecs.split('\n').find((line) => line.includes('refs/tags/'))}`
    : undefined
}

const describeRole = (role: CheckoutRole): string =>
  role.source === 'declared'
    ? 'this clone is declared `contributor`'
    : `this clone's role is ${role.source}, which reads as \`contributor\``

const deny = (role: CheckoutRole, what: string, instead: string): RoleDecision => ({
  kind: 'deny',
  reason:
    `Blocked by the contributor-role guard: ${what}, and ${describeRole(role)}. ${instead} ` +
    "If this is the maintainer's own clone, the person runs `bun run setup --role maintainer` " +
    'once, in their terminal.',
})

const FORK =
  'Push the branch to your own fork (`gh repo fork --remote`, then `git push <fork remote> <branch>`) and open a pull request.'

const decidePush = (
  rest: readonly Word[],
  repo: string,
  role: CheckoutRole,
  inThisClone: boolean,
  git: Git
): RoleDecision => {
  const plan = readPush(rest)
  if (plan.repository?.dynamic === true)
    return deny(role, 'the push destination is not written literally', 'Name the remote or URL.')
  const remote = plan.repository?.text ?? defaultRemote(repo, git)
  const upstream = pushUrls(remote, repo, git).find(isUpstreamUrl)
  if (upstream !== undefined)
    return deny(
      role,
      `\`git push\` to "${remote}" reaches the upstream repository (${CANONICAL_REPOSITORY})`,
      FORK
    )
  if (!inThisClone) return allow('a push from another repository')
  const tag =
    plan.tagFlag ??
    taggedRefspec(plan.refspecs, repo, git) ??
    taggingConfig(plan, remote, repo, git)
  return tag === undefined
    ? allow('a branch pushed to a repository that is not upstream')
    : deny(
        role,
        `this push carries a tag (${tag})`,
        'Tags are cut by the release: push the branch alone.'
      )
}

/** Decide over a whole command line, from `cwd`. Git and the role are injected for tests. */
export const decideRole = (
  command: string,
  cwd: string,
  context: {
    readonly role: CheckoutRole
    /** The git common dir of the clone the role belongs to. */
    readonly clone: string | undefined
    readonly git: Git
    readonly readFile: (path: string) => string | undefined
  }
): RoleDecision => {
  const { role, git } = context
  if (role.role === 'maintainer') return allow('maintainer')
  if (!/\bpush\b|\bcommit\b|--role\b/.test(command)) return allow('nothing the role restricts')
  const segments = flattenSegments(command)
  if (segments === undefined)
    return /\bgit\b[^\n]*\bpush\b/.test(command)
      ? deny(
          role,
          'a `git push` in a command line that cannot be read',
          'Run it as its own command.'
        )
      : allow('unreadable command, no push in it')

  for (const { segment, cwd: segCwd } of locateSegments(segments, cwd, (b, p) => resolve(b, p))) {
    const { words } = unwrapLaunchers(segment)
    const texts = words.map((word) => (word.dynamic ? '' : word.text))
    if (
      texts.some((text) => text === 'setup' || text.endsWith('dev/setup.ts')) &&
      /(?:^| )--role[ =]maintainer(?: |$)/.test(texts.join(' '))
    )
      return deny(role, 'an agent may not declare the maintainer role', 'Ask the person.')
    if (commandName(words[0]) !== 'git') continue
    const invocation = gitInvocation(words.slice(1), segCwd)
    if (invocation?.repo === undefined || invocation.sub === undefined) {
      if (texts.includes('push'))
        return deny(role, 'the repository of this `git push` cannot be read', 'Write its path out.')
      continue
    }
    const { repo, sub, rest } = invocation
    const inThisClone =
      context.clone !== undefined &&
      git(['rev-parse', '--path-format=absolute', '--git-common-dir'], repo) === context.clone
    if (sub === 'push') {
      const overrides = texts.filter((_, index) => texts[index - 1] === '-c')
      if (overrides.some((text) => /^(?:remote|url|push|branch)\./i.test(text)))
        return deny(role, 'this push overrides its destination with `-c`', 'Push without `-c`.')
      const decision = decidePush(rest, repo, role, inThisClone, git)
      if (decision.kind === 'deny') return decision
    }
    if (sub === 'commit' && inThisClone) {
      const { subject } = readCommit(rest, repo, context.readFile)
      if (subject !== undefined && RELEASE_SUBJECT.test(subject))
        return deny(
          role,
          `"${subject.slice(0, 60)}" is a release commit`,
          'Releases are cut by the maintainer: use another type.'
        )
    }
  }
  return allow('nothing the role restricts')
}

const readFileOr = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/** Map a raw PreToolUse payload to a decision, for the clone holding `root`. */
export const decideFromPayload = (
  payload: unknown,
  root: string = import.meta.dir
): RoleDecision => {
  if (readString(payload, 'tool_name') !== 'Bash') return allow('not Bash')
  const command = readString(readObject(payload, 'tool_input'), 'command')
  if (command === undefined) return allow('no command')
  return decideRole(command, readString(payload, 'cwd') ?? process.cwd(), {
    role: readCheckoutRole(root),
    clone: gitCommonDirOf(root),
    git: gitOutput,
    readFile: readFileOr,
  })
}

const main = async (): Promise<void> => {
  const payload: unknown = JSON.parse(await Bun.stdin.text())
  const decision = decideFromPayload(payload)
  if (decision.kind === 'deny') process.stdout.write(denyPayload(decision.reason))
}

if (import.meta.main) {
  await main().catch(() => undefined)
  process.exit(0)
}
