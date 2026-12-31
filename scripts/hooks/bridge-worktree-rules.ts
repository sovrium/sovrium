#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PostToolUse hook: the worktree rule bridge. Wired in `.claude/settings.json`
 * with matcher `Read|Edit|Write|Bash`.
 *
 * WHY THIS EXISTS
 *   A rule in `.claude/rules/` with `paths:` frontmatter loads when a tool
 *   touches a matching file, but the match is made against the directory the
 *   SESSION started in. A file in a sibling worktree (`../sovrium-<slug>/…`)
 *   or a harness worktree (`.claude/worktrees/agent-<id>/…`) never matches, so
 *   a lane working there receives none of `layout.md`, `data-loading.md`,
 *   `quality-gates.md` and the rest (harness-context.md, F3).
 *
 *   This hook restores the signal: when the touched file sits in a registered
 *   worktree other than the session's own, it maps the file to its
 *   repository-relative path, matches that path against every rule's `paths:`
 *   (read from THAT worktree's `.claude/rules/`, since the lane's branch may
 *   have changed a rule), and returns `additionalContext` NAMING the rules to
 *   Read in that worktree. Once per rule, per worktree, per agent, per session.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *   - It does not inline a rule's text. A 40k rule pasted on every match would
 *     undo the context budget, and the hook output cap is 10,000 characters
 *     anyway. It names the file; the agent Reads it.
 *   - It cannot force the Read. It is a reminder delivered as a system
 *     reminder beside the tool result; an agent can still ignore it.
 *   - It never blocks. PostToolUse runs after the tool, and this script exits 0
 *     whatever happens.
 *   - It does not bridge rules WITHOUT `paths:`: those load at start for every
 *     session and subagent already.
 *   - It reads a `Bash` command only when the command is one plain single-file
 *     read (`cat f`, `head -n 20 f`, `sed -n '1,9p' f`, …) with no pipe,
 *     redirection, chaining, substitution or glob. Anything else is skipped:
 *     guessing which file a compound command reads would name rules for the
 *     wrong file.
 *
 * FAIL-OPEN CONTRACT
 *   Every ambiguity resolves to SILENCE: unparseable stdin, no session id, git
 *   not answering, an unreadable rule, a frontmatter that does not parse, a
 *   state directory that cannot be written. The process always exits 0.
 *
 * ESCAPE HATCH
 *   `SOVRIUM_DISABLE_RULE_BRIDGE=1`, or delete the `PostToolUse` block from
 *   `.claude/settings.json`.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { withNoLazyFetch } from '../lib/git-env'
import { isInside, parseWorktreeList } from '../lib/worktree-facts'

/** Environment variable that turns this hook into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_RULE_BRIDGE'

/** Checked by exact name: the settings matcher is a regex, and `Edit` also
 * matches `NotebookEdit`. */
const FILE_TOOLS: ReadonlySet<string> = new Set(['Read', 'Edit', 'Write'])

/** Where the harness keeps the worktrees it creates inside the checkout. */
const HARNESS_WORKTREES_SEGMENT = `.claude${sep}worktrees${sep}`

export type ScopedRule = {
  /** Rule path relative to the worktree root, e.g. `.claude/rules/layout.md`. */
  readonly file: string
  readonly patterns: readonly string[]
}

/**
 * The `paths:` of a rule, or undefined when the rule has none.
 *
 * Undefined covers three cases the harness treats alike: no frontmatter, a
 * frontmatter without `paths:`, and a frontmatter that does not parse (F6: the
 * rule then loads ALWAYS). In all three the rule is already in context, so
 * there is nothing to bridge.
 */
export const parseRulePaths = (text: string): readonly string[] | undefined => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (match === null || match[1] === undefined) return undefined
  try {
    const parsed: unknown = Bun.YAML.parse(match[1])
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const { paths } = parsed as Record<string, unknown>
    if (typeof paths === 'string') return paths.trim() === '' ? undefined : [paths.trim()]
    if (!Array.isArray(paths)) return undefined
    const strings = paths.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    return strings.length === 0 ? undefined : strings.map((p) => p.trim())
  } catch {
    return undefined
  }
}

/** True when `relPath` (forward slashes) matches any of the glob patterns. */
export const matchesAny = (relPath: string, patterns: readonly string[]): boolean =>
  patterns.some((pattern) => {
    try {
      return new Bun.Glob(pattern).match(relPath)
    } catch {
      return false
    }
  })

/** The rules whose `paths:` match `relPath`, in their listed order. */
export const selectRules = (rules: readonly ScopedRule[], relPath: string): readonly string[] =>
  rules.filter((rule) => matchesAny(relPath, rule.patterns)).map((rule) => rule.file)

export { parseWorktreeList } from '../lib/worktree-facts'

/**
 * The deepest registered worktree holding `target`. Deepest, because a harness
 * worktree under `.claude/worktrees/` is also inside the primary checkout.
 */
