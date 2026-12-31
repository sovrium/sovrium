#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PostToolUse hook: stamp the copyright header on a file the moment an agent
 * WRITES it. Wired in `.claude/settings.json` with matcher `Write`.
 *
 * WHY THIS EXISTS
 *   CLAUDE.md requires the header on every licensed source file.
 *   The rule is deterministic, so it is a hook: the header the license script
 *   would add is added as the file lands.
 *
 * WHAT IT DOES
 *   For a `Write` whose file is one `bun run license` covers (the
 *   `INCLUDE_PATTERNS` and `EXCLUDE_PATTERNS` of `scripts/lib/license-header.ts`,
 *   which the license script imports too: `src/`, `scripts/`, `specs/`,
 *   `eslint/`, the desktop front end; never a `*.generated.ts`), and whose
 *   content has NO header, it writes the header in, after a shebang if there is
 *   one, and returns `additionalContext` telling the agent the file changed on
 *   disk, so its next `Edit` starts from a fresh `Read`.
 *
 * WHAT IT DOES NOT DO
 *   - It never refreshes a STALE year span: that is the release run's job, and a
 *     hook rewriting a header the writer chose would surprise it.
 *   - It does not act on `Edit` (an edit cannot remove a header without the
 *     writer meaning to) or on a file outside a git checkout.
 *   - It never blocks: PostToolUse runs after the write.
 *
 * WHY WRITING FROM A HOOK IS SAFE HERE
 *   The hook writes the one file the agent has just written, in the checkout
 *   the agent wrote it in, with the bytes `bun run license` would produce; the
 *   worktree guards already ran in PreToolUse. A concurrent peer cannot be
 *   holding the same new file.
 *
 * FAIL-OPEN CONTRACT
 *   Unparseable stdin, git not answering, a file that cannot be read or
 *   written: silence. Always exits 0.
 *
 * ESCAPE HATCH
 *   `SOVRIUM_DISABLE_LICENSE_HOOK=1` in the environment Claude Code was started
 *   with, or delete this hook's entry from `.claude/settings.json`; `bun run
 *   license` remains the manual path.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { isLicensedPath, withLicenseHeader } from '../lib/license-header'
import { gitOutput, readObject, readString, realpathOr } from '../lib/worktree-facts'

/** Environment variable that turns this hook into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_LICENSE_HOOK'

/** The repository-relative path of `file`, or undefined outside a checkout. */
const repoRelative = (file: string): string | undefined => {
  const top = gitOutput(['rev-parse', '--show-toplevel'], dirname(file))
  if (top === undefined) return undefined
  const rel = relative(realpathOr(top), realpathOr(file))
  return rel.startsWith('..') || isAbsolute(rel) ? undefined : rel.split(sep).join('/')
}

/**
 * Stamp the header when needed. Returns the `additionalContext` to send, or
 * undefined for silence. File access is injected for tests.
 */
export const stampFromPayload = (
  payload: unknown,
  deps: {
    readonly read: (path: string) => string
    readonly write: (path: string, content: string) => void
    readonly relPath: (path: string) => string | undefined
  } = {
    read: (path) => readFileSync(path, 'utf8'),
    write: (path, content) => writeFileSync(path, content),
    relPath: repoRelative,
  }
): string | undefined => {
  if (readString(payload, 'tool_name') !== 'Write') return undefined
  const rawPath = readString(readObject(payload, 'tool_input'), 'file_path')
  if (rawPath === undefined) return undefined
  const cwd = readString(payload, 'cwd') ?? process.cwd()
  const file = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath)
  const rel = deps.relPath(file)
  if (rel === undefined || !isLicensedPath(rel)) return undefined
  try {
    const stamped = withLicenseHeader(deps.read(file))
    if (stamped === undefined) return undefined
    deps.write(file, stamped)
  } catch {
    return undefined
  }
  return (
    `The license hook added the copyright header to ${rel} (the header \`bun run license\` adds). ` +
    `The file changed on disk after your Write: Read it again before you Edit it.`
  )
}

const main = async (): Promise<void> => {
  if (process.env[DISABLE_ENV_VAR] === '1') return
  const payload: unknown = JSON.parse(await Bun.stdin.text())
  const context = stampFromPayload(payload)
  if (context === undefined) return
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: context },
    })
  )
}

if (import.meta.main) {
  await main().catch(() => undefined)
  process.exit(0)
}
