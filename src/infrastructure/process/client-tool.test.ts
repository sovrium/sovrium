/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { describe, expect, test } from 'bun:test'
import { askClientTool, runClientTool, type ClientToolCall } from './client-tool'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

const never = new AbortController().signal

/** A call of a program of the machine, for a project it is not in. */
const call = (...argv: ClientToolCall['argv']): ClientToolCall => ({ argv, project: '/srv/desk' })

describe('runClientTool', () => {
  test('starts the program in an empty folder of its own, removed once it has ended', async () => {
    const { output } = await runClientTool(call('sh', '-c', 'pwd -P; ls -A'), bytes(''), never)
    const [folder = '', ...held] = output.trim().split('\n')
    expect(folder).not.toBe(await realpath(process.cwd()))
    expect(folder).toContain('sovrium-run-')
    expect(held).toEqual([])
    expect(existsSync(folder)).toBe(false)
  })

  test('refuses on a non-zero exit with what the program reported', async () => {
    const argv = call('sh', '-c', 'echo begun; cat >&2; exit 3')
    expect(await runClientTool(argv, bytes('no\n'), never)).toEqual({
      output: 'begun\n',
      failure: 'sh exited with code 3: no',
    })
  })

  test('says why a program that is not there did not start', async () => {
    const { output, failure } = await runClientTool(
      call('sovrium-no-such-program'),
      bytes(''),
      never
    )
    expect(output).toBe('')
    expect(failure).toContain('sovrium-no-such-program')
  })

  test('hands over a script larger than a pipe holds, whole', async () => {
    const script = bytes('Boulangerie Marceau\n'.repeat(100_000))
    const { output } = await runClientTool(call('sh', '-c', 'wc -c'), script, never)
    expect(Number(output.trim())).toBe(script.length)
  })

  test('hands the script over as a stream, never as a file', async () => {
    const argv = call('sh', '-c', 'if [ -f /dev/stdin ]; then echo file; else echo stream; fi')
    expect((await runClientTool(argv, bytes('SELECT 1;'), never)).output).toBe('stream\n')
  })

  test('waits for nothing a program reads no more of', async () => {
    const script = new Uint8Array(4 * 1024 * 1024)
    expect(await runClientTool(call('sh', '-c', 'exit 4'), script, never)).toEqual({
      output: '',
      failure: 'sh exited with code 4: ',
    })
  })

  test('told to stop, it ends the program and keeps what it had printed', async () => {
    const stopping = new AbortController()
    const argv = call('sh', '-c', 'echo begun; exec sleep 60')
    const startedAt = performance.now()
    const running = runClientTool(argv, bytes(''), stopping.signal)
    setTimeout(() => stopping.abort(), 500)
    const { output, failure } = await running
    expect(output).toBe('begun\n')
    expect(failure).toContain('sh exited with code')
    expect(performance.now() - startedAt).toBeLessThan(20_000)
  })
})

/** A deadline no program below reaches. */
const patient = (): AbortSignal => AbortSignal.timeout(20_000)

describe('askClientTool', () => {
  test('answers what the program prints, started in an empty folder of its own', async () => {
    const folder = (await askClientTool(call('sh', '-c', 'pwd -P'), patient()))?.trim() ?? ''
    expect(folder).toContain('sovrium-run-')
    expect(existsSync(folder)).toBe(false)
  })

  test('has no answer from a program that fails or is not there', async () => {
    expect(await askClientTool(call('sh', '-c', 'echo partial; exit 1'), patient())).toBeUndefined()
    expect(await askClientTool(call('sovrium-no-such-program'), patient())).toBeUndefined()
  })

  test('ends a silent program at the deadline, and waits for nothing it left running', async () => {
    const startedAt = performance.now()
    const silent = call('sh', '-c', 'sleep 20; echo late')
    expect(await askClientTool(silent, AbortSignal.timeout(200))).toBeUndefined()
    expect(await askClientTool(call('sh', '-c', 'sleep 20 & echo now'), patient())).toBe('now\n')
    expect(performance.now() - startedAt).toBeLessThan(15_000)
  })
})
