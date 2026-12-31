/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * At most {@link LANE_GATE_SLOTS} `bun run gates:lane` passes at once, machine-wide.
 *
 * WHY. A lane pass runs the whole typecheck, the whole `check-drift.ts`, Knip and the whole unit
 * suite. The four-lane cap is per session, so several sessions could run many passes at once: a
 * load of several times the cores, unit files timing out and drift checks cut off (UNKNOWN), each
 * of which asks for another run.
 *
 * WHAT. N lock directories, `sovrium-gates-lane.slot-<n>.lock`, beside the heavy lock in the git
 * common directory (so every worktree shares them), and one ticket queue,
 * `sovrium-gates-lane.queue`. Both are the heavy lock's own primitives (`quality-lock.ts`): atomic
 * `mkdir`, a holder file, a dead holder broken under the break mutex, tickets served oldest first,
 * a dead or unrefreshed ticket pruned. Nothing here re-implements them.
 *
 * - **It always queues, never refuses.** A refused lane re-runs by hand, which is the load this
 *   removes. The waiter prints the holders and its place, then starts by itself.
 * - **A live heavy gate takes one of the slots** (a quality run, a sweep, a merge): it is a load of
 *   its own, and its deadlines are the ones a red costs most. It never takes the last one, so lanes
 *   keep moving however long the heavy queue is.
 * - **No deadlock is possible.** A lane only READS the heavy lock and never takes or awaits it;
 *   no heavy gate reads the slots; and a lane holding a slot waits for nothing.
 * - The limit is read when a pass starts. A heavy gate that starts later stops no running pass.
 *
 * There is no override on purpose: a variable that raises the limit is the way around it. Change
 * the constant, with a measurement.
 */

import { dirname, join } from 'node:path'
import { printJournal, printJournalWarning } from '@/infrastructure/logging/cli-output'
import {
  acquireInQueue,
  describeQualityLockHolder,
  liveQualityLockDeps,
  readGitCommonDir,
  readHolder,
  releaseOnExit,
  releaseQualityLock,
  resolveQualityLockDir,
  staleReason,
  tryAcquireQualityLock,
} from './quality-lock'
import type { QualityLockDeps, QualityLockWaitOptions } from './quality-lock'

/** How many lane passes may run at once on one machine (chosen for 14 cores). */
export const LANE_GATE_SLOTS = 2

/** The directories one machine's lanes contend for, all in the git common directory. */
export interface LaneSlots {
  readonly slots: readonly string[]
  readonly queue: string
  /** The heavy-gate lock: read, never taken. */
  readonly heavy: string
}

/** The slot, queue and heavy-lock paths that go with a heavy lock directory. */
export const laneSlotsFor = (heavyLockDir: string, count = LANE_GATE_SLOTS): LaneSlots => {
  const commonDir = dirname(heavyLockDir)
  return {
    slots: Array.from({ length: count }, (_, i) =>
      join(commonDir, `sovrium-gates-lane.slot-${i + 1}.lock`)
    ),
    queue: join(commonDir, 'sovrium-gates-lane.queue'),
    heavy: heavyLockDir,
  }
}

const isLive = (lockDir: string, deps: QualityLockDeps): boolean =>
  deps.ageMs(lockDir) !== undefined && staleReason(lockDir, deps) === undefined

/** Who runs now, and how many lane passes may: one fewer beside a heavy gate, never fewer than one. */
export const readLaneLoad = (lanes: LaneSlots, deps: QualityLockDeps) => {
  const heavy = isLive(lanes.heavy, deps)
  const held = lanes.slots.filter((slot) => isLive(slot, deps))
  return {
    limit: heavy ? Math.max(1, lanes.slots.length - 1) : lanes.slots.length,
    running: held.length,
    holders: [...held, ...(heavy ? [lanes.heavy] : [])].map((dir) =>
      describeQualityLockHolder(readHolder(dir, deps))
    ),
  }
}

/** One attempt: the slot directory taken, or `undefined` when the limit is reached. Never waits. */
export const tryTakeLaneSlot = (lanes: LaneSlots, deps: QualityLockDeps): string | undefined => {
  const { limit, running } = readLaneLoad(lanes, deps)
  if (running >= limit) return undefined
  return lanes.slots.find((slot) => tryAcquireQualityLock(slot, deps).kind === 'acquired')
}

/** The line a waiting pass prints: its place, the limit in force, who runs. Pure. */
export const laneSlotWaiting = (
  ahead: number,
  load: { readonly limit: number; readonly holders: readonly string[] }
): string =>
  `Waiting for a lane-gate slot (${load.limit} at once right now), ` +
  (ahead === 0 ? 'next in line' : `${ahead} pass${ahead === 1 ? '' : 'es'} ahead`) +
  '. It starts by itself: do not start another. ' +
  (load.holders.length === 0 ? 'Nothing runs yet.' : `Running: ${load.holders.join('; ')}.`)

/** Queue for a slot. `print` hears the waiting line when it changes, not once per poll. */
export const takeLaneSlot = async (
  lanes: LaneSlots,
  deps: QualityLockDeps,
  options: Pick<QualityLockWaitOptions, 'sleep' | 'onTicket' | 'pollMs' | 'headPollMs'> & {
    readonly print: (line: string) => void
  }
): Promise<() => void> => {
  const { print, ...waiting } = options
  const printed = { line: '' }
  const slot = await acquireInQueue(lanes.queue, deps, {
    ...waiting,
    attempt: () => tryTakeLaneSlot(lanes, deps),
    onWaiting: (ahead) => {
      const line = laneSlotWaiting(ahead, readLaneLoad(lanes, deps))
      if (line !== printed.line) print(line)
      printed.line = line
    },
  })
  return () => void releaseQualityLock(slot, deps)
}

/**
 * Take a slot for this process, however long that takes, and give it back on every exit, a signal
 * included. Fails OPEN with a warning when git cannot name the common directory, like the heavy lock.
 */
export const holdLaneSlot = async (cwd: string, tag: string): Promise<void> => {
  const heavyLockDir = resolveQualityLockDir(readGitCommonDir(cwd), cwd)
  if (heavyLockDir === undefined) {
    printJournalWarning(tag, 'git could not name the common directory: this pass takes no slot.')
    return
  }
  const release = await takeLaneSlot(
    laneSlotsFor(heavyLockDir),
    liveQualityLockDeps(cwd, 'bun run gates:lane'),
    {
      sleep: (ms) => Bun.sleep(ms),
      onTicket: (removeTicket) => void process.on('exit', removeTicket),
      print: (line) => printJournal(tag, line),
    }
  )
  releaseOnExit(release)
}
