/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server's own health, as metric instruments beside the ones `metrics.ts`
 * declares, in the same process-wide registry:
 *
 * | Instrument | Kind | Unit | Source |
 * | --- | --- | --- | --- |
 * | `process.memory.rss` | gauge | bytes | `process.memoryUsage().rss` |
 * | `runtime.heap.size` | gauge | bytes | the heap kept after the last collection |
 * | `runtime.heap.capacity` | gauge | bytes | the heap the runtime has reserved |
 * | `process.cpu.time{state}` | counter | seconds | `process.cpuUsage()`, `user` and `system` |
 * | `runtime.gc.cpu_time` | counter | seconds | Linux only: the collector threads in `/proc/self/task` |
 * | `runtime.eventloop.delay{quantile}` | gauge | seconds | the event-loop delay sampler |
 *
 * Nothing here samples on its own: {@link recordRuntimeFigures} is run by the
 * exposition before each scrape and by the sampler for the OTLP push
 * (`metrics-exposition-live.ts`). The readings are cheap on purpose: one
 * `process.memoryUsage()` (never `heapStats()`, which walks the whole heap),
 * one `process.cpuUsage()`, and on Linux a few `stat` files.
 *
 * The CPU counters hold the process's cumulative seconds: each recording adds
 * what the process spent since the counter's last value, so they only grow.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { platform } from 'node:os'
import { Effect, Metric } from 'effect'

/** The event-loop delay quantiles, `1` the longest delay of the window. */
export const DELAY_QUANTILES = ['0.5', '0.9', '0.99', '1'] as const

/** One reading of the event-loop delay: seconds per quantile. */
export type DelayQuantiles = Readonly<Record<(typeof DELAY_QUANTILES)[number], number>>

const processMemoryRss = Metric.gauge('process.memory.rss', {
  description: 'Resident memory of the server process, in bytes: what a memory limit counts.',
}).pipe(Metric.withAttributes({ unit: 'By' }))

const runtimeHeapSize = Metric.gauge('runtime.heap.size', {
  description: 'JavaScript heap kept after the last garbage collection, in bytes.',
}).pipe(Metric.withAttributes({ unit: 'By' }))

const runtimeHeapCapacity = Metric.gauge('runtime.heap.capacity', {
  description: 'JavaScript heap the runtime has reserved, in bytes.',
}).pipe(Metric.withAttributes({ unit: 'By' }))

const processCpuTime = Metric.counter('process.cpu.time', {
  description: 'CPU time the server process has used, in seconds, by state (user, system).',
}).pipe(Metric.withAttributes({ unit: 's' }))

const runtimeGcCpuTime = Metric.counter('runtime.gc.cpu_time', {
  description: 'CPU time the garbage collector threads have used, in seconds (Linux only).',
}).pipe(Metric.withAttributes({ unit: 's' }))

const runtimeEventLoopDelay = Metric.gauge('runtime.eventloop.delay', {
  description:
    'How late the server got back to waiting work over the last minute, in seconds, by quantile; quantile 1 is the longest delay.',
}).pipe(Metric.withAttributes({ unit: 's' }))

/** Clock ticks per second of `/proc/<pid>/task/<tid>/stat` (`USER_HZ`, 100 on every Linux build). */
const LINUX_CLOCK_TICKS_PER_SECOND = 100

/** The user and system ticks (fields 14 and 15) of one `stat` line, after the `(comm)` field. */
const ticksOfStat = (stat: string): number => {
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  return Number(fields[11] ?? 0) + Number(fields[12] ?? 0)
}

/** Whether a thread name is one of the runtime's garbage-collector threads (`Heap Helper Thread`, `JSC Heap Collector`). */
const isCollectorThread = (comm: string): boolean => /heap/i.test(comm)

/**
 * The CPU seconds the garbage collector threads used, read from
 * `/proc/self/task`; `undefined` off Linux or when the directory cannot be
 * read, so the series is left out rather than reported as zero.
 */
const gcCpuSeconds = (): number | undefined => {
  if (platform() !== 'linux') return undefined
  try {
    const ticks = readdirSync('/proc/self/task')
      .map((tid) => {
        try {
          const comm = readFileSync(`/proc/self/task/${tid}/comm`, 'utf8').trim()
          return isCollectorThread(comm)
            ? ticksOfStat(readFileSync(`/proc/self/task/${tid}/stat`, 'utf8'))
            : 0
        } catch {
          // A thread that ended between the listing and the read used nothing we can still count.
          return 0
        }
      })
      .reduce((sum, value) => sum + value, 0)
    return ticks / LINUX_CLOCK_TICKS_PER_SECOND
  } catch {
    return undefined
  }
}

/** Add to a cumulative counter what `total` holds beyond its current value. */
const advanceTo = (counter: Metric.Counter<number>, total: number): Effect.Effect<void> =>
  Effect.flatMap(Metric.value(counter), (state) =>
    total > state.count ? Metric.update(counter, total - state.count) : Effect.void
  )

/**
 * Record the server's memory, heap, CPU and garbage-collector figures, and the
 * event-loop delay the sampler holds. Writes the process-wide registry
 * synchronously; the collector's time is read before the process's, so it
 * never reads above it.
 */
export const recordRuntimeFigures = (delay: DelayQuantiles): Effect.Effect<void> =>
  Effect.suspend(() => {
    const gc = gcCpuSeconds()
    const cpu = process.cpuUsage()
    const memory = process.memoryUsage()
    const user = processCpuTime.pipe(Metric.withAttributes({ state: 'user' }))
    const system = processCpuTime.pipe(Metric.withAttributes({ state: 'system' }))
    return Effect.all(
      [
        Metric.update(processMemoryRss, memory.rss),
        Metric.update(runtimeHeapSize, memory.heapUsed),
        Metric.update(runtimeHeapCapacity, Math.max(memory.heapTotal, memory.heapUsed)),
        advanceTo(user, cpu.user / 1_000_000),
        advanceTo(system, cpu.system / 1_000_000),
        gc === undefined ? Effect.void : advanceTo(runtimeGcCpuTime, gc),
        ...DELAY_QUANTILES.map((quantile) =>
          Metric.update(
            runtimeEventLoopDelay.pipe(Metric.withAttributes({ quantile })),
            delay[quantile]
          )
        ),
      ],
      { discard: true }
    )
  })
