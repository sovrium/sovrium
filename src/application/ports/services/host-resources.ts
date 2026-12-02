/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type {
  CpuFigures,
  FilesystemCounts,
  MemoryFigures,
} from '@/domain/models/app/automations/actions/instance/host-resources-service'

/**
 * A figure of the machine that could not be read. `kind` is all a caller may
 * repeat: `missing` when the directory does not exist, `unreadable` for any
 * other failure. The cause is kept for a debugger, never for a message — it
 * names a path, and the step's output names none.
 */
export class HostResourceReadError extends Data.TaggedError('HostResourceReadError')<{
  readonly kind: 'missing' | 'unreadable'
  readonly cause?: unknown
}> {}

/**
 * HostResources — how much room the machine running this app has left, read
 * when asked and at no other time: no sampler, no cache. Each read is one
 * `statfs` or a few small file reads, and answers numbers only.
 */
export class HostResources extends Context.Service<
  HostResources,
  {
    /** One `statfs` of the filesystem holding `directory`. */
    readonly filesystem: (
      directory: string
    ) => Effect.Effect<FilesystemCounts, HostResourceReadError>
    /** The memory this instance may use: its cgroup's limit when one applies, else the machine's. */
    readonly memory: Effect.Effect<MemoryFigures, HostResourceReadError>
    /** The CPUs this instance may use: its cgroup's quota when one applies, else the machine's. */
    readonly cpus: Effect.Effect<CpuFigures, HostResourceReadError>
  }
>()('HostResources') {}
