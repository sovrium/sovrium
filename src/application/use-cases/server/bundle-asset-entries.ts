/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { dirname, join, relative } from 'node:path'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import {
  everythingServersKeep,
  leftOutPathOf,
  type LeftOutPath,
  type ServerPlaces,
} from '@/domain/kernel/identity/left-out-path'
import { heldBecause } from './bundle-left-out'
import { BUNDLE_CONFIG_ENTRY } from './bundle-manifest'
import { BundleRefusal } from './bundle-refusal'
import { toEntryPath } from './config-tree-entries'

/** The `path` of every entry the validated document declares under `assets`. */
const declaredAssetPaths = (document: Readonly<Record<string, unknown>>): readonly string[] => {
  const { assets } = document
  if (!Array.isArray(assets)) return []
  return assets.flatMap((asset: unknown) =>
    typeof asset === 'object' && asset !== null && typeof Reflect.get(asset, 'path') === 'string'
      ? [String(Reflect.get(asset, 'path'))]
      : []
  )
}

/** What of the bundle request names the assets: the config file, absolute, and its document. */
interface AssetsRequest {
  readonly configPath: string
  readonly document: Readonly<Record<string, unknown>>
  /** Where the settings of a server put its own files, absolute. */
  readonly serverFiles: ServerPlaces
}

/** An asset no bundle carries, and why: named by the path the config declares, the line to change. */
interface Held {
  readonly path: string
  readonly out: LeftOutPath
}

// Local on purpose: an exported Effect-returning helper must open a span (Effect Span Census).
const refuseHeld = ({ path, out }: Held) =>
  Effect.fail(
    new BundleRefusal({
      reason: `The asset "${path}" ${heldBecause(path, out)}`,
      guidance: 'Remove it from the list under assets, then run the command again.',
    })
  )

/** One declared asset: its path, and the project path of the file it leads to, the same but through a link. */
interface Asset {
  readonly path: string
  readonly leadsTo: string
  readonly file: string
}

/** Where each asset really is. One that is not there keeps its path, and is refused when it is read. */
const locatedAssets = (projectDir: string, paths: readonly string[]) =>
  Effect.gen(function* () {
    const workspace = yield* BackupWorkspace
    const project = (yield* workspace.realPath(projectDir)) ?? projectDir
    return yield* Effect.forEach(paths, (path) =>
      Effect.map(workspace.realPath(join(projectDir, path)), (real): Asset =>
        real === undefined
          ? { path, leadsTo: path, file: join(projectDir, path) }
          : { path, leadsTo: toEntryPath(relative(project, real)), file: real }
      )
    )
  })

/**
 * Why no bundle carries `asset`, judged by its path and by the file it leads to.
 * The second is said of the path itself, since where its link leads is not in the config.
 */
const heldAsset = (
  { path, leadsTo }: Asset,
  places: ServerPlaces,
  bytes?: Uint8Array
): Held | undefined => {
  const byPath = leftOutPathOf(path, places, bytes)
  if (byPath !== undefined) return { path, out: byPath }
  const byFile = leftOutPathOf(leadsTo, places, bytes)
  return byFile === undefined ? undefined : { path, out: { kind: byFile.kind, path } }
}

/**
 * The private assets as `project/<path>` entries, read from the project the
 * validation already checked them in (symbolic links followed, inside the
 * project, outside `public/`). Unpacked, they sit beside `project/app.json`,
 * where the asset loader resolves them. An environment file, a file a server
 * keeps or one of a version control folder is refused by name, a link that
 * leads to one included: the app declares it, so leaving it out would make a
 * bundle that does not start.
 */
export const collectAssetEntries = Effect.fn('server.bundle-asset-entries')(function* (
  request: Readonly<AssetsRequest>
) {
  const paths = declaredAssetPaths(request.document)
  // Case-blind: unpacked on a case-insensitive filesystem, `App.json` would
  // land on the config entry just the same.
  const clash = paths.find(
    (path) => `project/${path}`.toLowerCase() === BUNDLE_CONFIG_ENTRY.toLowerCase()
  )
  if (clash !== undefined) {
    return yield* new BundleRefusal({
      reason: `The asset "${clash}" would be written over the config entry ${BUNDLE_CONFIG_ENTRY}`,
      guidance: `Rename the asset file and its path under assets, then run the command again.`,
    })
  }
  if (paths.length === 0) return []
  const workspace = yield* BackupWorkspace
  const projectDir = dirname(request.configPath)
  const assets = yield* locatedAssets(projectDir, paths)
  const places = everythingServersKeep(
    yield* workspace.serverPlacesIn(
      projectDir,
      assets.flatMap(({ path, leadsTo }) => [path, leadsTo]),
      request.serverFiles
    )
  )
  const held = assets.map((asset) => heldAsset(asset, places)).find((out) => out !== undefined)
  if (held !== undefined) return yield* refuseHeld(held)
  return yield* Effect.forEach(assets, (asset) =>
    // The file that was judged, never the link: it could lead elsewhere by now.
    Effect.flatMap(workspace.readFileIfExists(asset.file), (bytes) => {
      // Validation found the file a moment ago; one that vanished since is
      // refused rather than carried as an empty file a host would trust.
      if (bytes === undefined) {
        return Effect.fail(
          new BundleRefusal({
            reason: `The asset "${asset.path}" disappeared from the project directory while the bundle was written`,
            guidance: 'Restore the file, then run the command again.',
          })
        )
      }
      // A repository's HEAD is known by its content alone.
      const head = heldAsset(asset, places, bytes)
      return head === undefined
        ? Effect.succeed({ path: `project/${asset.path}`, bytes })
        : refuseHeld(head)
    })
  )
})
