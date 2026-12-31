/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, statfs } from 'node:fs/promises'
import { availableParallelism, freemem, platform, totalmem } from 'node:os'
import { Effect, Layer } from 'effect'
import { HostResourceReadError, HostResources } from '@/application/ports/services/host-resources'
import {
  cgroupDirsOf,
  cgroupPathOf,
  cpuFiguresOf,
  memInfoBytesOf,
  memoryFiguresOf,
  type CgroupLimitFiles,
} from '@/domain/models/app/automations/actions/instance/host-resources-service'

/**
 * The `HostResources` port, read from the operating system when a step asks:
 * `statfs` for a filesystem, and on Linux `/proc/meminfo` and the cgroup v2
 * files on the process's own path. Nothing here logs, samples or caches, and
 * no path it reads leaves this file: a failure carries only its kind.
 */

const CGROUP_ROOT = '/sys/fs/cgroup'

const isMissing = (cause: unknown): boolean =>
  typeof cause === 'object' && cause !== null && (cause as { code?: unknown }).code === 'ENOENT'

const readError = (cause: unknown) =>
  new HostResourceReadError({ kind: isMissing(cause) ? 'missing' : 'unreadable', cause })

/**
 * A file's text, or `undefined` when it cannot be read. A cgroup directory
 * without a limit file is the common case, not a failure: it means "no limit
 * here", and the machine's figure stands. Nothing is logged, as the only thing
 * to say would be the path.
 */
const optionalText = (path: string): Effect.Effect<string | undefined> =>
  // effect-promise: total -- the rejection is answered by the second callback, so the promise always resolves
  Effect.promise(() =>
    readFile(path, 'utf8').then(
      (text) => text,
      () => undefined
    )
  )

const requiredText = (path: string): Effect.Effect<string, HostResourceReadError> =>
  Effect.tryPromise({ try: () => readFile(path, 'utf8'), catch: readError })

/** The cgroup v2 directories of this process, leaf first; empty off Linux or on cgroup v1. */
const cgroupDirs: Effect.Effect<readonly string[]> = Effect.gen(function* () {
  if (platform() !== 'linux') return []
  const own = cgroupPathOf((yield* optionalText('/proc/self/cgroup')) ?? '')
  return own === undefined ? [] : cgroupDirsOf(own, CGROUP_ROOT)
})

/** The limit files of each directory, read in order. */
const limitFilesOf = (
  dirs: readonly string[],
  file: 'memory.max' | 'cpu.max'
): Effect.Effect<readonly CgroupLimitFiles[]> =>
  Effect.forEach(dirs, (dir) =>
    optionalText(`${dir}/${file}`).pipe(
      Effect.map((text): CgroupLimitFiles =>
        file === 'memory.max' ? { memoryMax: text } : { cpuMax: text }
      )
    )
  )

/** The machine's total and available memory: `/proc/meminfo` on Linux, the OS's figures elsewhere. */
const machineMemory: Effect.Effect<
  { readonly total: number; readonly available: number },
  HostResourceReadError
> = Effect.gen(function* () {
  if (platform() !== 'linux') return { total: totalmem(), available: freemem() }
  const memInfo = yield* requiredText('/proc/meminfo')
  const total = memInfoBytesOf(memInfo, 'MemTotal')
  const available = memInfoBytesOf(memInfo, 'MemAvailable')
  return total === undefined || available === undefined
    ? yield* new HostResourceReadError({ kind: 'unreadable' })
    : { total, available }
})

export const HostResourcesLive = Layer.succeed(
  HostResources,
  HostResources.of({
    filesystem: (directory) =>
      Effect.tryPromise({ try: () => statfs(directory), catch: readError }).pipe(
        Effect.map(({ blocks, bsize, bfree, bavail }) => ({
          blocks: Number(blocks),
          bsize: Number(bsize),
          bfree: Number(bfree),
          bavail: Number(bavail),
        }))
      ),
    memory: Effect.gen(function* () {
      const machine = yield* machineMemory
      const dirs = yield* cgroupDirs
      const cgroup = yield* limitFilesOf(dirs, 'memory.max')
      const leafMemoryCurrent =
        dirs[0] === undefined ? undefined : yield* optionalText(`${dirs[0]}/memory.current`)
      return memoryFiguresOf({
        machineTotal: machine.total,
        machineAvailable: machine.available,
        cgroup,
        leafMemoryCurrent,
      })
    }),
    cpus: Effect.gen(function* () {
      const dirs = yield* cgroupDirs
      const cgroup = yield* limitFilesOf(dirs, 'cpu.max')
      return cpuFiguresOf({ machineCount: availableParallelism(), cgroup })
    }),
  })
)
