/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { networkInterfaces } from 'node:os'
import { Effect } from 'effect'
import { ComputerFailure } from '@/application/ports/services/computer-host'
import { computerFailureMessage } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import type { ComputerOsAdapter } from './computer-host-adapter'
import type { ComputerFailureCode } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import type { NetworkInterfaceInfo } from 'node:os'

/**
 * The macOS adapter ([internal ref] D3): one `caffeinate` per hold (measured M1),
 * the system print queue through `lp`, and the power state through `pmset`.
 * Every utility is started by its absolute path, never through a shell, with
 * every argument built here: no run data reaches a command line.
 *
 * Keeping awake: one `caffeinate` per hold.
 *
 * `caffeinate -i -t <seconds> -w <engine pid>` keeps the machine from idle
 * sleep, on behalf of the engine, until the first of three ends: the hold is
 * released (the child is killed by its PID), the time given passes (the
 * hold's share of the operator's cap), or the engine exits (`-w`), however it
 * exits — so a crash can never leave a Mac awake. It does not keep the screen
 * on, and the person can still put the machine to sleep.
 *
 * The utility is started by its absolute path, never through a shell, with
 * every argument built here from numbers: no run data reaches its command line.
 */

/** Where macOS keeps `caffeinate`. */
export const CAFFEINATE_PATH = '/usr/bin/caffeinate'

/** The command line of one hold: idle sleep prevented, bounded by `capMs`, tied to `enginePid`. */
export const caffeinateArgv = (capMs: number, enginePid: number): readonly string[] => [
  CAFFEINATE_PATH,
  '-i',
  '-t',
  String(Math.max(1, Math.ceil(capMs / 1000))),
  '-w',
  String(enginePid),
]

/** Where macOS keeps the print queue's `lp`. */
export const LP_PATH = '/usr/bin/lp'

/**
 * The command line of one print: the default printer's queue, `copies` copies
 * in one job. The document is written on the utility's standard input, never
 * named on its command line, so nothing of it can be read as an option.
 */
export const lpArgv = (copies: number): readonly string[] => [
  LP_PATH,
  '-n',
  String(Math.max(1, Math.trunc(copies))),
]

/** Where macOS keeps `pmset`, which reports the power source and the battery level. */
export const PMSET_PATH = '/usr/bin/pmset'

/** The command line that reads the power state. */
export const PMSET_ARGV: readonly string[] = [PMSET_PATH, '-g', 'batt']

/** The longest a print or a status read may take before its utility is stopped. */
const UTILITY_TIMEOUT_MS = 30_000

/**
 * The power state `pmset -g batt` reports: its source (`AC Power` is mains,
 * `Battery Power` the battery, anything else unknown) and the battery level
 * when a battery line gives one. A Mac with no battery gives no level.
 */
export const parsePmsetBattery = (
  text: string
): { readonly source?: 'mains' | 'battery'; readonly batteryPercent?: number } => {
  const from = /drawing from '([^']+)'/.exec(text)?.[1]
  const source = from === 'AC Power' ? 'mains' : from === 'Battery Power' ? 'battery' : undefined
  const level = /InternalBattery[^\n]*?\s(\d{1,3})%/.exec(text)?.[1]
  return {
    ...(source === undefined ? {} : { source }),
    ...(level === undefined ? {} : { batteryPercent: Number(level) }),
  }
}

/** Whether an address is one a network gave (not loopback, not self-assigned link-local). */
const isNetworkAddress = (address: NetworkInterfaceInfo): boolean =>
  !address.internal &&
  !(address.family === 'IPv4' && address.address.startsWith('169.254.')) &&
  !(address.family === 'IPv6' && address.address.toLowerCase().startsWith('fe80'))

/** Whether the machine is connected to a network: some interface holds an address a network gave. */
export const isOnline = (
  interfaces: Readonly<Record<string, readonly NetworkInterfaceInfo[] | undefined>>
): boolean => Object.values(interfaces).some((list) => (list ?? []).some(isNetworkAddress))

const failure = (code: ComputerFailureCode, detail: string): ComputerFailure =>
  new ComputerFailure({ code, message: computerFailureMessage(code, detail) })

/** What a print the queue did not take is: no default printer, or the queue refusing it. */
export const lpFailure = (stderr: string, exitCode: number): ComputerFailure =>
  /no default destination/i.test(stderr)
    ? failure(
        'computer_unsupported',
        'this computer has no default printer; choose one in the system settings, under Printers & Scanners.'
      )
    : failure(
        'computer_unavailable',
        `the print queue did not take the document (lp exited with ${String(exitCode)}).`
      )

/** Run `argv`, `stdin` on its input; answers its exit code, its output and its error text. */
const runUtility = (argv: readonly string[], stdin: Uint8Array | undefined, name: string) =>
  Effect.tryPromise({
    try: async () => {
      const child = Bun.spawn([...argv], {
        stdin: stdin ?? 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: UTILITY_TIMEOUT_MS,
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      return { stdout, stderr, exitCode }
    },
    catch: () => failure('computer_unavailable', `the macOS utility ${name} could not be started.`),
  })

/** The adapter, holding the machine on behalf of `enginePid`. */
export const macosAdapter = (enginePid: number): ComputerOsAdapter => ({
  keepAwakeTake: ({ capMs }) =>
    Effect.try({
      try: () =>
        Bun.spawn([...caffeinateArgv(capMs, enginePid)], {
          stdin: 'ignore',
          stdout: 'ignore',
          stderr: 'ignore',
        }),
      catch: () =>
        new ComputerFailure({
          code: 'computer_unavailable',
          message: computerFailureMessage(
            'computer_unavailable',
            'the macOS keep-awake utility (caffeinate) could not be started.'
          ),
        }),
    }).pipe(
      Effect.map((child) => ({
        release: () =>
          Effect.sync(() => {
            if (child.exitCode === null && child.signalCode === null) child.kill()
          }),
      }))
    ),
  // A print is a write: once the queue has it, it is never cancelled.
  print: ({ bytes, copies }) =>
    runUtility(lpArgv(copies), bytes, 'lp').pipe(
      Effect.flatMap(({ stderr, exitCode }) =>
        exitCode === 0 ? Effect.void : Effect.fail(lpFailure(stderr, exitCode))
      )
    ),
  // A source pmset did not report stays unknown; the network is read from the interfaces.
  status: () =>
    runUtility(PMSET_ARGV, undefined, 'pmset').pipe(
      Effect.map(({ stdout, exitCode }) => (exitCode === 0 ? parsePmsetBattery(stdout) : {})),
      Effect.tapCause((cause) =>
        Effect.logWarning('pmset could not be read; the power source answers unknown', cause)
      ),
      Effect.orElseSucceed(() => ({})),
      Effect.map((power) => ({ power, network: { online: isOnline(networkInterfaces()) } }))
    ),
})
