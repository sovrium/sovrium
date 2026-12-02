/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who may start a `code` read-model run now, who waits, and who is refused:
 * the rule of the engine's ceiling on code runs at once, as pure transitions
 * over the state of one instance.
 *
 * - At most `slots` runs at once. A run that finds every slot taken waits,
 *   oldest first, in a queue of at most 4 × `slots`; one arriving at a full
 *   queue is refused as a busy server.
 * - One caller holds at most 4 runs, a visitor's address 2, running and
 *   waiting together; one past her share is refused at once, as her own load.
 * - Visitors together hold at most half the slots, rounded up, and at most
 *   half the queue: a signed-in reader may take any free slot, so she never
 *   waits behind visitors who cannot start.
 *
 * The waiting time and the clock are the caller's; these transitions only say
 * who runs.
 */

/** Whose run it is: the read budget's caller (an API key, else an account, else an address). */
export interface CodeRunCaller {
  readonly key: string
  readonly visitor: boolean
}

/** One run, running or waiting. */
export interface CodeRunHolder {
  readonly id: string
  readonly caller: CodeRunCaller
}

/** What one instance holds: the runs running, and those waiting, oldest first. */
export interface CodeRunAdmissionState {
  readonly running: readonly CodeRunHolder[]
  readonly waiting: readonly CodeRunHolder[]
}

/** How an arriving run is answered. */
export type CodeRunArrival = 'run' | 'wait' | 'busy' | 'share'

/** The runs one signed-in caller (or API key) holds at most. */
export const CALLER_SHARE = 4
/** The runs one visitor's address holds at most. */
export const VISITOR_SHARE = 2
/** The waiting runs per slot. */
export const QUEUE_PER_SLOT = 4

export const EMPTY_ADMISSION: CodeRunAdmissionState = { running: [], waiting: [] }

/** Half, rounded up: what visitors together may hold. */
const visitorPart = (total: number): number => Math.ceil(total / 2)

const visitorsIn = (holders: readonly CodeRunHolder[]): number =>
  holders.filter((holder) => holder.caller.visitor).length

/** Whether `caller` may take a slot among `running`. */
const mayStart = (running: readonly CodeRunHolder[], caller: CodeRunCaller, slots: number) =>
  running.length < slots && (!caller.visitor || visitorsIn(running) < visitorPart(slots))

/** Whether `caller` may join the queue `waiting`. */
const mayWait = (waiting: readonly CodeRunHolder[], caller: CodeRunCaller, slots: number) => {
  const queue = QUEUE_PER_SLOT * slots
  return waiting.length < queue && (!caller.visitor || visitorsIn(waiting) < visitorPart(queue))
}

/** The runs `caller` holds, running and waiting. */
const heldBy = (state: CodeRunAdmissionState, caller: CodeRunCaller): number =>
  [...state.running, ...state.waiting].filter((holder) => holder.caller.key === caller.key).length

/** A run arrives: it runs, waits, or is refused, and the state that follows. */
export const arriveCodeRun = (
  state: CodeRunAdmissionState,
  holder: CodeRunHolder,
  slots: number
): { readonly outcome: CodeRunArrival; readonly state: CodeRunAdmissionState } => {
  const share = holder.caller.visitor ? VISITOR_SHARE : CALLER_SHARE
  if (heldBy(state, holder.caller) >= share) return { outcome: 'share', state }
  if (mayStart(state.running, holder.caller, slots)) {
    return { outcome: 'run', state: { ...state, running: [...state.running, holder] } }
  }
  if (!mayWait(state.waiting, holder.caller, slots)) return { outcome: 'busy', state }
  return { outcome: 'wait', state: { ...state, waiting: [...state.waiting, holder] } }
}

/** Start every waiting run that may start, oldest first. */
const promote = (
  state: CodeRunAdmissionState,
  slots: number
): { readonly state: CodeRunAdmissionState; readonly started: readonly string[] } =>
  state.waiting.reduce<{ state: CodeRunAdmissionState; started: readonly string[] }>(
    (acc, holder) =>
      mayStart(acc.state.running, holder.caller, slots)
        ? {
            state: {
              running: [...acc.state.running, holder],
              waiting: acc.state.waiting.filter((waiting) => waiting.id !== holder.id),
            },
            started: [...acc.started, holder.id],
          }
        : acc,
    { state, started: [] }
  )

/** A run ends, whichever way: its slot frees, and the waiting runs that may start now start. */
export const releaseCodeRun = (
  state: CodeRunAdmissionState,
  id: string,
  slots: number
): { readonly state: CodeRunAdmissionState; readonly started: readonly string[] } =>
  promote(
    {
      running: state.running.filter((holder) => holder.id !== id),
      waiting: state.waiting.filter((holder) => holder.id !== id),
    },
    slots
  )

/**
 * A waiting run gives up (its wait ran out): it leaves the queue, unless it
 * was started meanwhile, which `started` answers so the run goes ahead.
 */
export const abandonCodeRun = (
  state: CodeRunAdmissionState,
  id: string
): { readonly state: CodeRunAdmissionState; readonly started: boolean } =>
  state.running.some((holder) => holder.id === id)
    ? { state, started: true }
    : {
        state: { ...state, waiting: state.waiting.filter((holder) => holder.id !== id) },
        started: false,
      }
