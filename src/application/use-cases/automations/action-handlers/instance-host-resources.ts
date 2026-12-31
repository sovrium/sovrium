/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DateTime, Effect } from 'effect'
import {
  HostResources,
  type HostResourceReadError,
} from '@/application/ports/services/host-resources'
import {
  diskFiguresOf,
  memoryUsageUnread,
} from '@/domain/models/app/automations/actions/instance/host-resources-service'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { resolveEnginesDir, resolveInstancesDir } from '@/domain/models/process-env/host-actions'
import { gatedInstanceStep } from './instance'
import type { ActionHandler } from './shared'
import type {
  HostResourcesReport,
  HostUnmeasuredSchema,
} from '@/domain/models/app/automations/actions/instance/host-resources'
import type { MemoryFigures } from '@/domain/models/app/automations/actions/instance/host-resources-service'

/**
 * `instance/hostResources` — how much room the machine running this app has
 * left: the filesystems holding this app's data directory,
 * `SOVRIUM_INSTANCES_DIR` and `SOVRIUM_ENGINES_DIR` (one `statfs` each), and
 * the memory and CPUs this instance may use. It takes no props, spawns nothing
 * and needs no systemd; it sits behind the family's switch like every
 * `instance/*` step, checked before anything is read.
 *
 * A figure that cannot be read is `null` and listed in `unmeasured` with a
 * reason naming the variable or the platform, never a path; the step still
 * succeeds. Nothing is logged: the figures go where a later step sends them.
 */

type Figure = (typeof HostUnmeasuredSchema.Type)['figure']

interface Unmeasured {
  readonly figure: Figure
  readonly reason: string
}

/** A figure read, or why it was not (or not all of it). */
type Reading<A> =
  | { readonly value: A; readonly unmeasured?: Unmeasured }
  | { readonly value: null; readonly unmeasured: Unmeasured }

/** `read` as a reading: a failure becomes `null` and the reason `reasonOf` gives its kind. */
const readingOf = <A>(
  figure: Figure,
  read: Effect.Effect<A, HostResourceReadError>,
  reasonOf: (kind: HostResourceReadError['kind']) => string
): Effect.Effect<Reading<A>> =>
  read.pipe(
    Effect.map((value): Reading<A> => ({ value })),
    // The figure is reported unmeasured, with its reason, in the step's own output; its
    // cause names a path, which no output or log line may carry, so it is not logged.
    Effect.catchTag('HostResourceReadError', (error) =>
      Effect.succeed<Reading<A>>({
        value: null,
        unmeasured: { figure, reason: reasonOf(error.kind) },
      })
    )
  )

/** The filesystem holding `directory`, named in reasons by `label` alone. */
const diskReading = (
  figure: Figure,
  directory: string | undefined,
  label: string,
  missing: string
) =>
  Effect.gen(function* () {
    const host = yield* HostResources
    if (directory === undefined) {
      return { value: null, unmeasured: { figure, reason: `${label} is not set` } } as const
    }
    return yield* readingOf(
      figure,
      Effect.map(host.filesystem(directory), diskFiguresOf),
      (kind) => (kind === 'missing' ? missing : `the filesystem holding ${label} could not be read`)
    )
  })

const PLATFORM_REASON = (what: string) => `${what} could not be read on this platform`

/**
 * A memory reading whose limit was read but not what this instance uses under
 * it: the measured figures stay, the rest are `null`, and `memory` is listed
 * in `unmeasured` all the same.
 */
const withUnreadUsage = (reading: Reading<MemoryFigures>): Reading<MemoryFigures> =>
  reading.value !== null && memoryUsageUnread(reading.value)
    ? {
        value: reading.value,
        unmeasured: { figure: 'memory', reason: 'the memory this instance uses could not be read' },
      }
    : reading

/** The report, read from the directories `env` names. */
const hostReport = (env: Readonly<Record<string, string | undefined>>) =>
  Effect.gen(function* () {
    const host = yield* HostResources
    const [data, instances, engines, memory, cpus] = yield* Effect.all([
      diskReading(
        'disks.data',
        parseDataDir(env),
        "this app's data directory",
        "this app's data directory has not been created yet"
      ),
      diskReading(
        'disks.instances',
        resolveInstancesDir(env),
        'SOVRIUM_INSTANCES_DIR',
        'SOVRIUM_INSTANCES_DIR names a directory that does not exist'
      ),
      diskReading(
        'disks.engines',
        resolveEnginesDir(env),
        'SOVRIUM_ENGINES_DIR',
        'the engine store (SOVRIUM_ENGINES_DIR) has not been created yet'
      ),
      Effect.map(
        readingOf('memory', host.memory, () => PLATFORM_REASON('the memory figures')),
        withUnreadUsage
      ),
      readingOf('cpus', host.cpus, () => PLATFORM_REASON('the CPU count')),
    ])
    const readings: readonly Reading<unknown>[] = [data, instances, engines, memory, cpus]
    const report: HostResourcesReport = {
      measuredAt: DateTime.formatIso(yield* DateTime.now),
      disks: { data: data.value, instances: instances.value, engines: engines.value },
      memory: memory.value,
      cpus: cpus.value,
      unmeasured: readings.flatMap((reading) =>
        reading.unmeasured === undefined ? [] : [reading.unmeasured]
      ),
    }
    return { ...report }
  })

/** It takes no props: the schema refuses any, and a call from code is read for none. */
export const handleInstanceHostResources: ActionHandler = (action, _app, _automation, runContext) =>
  gatedInstanceStep('hostResources', action, runContext, hostReport)
