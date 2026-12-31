/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app as one builder window reads it for its History tab: every file of
 * its own, its kinds of thing, and the point kept before each change so the
 * person can go back to before it.
 */

import { resolve } from 'node:path'
import { readAppParts, type EntityPart } from '@/domain/models/app/edit-operation-app-parts-service'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { readAppFiles, rootPathOf, type AppFiles } from './assist-history-files'
import { countsNow } from './assist-history-losses'
import { writeContextOf } from './mcp-apps-write-context'
import { loadConfigGraph, type LoadedMcpGraph } from './mcp-config-graph'
import { madeInProject } from './mcp-config-write-made'
import { readSnapshot } from './mcp-config-write-reading'
import { candidateOverlayOf } from './mcp-config-write-target'
import type { TakenDetail } from './app-prelude-dropped-data'
import type { MadeFiles } from './config-history-versions'
import type { ServedApp } from './mcp-apps-list'
import type { ConfigGraphOverlay } from '@/infrastructure/config'

/** The app as its files hold it now. */
export interface AppNow {
  /** Every file of the app's own. */
  readonly files: AppFiles
  /** The whole app as the operations read it, whatever the number of files. */
  readonly app: unknown
  readonly entities: readonly EntityPart[]
}

/** How the app was at one moment, which it can be put back to. */
export interface AppPoint {
  readonly files: AppFiles
  /** The files requests had created by then. */
  readonly made: MadeFiles
  /** The records each kind of thing held; `null` where not counted. */
  readonly counts: Readonly<Record<string, number | null>>
  /** What the change made from there took from the records, while it can come back. */
  readonly took?: readonly TakenDetail[] | undefined
}

/**
 * The app now, read as an operation reads it: a part kept where the AI may not
 * read is out of `app`, and counted all the same in `entities`. The files of
 * `also` are read too, whether the app still uses them or not.
 */
export const readApp = async (app: ServedApp, also: AppFiles = {}): Promise<AppNow | undefined> => {
  if (app.configPath === undefined) return undefined
  const context = writeContextOf(app, app.configPath)
  const files = await readAppFiles(context, Object.keys(also))
  const snapshot = await readSnapshot(context).catch(() => undefined)
  if (files === undefined || snapshot === undefined) return undefined
  const { parsed, whole } = snapshot
  return { files, app: parsed, entities: readAppParts(whole ?? parsed).entities }
}

/** The files requests created in the app, by path in the project. */
export const madeNow = async (app: ServedApp): Promise<MadeFiles> =>
  app.configPath === undefined ? {} : madeInProject(writeContextOf(app, app.configPath))

/** How the app is now, to be put back to later; nothing when it could not be read. */
export const pointNow = async (app: ServedApp): Promise<AppPoint | undefined> => {
  const read = await readApp(app)
  if (read === undefined) return undefined
  const [counts, made] = await Promise.all([countsNow(app, read.entities), madeNow(app)])
  return { files: read.files, made, counts }
}

/** The app as it would be with `files` put back, every other file read as it is. */
export const graphWith = async (
  app: ServedApp,
  files: AppFiles
): Promise<
  { readonly graph: LoadedMcpGraph; readonly overlay: ConfigGraphOverlay } | undefined
> => {
  if (app.configPath === undefined) return undefined
  const { configPath, env } = writeContextOf(app, app.configPath)
  const overlay = await candidateOverlayOf(
    await Promise.all(
      Object.entries(files).map(async ([path, content]) => ({
        target: await landingPathOf(resolve(app.folder, path)),
        content,
      }))
    )
  )
  const graph = await loadConfigGraph(configPath, overlay, env).catch(() => undefined)
  return graph === undefined ? undefined : { graph, overlay }
}

/** The kinds of thing the app would have with `files` put back. */
export const entitiesWith = async (
  app: ServedApp,
  files: AppFiles
): Promise<readonly EntityPart[] | undefined> => {
  const read = await graphWith(app, files)
  return read === undefined ? undefined : readAppParts(read.graph.parsed).entities
}

/** The app's root file, by its path in the project. */
export const rootFileOf = (app: ServedApp): string =>
  app.configPath === undefined ? '' : rootPathOf(writeContextOf(app, app.configPath))
