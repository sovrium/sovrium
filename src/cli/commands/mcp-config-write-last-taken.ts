/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an app last took, for the questions a write is asked about
 * (`mcp-config-write-hold.ts`): the tables a change is compared with, and every
 * detail the next start lets go, whichever write took it out.
 *
 * The app's database says it. When it cannot be read, the versions of the app's
 * file the project saved do: only those the candidate takes a number or a name
 * from are compared with, so any other edit is asked nothing more.
 */

import { resolve } from 'node:path'
import {
  readAppParts,
  type EntityPart,
  type FieldPart,
} from '@/domain/models/app/edit-operation-app-parts-service'
import { partsLetGo } from '@/domain/models/app/edit-operation-leaving-values-service'
import {
  findDetailsLetGo,
  letGoNames,
  type DetailLetGo,
} from '@/domain/models/app/tables/destructive-change-validation'
import { tablesOfConfig, takesFromVersion } from '@/domain/models/app/tables/last-taken-service'
import { lossesToCount } from '@/domain/models/app/tables/value-change-service'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import {
  countAppRecords,
  inAppEnv,
  type RecordCount,
  type RecordCountTarget,
} from './app-prelude-record-counts'
import { readAppTakenTables } from './app-prelude-stored-names'
import { graphEnvOf, loadConfigGraph } from './mcp-config-graph'
import { candidateOverlayOf } from './mcp-config-write-target'
import type { LoadedMcpGraph } from './mcp-config-graph'
import type { ConfigWriteContext } from './mcp-config-write'
import type { PlannedFile } from './mcp-config-write-plan'
import type { App } from '@/domain/models/app'
import type { LastTakenTables } from '@/domain/models/app/tables/last-taken-service'

type Tables = NonNullable<App['tables']>

/** The app as it is, decoded; `undefined` when it does not decode, which the hold reads as no app. */
export const decodedBefore = async (
  before: Readonly<LoadedMcpGraph> | undefined
): Promise<App | undefined> => {
  if (before === undefined) return undefined
  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(before.parsed, { refSources: before.refSources })
  return decoded.valid ? decoded.app : undefined
}

/** The settings the tables of a version that no longer decodes are read with. */
const UNDECODED_SETTINGS = { read: ['admin'], update: ['admin'], delete: ['admin'] }

/** The tables of a saved version, decoded; by the names and numbers it holds when it no longer decodes. */
const versionTables = async (version: unknown): Promise<Tables> => {
  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(version)
  if (decoded.valid) return decoded.app.tables ?? []
  return readAppParts(version).entities.map(({ id, name, fields }) => ({
    ...(id === undefined ? {} : { id }),
    name,
    fields: fields.map((field) => ({ id: field.id, name: field.name, type: field.type })),
    permissions: UNDECODED_SETTINGS,
  })) as Tables
}

/**
 * The tables the database may have last taken, for a candidate to be compared
 * with: its own, alone; when it cannot be read, those of each saved version the
 * candidate takes a number or a name from, newest first, each once.
 */
export const takenVersions = async (
  taken: LastTakenTables,
  currentParsed: unknown,
  candidateParsed: unknown
): Promise<readonly Tables[]> => {
  if (taken.kind === 'none') return []
  if (taken.kind === 'read') return [taken.tables]
  const takenFrom = taken.versions.filter((version) =>
    takesFromVersion(version, currentParsed, candidateParsed)
  )
  const distinct = new Map(
    takenFrom.map((version) => [JSON.stringify(tablesOfConfig(version)), version] as const)
  )
  return Promise.all([...distinct.values()].map(versionTables))
}

/** A detail an earlier change took values of, which the next start lets go too, with their count. */
export interface EarlierLoss {
  readonly entity: EntityPart
  readonly field: FieldPart
  readonly count: RecordCount
  /** Its values are lost in part alone: the nearest its new kind holds stays. */
  readonly inPart: boolean
  /** That earlier change was allowed to let its values go. */
  readonly allowed: boolean
}

/** What a write lets go beside what it takes itself, and every detail a yes to it covers. */
export interface EarlierLosses {
  readonly losses: readonly EarlierLoss[]
  readonly covered: readonly string[]
}

/** What to count of a detail that loses values, and whether it is of those lost in part alone. */
export interface LossTarget {
  readonly target: RecordCountTarget
  readonly inPart: boolean
}

/**
 * The records holding the values a detail loses, in the trash too, under the
 * names they are kept: those lost in part apart, where the change may keep one.
 */
export const lossTargets = ({ kept, detail, after }: DetailLetGo): readonly LossTarget[] =>
  after === undefined
    ? [{ target: { ...kept, written: true, trashed: true }, inPart: false }]
    : lossesToCount(detail, after).map((that) => ({
        target: { ...kept, trashed: true, changing: { before: detail, after, that } },
        inPart: that === 'inPart',
      }))

/**
 * What the next start would let go that earlier writes took out, were `files`
 * written in the project: each detail named and counted where its values are
 * kept, one that holds none left out. An app that does not load covers nothing.
 */
export const earlierLosses = async (
  given: Readonly<ConfigWriteContext>,
  files: ReadonlyArray<Pick<PlannedFile, 'path' | 'content'>>
): Promise<EarlierLosses> => {
  const context = await inAppEnv(given)
  const targets = await Promise.all(
    files.map(async ({ path, content }) =>
      content === undefined
        ? []
        : [{ target: await landingPathOf(resolve(context.projectDir, path)), content }]
    )
  )
  const overlay = await candidateOverlayOf(targets.flat())
  const [before, candidate] = await Promise.all(
    [undefined, overlay].map((bytes) =>
      loadConfigGraph(context.configPath, bytes, graphEnvOf(context)).catch(() => undefined)
    )
  )
  if (before === undefined || candidate === undefined) return { losses: [], covered: [] }
  const taken = await readAppTakenTables(context.projectDir, context.env)
  const lost = findDetailsLetGo(before.parsed, candidate.parsed, taken)
  const [now, next] = [before, candidate].map(({ parsed }) => readAppParts(parsed).entities)
  const earlier = lost
    .filter((one) => one.earlier)
    .flatMap((one) => {
      const parts = partsLetGo(one, now ?? [], next ?? [])
      return parts === undefined ? [] : lossTargets(one).map((each) => ({ ...each, one, parts }))
    })
  const counts = await countAppRecords(
    context.projectDir,
    context.env,
    earlier.map(({ target }) => target)
  )
  return {
    losses: earlier
      .map(({ one, parts, inPart }, index) => ({
        ...parts,
        inPart,
        allowed: one.allowed,
        count: counts[index] ?? null,
      }))
      .filter(({ count }) => count !== 0),
    covered: letGoNames(lost),
  }
}
