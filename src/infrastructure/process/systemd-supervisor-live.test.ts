/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { InstanceSupervisor } from '@/application/ports/services/instance-supervisor'
import { ProcessRunner } from '@/application/ports/services/process-runner'
import {
  SystemdSupervisorLive,
  UNIT_START_TIMEOUT_MS,
  unitCommands,
} from './systemd-supervisor-live'
import type { InstanceLogUnit } from '@/domain/models/app/automations/actions/instance/logs'

describe('unitCommands', () => {
  test('restart stops the socket, the proxy and the app in one call, then starts the socket and the app', () => {
    expect(unitCommands('crm', 'restart').map((command) => command.args)).toEqual([
      ['stop', 'sovrium-app@crm.socket', 'sovrium-proxy@crm.service', 'sovrium-app@crm.service'],
      ['start', 'sovrium-app@crm.socket', 'sovrium-app@crm.service'],
    ])
  })

  test('no request can wake the app while a restart stops it: the socket stops first, in the same call', () => {
    // A listening socket would wake the proxy, whose Requires= queues a start of
    // the app that replaces the pending stop: `Job … canceled.`
    const [stop] = unitCommands('crm', 'restart')
    expect(stop?.args.slice(0, 2)).toEqual(['stop', 'sovrium-app@crm.socket'])
    expect(stop?.args).toContain('sovrium-app@crm.service')
  })

  test('the start of a restart outlasts the unit start limit plus the old process stop', () => {
    expect(UNIT_START_TIMEOUT_MS).toBe(150_000)
    expect(unitCommands('crm', 'restart').at(-1)?.timeoutMs).toBe(UNIT_START_TIMEOUT_MS)
    expect(UNIT_START_TIMEOUT_MS).toBeGreaterThan(60_000 + 60_000)
  })

  test('never asks systemd for a verb the host policy does not grant', () => {
    const verbs = (['start', 'stop', 'restart'] as const).flatMap((verb) =>
      unitCommands('crm', verb).map((command) => command.args[0])
    )
    expect(new Set(verbs)).toEqual(new Set(['start', 'stop']))
  })

  test('a restart whose start fails says the app was stopped first', () => {
    const [stop, start] = unitCommands('crm', 'restart')
    expect(stop?.failureContext).toBeUndefined()
    expect(start?.failureContext).toBe(
      'sovrium-app@crm.service was stopped for the restart, and starting it again failed'
    )
  })
})

/** Read `unit`'s journal through the live supervisor, recording the journalctl arguments. */
const readJournal = (options: {
  readonly lines: number
  readonly since?: string
  readonly unit: InstanceLogUnit
}) => {
  const argvs: (readonly string[])[] = []
  const runner = Layer.succeed(
    ProcessRunner,
    ProcessRunner.of({
      run: (argv) => {
        argvs.push(argv.slice(1))
        return Effect.succeed({ exitCode: 0, stdout: 'one\ntwo\n', stderr: '', truncated: false })
      },
    })
  )
  const program = Effect.gen(function* () {
    const supervisor = yield* InstanceSupervisor
    return yield* supervisor.logs('crm', options)
  })
  return Effect.runPromise(
    Effect.result(program.pipe(Effect.provide(SystemdSupervisorLive.pipe(Layer.provide(runner)))))
  ).then((result) => ({ result, argvs }))
}

describe('logs', () => {
  test.each([
    ['app', 'sovrium-app@crm.service'],
    ['seed', 'sovrium-seed@crm.service'],
    ['backup', 'sovrium-backup@crm.service'],
    ['restore', 'sovrium-restore@crm.service'],
    ['proxy', 'sovrium-proxy@crm.service'],
  ] as const)('unit %s reads %s, bounded and windowed the same', async (unit, name) => {
    const { result, argvs } = await readJournal({ unit, lines: 20, since: '2026-10-10T21:04:00' })
    expect(result).toMatchObject({ _tag: 'Success', success: ['one', 'two'] })
    expect(argvs).toEqual([['-u', name, '--no-pager', '-n', '20', '--since=2026-10-10T21:04:00']])
  })

  test('a unit outside the five words never reaches journalctl, the socket included', async () => {
    // @ts-expect-error -- a caller past the type: the table holds a socket entry no read may name
    const { result, argvs } = await readJournal({ unit: 'socket', lines: 20 })
    expect(result).toMatchObject({ _tag: 'Failure' })
    expect(argvs).toEqual([])
  })
})
