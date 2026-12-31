/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'

/**
 * Instance Host Resources Action (type: instance, operator: hostResources)
 *
 * Answers how much room the machine running this app has left: for each of the
 * three directories the instance family manages (this app's data directory,
 * `SOVRIUM_INSTANCES_DIR` and `SOVRIUM_ENGINES_DIR`), the size, free space and
 * use of the filesystem holding it; and the memory and CPUs this instance may
 * use — the limits of its own cgroup when one applies, else the machine's.
 *
 * It takes no props, so no path ever reaches it from a config. It answers
 * numbers only: no path, mount point, device or host name. Nothing host-wide
 * that describes other processes is read (no load average, no uptime, no
 * process list). One `statfs` per directory and a few small file reads per
 * run; nothing is spawned, sampled in the background or stored.
 */
export const InstanceHostResourcesActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('instance').pipe(
    Schema.annotate({
      description: "Constant value 'instance' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('hostResources').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'instance' action family; it decides which props the step takes",
    })
  ),
  // A record of nothing, not `Schema.Struct({})`: an empty struct accepts any
  // key, and the point of this step is that no path can be named.
  props: Schema.Record(Schema.String, Schema.Never).annotate({
    description:
      'A host resources step takes no props: write `props: {}`. It always measures the same three directories, so no path can be named.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'InstanceHostResourcesAction',
    title: 'Instance Host Resources Action',
    description:
      "Read how full the disks holding this app's data, the supervised apps and the engine store are, and the memory and CPUs this instance may use",
    howTo:
      'Report the machine to a control plane on a schedule: a cron automation whose first step is `operator: hostResources` with `props: {}`, then an `http/post` whose body names `{{steps.<name>.disks.data.usedPercent}}` and the other figures it needs. The figures are numbers, so a whole template sends them as numbers.',
  })
)

/** @public */
export type InstanceHostResourcesAction = Schema.Schema.Type<
  typeof InstanceHostResourcesActionSchema
>

/** @public One filesystem's figures, in bytes, with `usedPercent` as `df` computes it. */
export const HostDiskFiguresSchema = Schema.Struct({
  totalBytes: Schema.Finite,
  freeBytes: Schema.Finite,
  usedBytes: Schema.Finite,
  usedPercent: Schema.Finite,
})

/** @public Whose limit a memory or CPU figure is: this instance's cgroup, or the whole machine. */
export const HostFigureScopeSchema = Schema.Literals(['cgroup', 'machine'])

/** @public A figure that could not be measured, and why: the reason names no path. */
export const HostUnmeasuredSchema = Schema.Struct({
  figure: Schema.Literals(['disks.data', 'disks.instances', 'disks.engines', 'memory', 'cpus']),
  reason: Schema.String,
})

/**
 * @public
 *
 * What `instance/hostResources` answers. A figure that could not be measured is
 * `null`, never `0`, and is listed in `unmeasured`; the step still succeeds.
 */
export const HostResourcesReportSchema = Schema.Struct({
  measuredAt: Schema.String,
  disks: Schema.Struct({
    data: Schema.NullOr(HostDiskFiguresSchema),
    instances: Schema.NullOr(HostDiskFiguresSchema),
    engines: Schema.NullOr(HostDiskFiguresSchema),
  }),
  memory: Schema.NullOr(
    Schema.Struct({
      scope: HostFigureScopeSchema,
      totalBytes: Schema.Finite,
      // `null` when a limit applies but what this instance uses under it could not be read.
      availableBytes: Schema.NullOr(Schema.Finite),
      usedBytes: Schema.NullOr(Schema.Finite),
      usedPercent: Schema.NullOr(Schema.Finite),
    })
  ),
  cpus: Schema.NullOr(
    Schema.Struct({
      scope: HostFigureScopeSchema,
      count: Schema.Finite,
    })
  ),
  unmeasured: Schema.Array(HostUnmeasuredSchema),
})

/** @public */
export type HostResourcesReport = Schema.Schema.Type<typeof HostResourcesReportSchema>
