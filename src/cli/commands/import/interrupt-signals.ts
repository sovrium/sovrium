/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The command's interrupts, routed to one piece of work: while `run` is in
 * flight, a `SIGINT` (Ctrl+C) or a `SIGTERM` aborts the signal it was handed
 * instead of ending the process, so the work can stop its converter and remove
 * its temporary files before the command stops with the signal's exit code.
 */

/** An interrupt the command was sent. */
export type InterruptSignal = 'SIGINT' | 'SIGTERM'

/** The exit code of a command a signal stopped: 128 plus the signal's number. */
export const SIGNAL_EXIT: Readonly<Record<InterruptSignal, number>> = {
  SIGINT: 130,
  SIGTERM: 143,
}

/**
 * Run `run` with the command's interrupts routed to its abort signal, and
 * answer what it settled with and the interrupt received, if any. The
 * handlers are removed once it settles, whatever the outcome.
 */
export const withInterruptSignals = async <T>(
  run: (signal: AbortSignal) => Promise<T>
): Promise<{ readonly value: T; readonly received: InterruptSignal | undefined }> => {
  const controller = new AbortController()
  const received = { signal: undefined as InterruptSignal | undefined }
  const onSigint = (): void => {
    received.signal = 'SIGINT'
    controller.abort()
  }
  const onSigterm = (): void => {
    received.signal = 'SIGTERM'
    controller.abort()
  }
  process.once('SIGINT', onSigint)
  process.once('SIGTERM', onSigterm)
  try {
    const value = await run(controller.signal)
    return { value, received: received.signal }
  } finally {
    process.off('SIGINT', onSigint)
    process.off('SIGTERM', onSigterm)
  }
}
