/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bounds 3 to 7 of the guarded writer (`mcp-config-write.ts`): everything
 * decided about a candidate before a byte moves. A write judges its own bytes,
 * a going back the files it would put back, and an edit operation the change it is
 * about to ask the person about: a question is only asked about a change that
 * can be made.
 */

import { graphEnvOf, loadConfigGraph } from './mcp-config-graph'
import { heldAssetRefusal } from './mcp-config-write-assets'
import { postDecodeRefusal, preflightRefusal, refusal } from './mcp-config-write-boot-checks'
import { fieldIdShiftRefusal, refAdmission, RefNotAdmitted } from './mcp-config-write-guards'
import { holdOf } from './mcp-config-write-hold'
import type { LoadedMcpGraph } from './mcp-config-graph'
import type { ConfigWriteContext } from './mcp-config-write'
import type { JudgedPlan } from './mcp-config-write-plan'
import type { ConfigToolOutcome } from '@/application/use-cases/config/config-mcp-tool-call'
import type { ConfigGraphOverlay } from '@/infrastructure/config'

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const envOf = (context: Readonly<ConfigWriteContext>) => context.env ?? process.env

const refusalOf = (message: string | undefined): ConfigToolOutcome | undefined =>
  message === undefined ? undefined : refusal(message)

/** The verdict on a candidate, plus the graph a snapshot would record. */
export interface Judgement {
  readonly refusal?: ConfigToolOutcome
  /** What `sovrium validate` warns about in an accepted candidate, `_config_validate`'s list. */
  readonly notices?: readonly string[]
  /**
   * The graph as it stands on disk, when it loaded. Absent when the config is
   * currently broken: nothing coherent to snapshot or to diff against. The write
   * still goes ahead, since refusing to repair a broken config would be the worst
   * possible moment to withhold the tool.
   */
  readonly before?: LoadedMcpGraph | undefined
}

/** Judge the app as it would read with `overlay`'s bytes in place: a write, or a going back. */
export const judgeCandidate = async (
  context: Readonly<ConfigWriteContext>,
  overlay: ConfigGraphOverlay,
  request: JudgedPlan
): Promise<Judgement> => {
  const before = await loadConfigGraph(context.configPath, undefined, graphEnvOf(context)).catch(
    () => undefined
  )

  // Bound 4 arrives here: a `$ref` it refuses throws, and is reported verbatim.
  const admitRef = refAdmission(context.projectDir, envOf(context))
  const candidate = await loadConfigGraph(
    context.configPath,
    overlay,
    graphEnvOf(context),
    admitRef
  ).catch((error: unknown) => ({
    failure: error instanceof RefNotAdmitted ? error.message : `Refused: ${describe(error)}`,
  }))
  if ('failure' in candidate) return { refusal: refusal(candidate.failure), before }

  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(candidate.parsed, { refSources: candidate.refSources })
  if (!decoded.valid) {
    return {
      refusal: refusal(
        `Refused: the candidate does not decode as part of this app — ` +
          `${decoded.errors[0] ?? 'see findings'}`,
        { findings: decoded.findings }
      ),
      before,
    }
  }

  const project = { configPath: context.configPath, env: envOf(context) }
  const blocked =
    // Before the sweeps below, which read every asset.
    refusalOf(await heldAssetRefusal(project, before, candidate)) ??
    (await postDecodeRefusal(decoded, candidate.refSources)) ??
    (await preflightRefusal(decoded.app, decoded.authoredTableIds, envOf(context))) ??
    // Bound 6, and opening records to anyone: the person's decision (`mcp-config-write-hold.ts`).
    (await holdOf(context, request, {
      before,
      candidate: decoded,
      candidateParsed: candidate.parsed,
    })) ??
    refusalOf(fieldIdShiftRefusal(before?.parsed, candidate.parsed, request.putsBack))

  if (blocked !== undefined) return { refusal: blocked, before }
  const { validateNoticeList } = await import('./validate')
  return { before, notices: await validateNoticeList(decoded, context.configPath) }
}
