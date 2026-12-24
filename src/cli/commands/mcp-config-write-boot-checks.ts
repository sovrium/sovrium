/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a candidate that decodes would also boot: the sweeps `sovrium
 * validate` runs after the decode, then what the running app's database would
 * refuse. Two of the bounds `mcp-config-write.ts` holds a config write to.
 */

import { CONFIG_TOOL_INVALID_PARAMS } from '@/application/use-cases/config/config-mcp-tool-call'
import { messageAsConfigFinding } from '@/domain/kernel/config-parsing/decode-report-format'
import { defaultLockDir } from '@/domain/models/process-env/data-dir'
import type { ConfigToolOutcome } from '@/application/use-cases/config/config-mcp-tool-call'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'

/** A config tool's refusal: the sentence, and the structured detail beside it. */
export const refusal = (message: string, data?: unknown): ConfigToolOutcome => ({
  kind: 'refused',
  code: CONFIG_TOOL_INVALID_PARAMS,
  message,
  ...(data === undefined ? {} : { data }),
})

/**
 * The findings of the sweeps `sovrium validate` runs AFTER the decode.
 *
 * `runPostDecodeChecks` is that command's own, imported rather than mirrored: a
 * candidate that decodes and would then refuse to boot must not reach the disk,
 * and two copies of that rule would be free to disagree about which configs are
 * safe. The same reasoning already makes `_config_validate` import it.
 */
export const postDecodeRefusal = async (
  decoded: Readonly<{ readonly raw: unknown; readonly app: App }>,
  refSources: ReadonlyMap<string, string>
): Promise<ConfigToolOutcome | undefined> => {
  const { runPostDecodeChecks } = await import('./validate-post-decode-checks')
  const errors = await runPostDecodeChecks(decoded, refSources)
  if (errors.length === 0) return undefined
  return refusal(`Refused: ${errors[0] ?? 'the candidate would not boot.'}`, {
    findings: errors.map((error) => messageAsConfigFinding(error)),
  })
}

/** Whether an instance is actually serving — the gate bound 5 hangs on. */
const isServerRunning = async (env: Readonly<Record<string, string | undefined>>) => {
  const { readLockFile, isProcessRunning } = await import('@/infrastructure/server/lock-file')
  const lock = await readLockFile(env['SOVRIUM_LOCK_DIR'] || defaultLockDir(env))
  return lock !== undefined && isProcessRunning(lock.pid)
}

/**
 * Bound 5 — what the LIVE database would refuse.
 *
 * Skipped entirely when nothing is running, because there is no live database
 * to ask and a planner run against a file that does not exist yet would report
 * every table as new. `planDatabaseRefusals` is itself the CLI's sanctioned
 * database seam (`cli-database` in `[internal ref]`).
 *
 * ## An UNANSWERABLE planner does not refuse a write, unlike `--watch`'s
 *
 * The `--watch` pre-flight (`reload-preflight.ts`) decides whether to STOP a live
 * listener; this one only whether to touch a FILE. Nothing is torn down, and the
 * operator's reload afterwards meets that pre-flight, which refuses on the safe
 * side of the stop. A refusal here would strand an edit the write cannot hurt.
 */
export const preflightRefusal = async (
  app: App,
  authoredTableIds: AuthoredTableIds,
  env: Readonly<Record<string, string | undefined>>
): Promise<ConfigToolOutcome | undefined> => {
  if (!(await isServerRunning(env))) return undefined
  const { planDatabaseRefusals } = await import('./app-prelude')
  const planned = await planDatabaseRefusals(app, authoredTableIds, env)
  if (planned.kind === 'unanswerable') return undefined
  const { refusals } = planned
  if (refusals.length === 0) return undefined
  return refusal(
    `Refused: the database this app is running against would reject this change, so the file ` +
      `has been left alone.\n${refusals.join('\n')}`
  )
}