export const owningWorktree = (target: string, worktrees: readonly string[]): string | undefined =>
  worktrees
    .filter((root) => isInside(root, target))
    .reduce<string | undefined>(
      (best, root) => (best === undefined || root.length > best.length ? root : best),
      undefined
    )

/** Flags of `head`/`tail`/`sed` that consume the next argument. */
const VALUE_FLAGS: Readonly<Record<string, ReadonlySet<string>>> = {
  head: new Set(['-n', '-c']),
  tail: new Set(['-n', '-c']),
  sed: new Set(['-e', '-f']),
  cat: new Set(),
  less: new Set(),
  bat: new Set(['-r', '--line-range', '-l', '--language']),
}

/** Split a command on whitespace, honouring single and double quotes (no escapes). */
const tokenize = (command: string): readonly string[] | undefined => {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | undefined
  let started = false
  for (const ch of command) {
    if (quote !== undefined) {
      if (ch === quote) quote = undefined
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      started = true
    } else if (ch === ' ' || ch === '\t') {
      if (started) tokens.push(current)
      current = ''
      started = false
    } else {
      current += ch
      started = true
    }
  }
  if (quote !== undefined) return undefined
  if (started) tokens.push(current)
  return tokens
}

/**
 * The one file a plain single-file read command reads, or undefined.
 *
 * Accepts `cat|head|tail|less|bat <flags> <file>` and `sed -n '<script>' <file>`.
 * Refuses anything with shell syntax that could change which file is read or add
 * a second one: pipes, redirections, `;`, `&`, substitution, globs, newlines,
 * backslashes, a `~` or `$` path.
 */
export const singleFileFromBash = (command: string): string | undefined => {
  const trimmed = command.trim()
  if (trimmed === '' || /[|;&<>`$()*?[\]{}\\\n~]/.test(trimmed)) return undefined
  const tokens = tokenize(trimmed)
  if (tokens === undefined || tokens.length < 2) return undefined
  const [verb, ...rest] = tokens
  if (verb === undefined) return undefined
  const valueFlags = VALUE_FLAGS[verb]
  if (valueFlags === undefined) return undefined

  const positional: string[] = []
  let skipNext = false
  for (const token of rest) {
    if (skipNext) {
      skipNext = false
    } else if (token.startsWith('-') && token !== '-') {
      if (valueFlags.has(token)) skipNext = true
    } else {
      positional.push(token)
    }
  }
  if (skipNext) return undefined

  // `sed -n '1,9p' file`: the first positional is the script, unless one was
  // given with -e (then every positional is a file).
  const usesScriptFlag = rest.includes('-e') || rest.includes('-f')
  const files = verb === 'sed' && !usesScriptFlag ? positional.slice(1) : positional
  if (verb === 'sed' && !rest.includes('-n')) return undefined
  return files.length === 1 && files[0] !== '-' ? files[0] : undefined
}

export type BridgeInput = {
  readonly target: string
  /** The directory the harness matches `paths:` against natively. */
  readonly nativeRoot: string
  readonly worktrees: readonly string[]
}

export type BridgeTarget = { readonly worktree: string; readonly relPath: string }

/**
 * Where to bridge, or undefined when the harness already matches the file
 * natively (its deepest worktree IS the project directory) or no worktree owns it.
 */
export const planBridge = (input: BridgeInput): BridgeTarget | undefined => {
  const worktree = owningWorktree(input.target, input.worktrees)
  if (worktree === undefined || worktree === input.nativeRoot) return undefined
  const relPath = relative(worktree, input.target).split(sep).join('/')
  if (relPath === '' || relPath.startsWith('..')) return undefined
  return { worktree, relPath }
}

/** The reminder text. Names the rules; never inlines them. */
export const buildContext = (target: BridgeTarget, ruleFiles: readonly string[]): string => {
  const list = ruleFiles.map((file) => `- ${join(target.worktree, file)}`).join('\n')
  return (
    `Path-scoped project rules apply to ${target.relPath} in the worktree ${target.worktree}, ` +
    `but Claude Code does not load them for a file outside the session's own checkout. ` +
    `Read each of these before continuing work on files they cover (this reminder is given ` +
    `once per rule per session):\n${list}`
  )
}

/**
 * Claim `key` for this session: true the first time, false afterwards.
 * One empty file per key, created with `wx`, so two concurrent hooks cannot
 * both win.
 */
export const claimOnce = (stateDir: string, key: string): boolean => {
  const name = createHash('sha256').update(key).digest('hex').slice(0, 32)
  try {
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(join(stateDir, name), '', { flag: 'wx' })
    return true
  } catch {
    return false
  }
}

/** The per-session state directory, outside the repository. */
export const stateDirFor = (sessionId: string, root: string = tmpdir()): string =>
  join(root, 'sovrium-rule-bridge', sessionId.replace(/[^A-Za-z0-9_-]/g, '_'))

/** Load the scoped rules of one worktree. Unreadable files are skipped. */
export const loadScopedRules = (worktree: string): readonly ScopedRule[] => {
  const dir = join(worktree, '.claude', 'rules')
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.md'))
      .sort()
      .flatMap((name) => {
        try {
          const patterns = parseRulePaths(readFileSync(join(dir, name), 'utf8'))
          return patterns === undefined ? [] : [{ file: `.claude/rules/${name}`, patterns }]
        } catch {
          return []
        }
      })
  } catch {
    return []
  }
}

