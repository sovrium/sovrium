#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Notification hook: a desktop notification when Claude Code wants attention.
 * Wired in `.claude/settings.json` with an empty matcher.
 *
 * It uses whichever notifier the machine has (`terminal-notifier` on macOS,
 * `notify-send` on a Linux desktop) and does nothing on a machine with neither,
 * such as a container: a missing notifier is not worth an error on every
 * notification. Always exits 0.
 *
 * ESCAPE HATCH
 *   `SOVRIUM_DISABLE_NOTIFY_HOOK=1` in the environment Claude Code was started
 *   with.
 */

import { readString } from '../lib/worktree-facts'

/** Environment variable that turns this hook into a no-op. */
export const DISABLE_ENV_VAR = 'SOVRIUM_DISABLE_NOTIFY_HOOK'

const TITLE = 'Claude Code'

/** The notifier command for this machine, or `undefined` when it has none. Pure. */
export const notifierCommand = (
  message: string,
  has: (binary: string) => boolean
): readonly string[] | undefined => {
  if (has('terminal-notifier'))
    return ['terminal-notifier', '-message', message, '-title', TITLE, '-sound', 'Ping']
  return has('notify-send') ? ['notify-send', '--', TITLE, message] : undefined
}

const main = async (): Promise<void> => {
  if (process.env[DISABLE_ENV_VAR] === '1') return
  const payload: unknown = JSON.parse(await Bun.stdin.text())
  if (readString(payload, 'hook_event_name') !== 'Notification') return
  const command = notifierCommand(
    readString(payload, 'message') ?? 'Task completed',
    (binary) => Bun.which(binary) !== null
  )
  if (command === undefined) return
  Bun.spawnSync([...command], { stdout: 'ignore', stderr: 'ignore', timeout: 3000 })
}

if (import.meta.main) {
  await main().catch(() => undefined)
  process.exit(0)
}