const gitOutput = (args: readonly string[], cwd: string): string | undefined => {
  try {
    const proc = Bun.spawnSync(['git', ...args], {
      cwd,
      env: withNoLazyFetch(process.env),
      stdout: 'pipe',
      stderr: 'ignore',
    })
    if (proc.exitCode !== 0) return undefined
    const out = proc.stdout.toString().trim()
    return out === '' ? undefined : out
  } catch {
    return undefined
  }
}

const realpathOr = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined

const stringField = (value: unknown, key: string): string | undefined => {
  const candidate = field(value, key)
  return typeof candidate === 'string' && candidate !== '' ? candidate : undefined
}

/** The path the tool touched, or undefined when it touched no single file. */
export const targetPathOf = (payload: unknown): string | undefined => {
  const toolName = stringField(payload, 'tool_name')
  const toolInput = field(payload, 'tool_input')
  if (toolName === undefined) return undefined
  if (FILE_TOOLS.has(toolName)) return stringField(toolInput, 'file_path')
  if (toolName === 'Bash') {
    const command = stringField(toolInput, 'command')
    return command === undefined ? undefined : singleFileFromBash(command)
  }
  return undefined
}

/**
 * Cheap pre-check, before any git call: a file under the session's project
 * directory that is not inside a harness worktree is matched by the harness
 * natively. This is the common case and costs no spawn.
 */
export const isNativeFastPath = (target: string, projectDir: string): boolean =>
  isInside(projectDir, target) &&
  !`${relative(projectDir, target)}${sep}`.includes(HARNESS_WORKTREES_SEGMENT)

export type HookOptions = {
  /** Root of the session's state; defaults to the system temp directory. */
  readonly stateRoot?: string
  /**
   * The directory whose `.claude/` the session loaded, i.e. where the harness
   * matches `paths:` natively. Defaults to `CLAUDE_PROJECT_DIR`, which the
   * harness sets for every hook, then to the git root of the payload's cwd.
   * NOT the cwd itself: a subagent spawned with `isolation: "worktree"` runs
   * with its worktree as cwd but takes its rules from the main conversation
   * (F3), so its own files are exactly the ones that need bridging.
   */
  readonly projectDir?: string
}

/**
 * Map a raw PostToolUse payload to the `additionalContext` string, or
 * undefined for silence. Exported for the end-to-end test.
 */
export const contextFromPayload = (
  payload: unknown,
  options: HookOptions = {}
): string | undefined => {
  const sessionId = stringField(payload, 'session_id')
  const rawTarget = targetPathOf(payload)
  if (sessionId === undefined || rawTarget === undefined) return undefined

  const cwd = realpathOr(stringField(payload, 'cwd') ?? process.cwd())
  const target = realpathOr(isAbsolute(rawTarget) ? rawTarget : resolve(cwd, rawTarget))
  const declaredProjectDir = options.projectDir ?? process.env['CLAUDE_PROJECT_DIR']
  const projectDir =
    declaredProjectDir !== undefined && declaredProjectDir !== ''
      ? realpathOr(declaredProjectDir)
      : (() => {
          const top = gitOutput(['rev-parse', '--show-toplevel'], cwd)
          return top === undefined ? undefined : realpathOr(top)
        })()
  if (projectDir === undefined) return undefined
  if (isNativeFastPath(target, projectDir)) return undefined

  const porcelain = gitOutput(['worktree', 'list', '--porcelain'], projectDir)
  if (porcelain === undefined) return undefined

  const plan = planBridge({
    target,
    nativeRoot: projectDir,
    worktrees: parseWorktreeList(porcelain).map(realpathOr),
  })
  if (plan === undefined) return undefined

  const matched = selectRules(loadScopedRules(plan.worktree), plan.relPath)
  if (matched.length === 0) return undefined

  // `agent_id` is present only inside a subagent; the main conversation shares
  // the session id, so it gets its own key.
  const agent = stringField(payload, 'agent_id') ?? 'main'
  const stateDir = stateDirFor(sessionId, options.stateRoot)
  const fresh = matched.filter((file) =>
    claimOnce(stateDir, `${agent}\u0000${plan.worktree}\u0000${file}`)
  )
  return fresh.length === 0 ? undefined : buildContext(plan, fresh)
}

const main = async (): Promise<void> => {
  if (process.env[DISABLE_ENV_VAR] === '1') return
  const payload: unknown = JSON.parse(await Bun.stdin.text())
  const context = contextFromPayload(payload)
  if (context === undefined) return
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: context },
    })
  )
}

if (import.meta.main) {
  // Silence is the no-op signal, and exit 0 is unconditional: a reminder hook
  // must never be the reason a tool result is lost.
  await main().catch(() => undefined)
  process.exit(0)
}
