/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  dockerSocketCandidates,
  isTransientConnectionError,
  postgresContainerGate,
  resolveDockerHost,
  retryOnTransientConnectionError,
  type DockerProbe,
} from './postgres-test-container'

/** The shape Node's http client throws on a reused, closed socket. */
const socketHangUp = (): Error => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })

const realFailure = (): Error => new Error('Container startup failed: wait strategy timed out')

/** A starter that fails with the given errors in order, then resolves `value`. */
const scripted = <A>(errors: readonly Error[], value: A) => {
  const calls = { count: 0 }
  const start = async (): Promise<A> => {
    const error = errors[calls.count]
    calls.count += 1
    if (error !== undefined) throw error
    return value
  }
  return { start, calls }
}

const recordingSleep = () => {
  const delays: number[] = []
  return { delays, sleep: async (ms: number) => void delays.push(ms) }
}

const silent = () => undefined

describe('isTransientConnectionError', () => {
  test('recognises ECONNRESET, EPIPE and a bare socket hang up', () => {
    expect(isTransientConnectionError(socketHangUp())).toBe(true)
    expect(isTransientConnectionError(Object.assign(new Error('write'), { code: 'EPIPE' }))).toBe(
      true
    )
    expect(isTransientConnectionError(new Error('Socket hang up'))).toBe(true)
  })

  test('follows the cause chain', () => {
    expect(isTransientConnectionError(new Error('wrapped', { cause: socketHangUp() }))).toBe(true)
  })

  test('rejects real failures, a refused connection, and non-errors', () => {
    expect(isTransientConnectionError(realFailure())).toBe(false)
    expect(
      isTransientConnectionError(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }))
    ).toBe(false)
    expect(isTransientConnectionError(undefined)).toBe(false)
    expect(isTransientConnectionError('ECONNRESET')).toBe(false)
  })

  test('terminates on a cyclic cause', () => {
    const a = new Error('a') as Error & { cause?: unknown }
    const b = new Error('b', { cause: a })
    a.cause = b
    expect(isTransientConnectionError(a)).toBe(false)
  })
})

describe('retryOnTransientConnectionError', () => {
  test('returns the first success without sleeping', async () => {
    const { start, calls } = scripted([], 'started')
    const { delays, sleep } = recordingSleep()
    expect(await retryOnTransientConnectionError(start, { sleep, onRetry: silent })).toBe('started')
    expect(calls.count).toBe(1)
    expect(delays).toEqual([])
  })

  test('recovers from a transient reset on a later attempt, with doubling backoff', async () => {
    const { start, calls } = scripted([socketHangUp(), socketHangUp()], 'started')
    const { delays, sleep } = recordingSleep()
    const retried: number[] = []
    const result = await retryOnTransientConnectionError(start, {
      sleep,
      backoffMs: 100,
      onRetry: (_error, attempt) => void retried.push(attempt),
    })
    expect(result).toBe('started')
    expect(calls.count).toBe(3)
    expect(delays).toEqual([100, 200])
    expect(retried).toEqual([1, 2])
  })

  test('rethrows the ORIGINAL transient error once the attempts run out', async () => {
    const last = socketHangUp()
    const { start, calls } = scripted([socketHangUp(), socketHangUp(), last], 'never')
    const { sleep } = recordingSleep()
    await expect(retryOnTransientConnectionError(start, { sleep, onRetry: silent })).rejects.toBe(
      last
    )
    expect(calls.count).toBe(3)
  })

  test('never retries a real failure', async () => {
    const failure = realFailure()
    const { start, calls } = scripted([failure], 'never')
    const { delays, sleep } = recordingSleep()
    await expect(retryOnTransientConnectionError(start, { sleep, onRetry: silent })).rejects.toBe(
      failure
    )
    expect(calls.count).toBe(1)
    expect(delays).toEqual([])
  })

  test('a real failure after a transient one stops the retries and is the error thrown', async () => {
    const failure = realFailure()
    const { start, calls } = scripted([socketHangUp(), failure], 'never')
    const { sleep } = recordingSleep()
    await expect(retryOnTransientConnectionError(start, { sleep, onRetry: silent })).rejects.toBe(
      failure
    )
    expect(calls.count).toBe(2)
  })

  test('attempts: 1 means no retry at all', async () => {
    const { start, calls } = scripted([socketHangUp()], 'never')
    const { sleep } = recordingSleep()
    await expect(
      retryOnTransientConnectionError(start, { attempts: 1, sleep, onRetry: silent })
    ).rejects.toThrow('socket hang up')
    expect(calls.count).toBe(1)
  })
})

/** A probe over an in-memory set of sockets and directory listings. */
const fakeProbe = (
  sockets: readonly string[],
  options: {
    readonly env?: Record<string, string | undefined>
    readonly dirs?: Record<string, readonly string[]>
  } = {}
): DockerProbe => ({
  env: options.env ?? {},
  home: '/home/dev',
  isSocket: (path) => sockets.includes(path),
  listDir: (path) => options.dirs?.[path] ?? [],
})

const COLIMA_DIRS = { '/home/dev/.colima': ['_lima', '_store', 'work', 'default', 'docker.sock'] }

describe('resolveDockerHost', () => {
  test('DOCKER_HOST wins, verbatim and unprobed — the CI docker-socket-proxy path', () => {
    const probe = fakeProbe(['/var/run/docker.sock'], {
      env: { DOCKER_HOST: 'tcp://172.20.0.2:2375' },
    })
    expect(resolveDockerHost(probe)).toEqual({ kind: 'env', dockerHost: 'tcp://172.20.0.2:2375' })
  })

  test('an empty DOCKER_HOST is treated as unset', () => {
    const probe = fakeProbe(['/var/run/docker.sock'], { env: { DOCKER_HOST: ' ' } })
    expect(resolveDockerHost(probe)).toMatchObject({ kind: 'socket', standard: true })
  })

  test('/var/run/docker.sock comes before colima', () => {
    const probe = fakeProbe(['/var/run/docker.sock', '/home/dev/.colima/default/docker.sock'], {
      dirs: COLIMA_DIRS,
    })
    expect(resolveDockerHost(probe)).toEqual({
      kind: 'socket',
      dockerHost: 'unix:///var/run/docker.sock',
      socketPath: '/var/run/docker.sock',
      standard: true,
      tried: ['/var/run/docker.sock'],
    })
  })

  test('colima: the default profile first, then the others alphabetically, internals skipped', () => {
    expect(dockerSocketCandidates(fakeProbe([], { dirs: COLIMA_DIRS }))).toEqual([
      '/var/run/docker.sock',
      '/home/dev/.colima/default/docker.sock',
      '/home/dev/.colima/work/docker.sock',
      '/home/dev/.docker/run/docker.sock',
    ])
    const probe = fakeProbe(['/home/dev/.colima/work/docker.sock'], { dirs: COLIMA_DIRS })
    expect(resolveDockerHost(probe)).toMatchObject({
      kind: 'socket',
      dockerHost: 'unix:///home/dev/.colima/work/docker.sock',
      standard: false,
    })
  })

  test('colima comes before Docker Desktop’s ~/.docker/run socket', () => {
    const probe = fakeProbe(
      ['/home/dev/.colima/default/docker.sock', '/home/dev/.docker/run/docker.sock'],
      { dirs: COLIMA_DIRS }
    )
    expect(resolveDockerHost(probe)).toMatchObject({
      socketPath: '/home/dev/.colima/default/docker.sock',
    })
  })

  test('Docker Desktop’s ~/.docker/run socket is the last resort', () => {
    const probe = fakeProbe(['/home/dev/.docker/run/docker.sock'])
    expect(resolveDockerHost(probe)).toMatchObject({
      kind: 'socket',
      socketPath: '/home/dev/.docker/run/docker.sock',
      tried: ['/var/run/docker.sock', '/home/dev/.docker/run/docker.sock'],
    })
  })

  test('nothing found: every path tried is returned', () => {
    expect(resolveDockerHost(fakeProbe([], { dirs: COLIMA_DIRS }))).toEqual({
      kind: 'missing',
      tried: [
        '/var/run/docker.sock',
        '/home/dev/.colima/default/docker.sock',
        '/home/dev/.colima/work/docker.sock',
        '/home/dev/.docker/run/docker.sock',
      ],
    })
  })
})

/** A `log` sink that keeps every line. */
const recorder = () => {
  const lines: string[] = []
  return { lines, log: (line: string) => void lines.push(line) }
}

describe('postgresContainerGate', () => {
  test('not opted in: skips, and says so', () => {
    const { lines, log } = recorder()
    expect(postgresContainerGate('suite-a', false, { probe: fakeProbe([]), log })).toBe(false)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('suite-a: SKIPPED')
    expect(lines[0]).toContain('opt-in')
  })

  test('no Docker: skips, naming every path it tried', () => {
    const { lines, log } = recorder()
    const probe = fakeProbe([], { dirs: COLIMA_DIRS })
    expect(postgresContainerGate('suite-b', true, { probe, log, targetEnv: {} })).toBe(false)
    expect(lines).toHaveLength(1)
    for (const path of dockerSocketCandidates(probe)) expect(lines[0]).toContain(path)
    expect(lines[0]).toContain('DOCKER_HOST is unset')
  })

  test('a colima socket is exported as DOCKER_HOST with the in-VM socket override', () => {
    const { lines, log } = recorder()
    const targetEnv: Record<string, string | undefined> = {}
    const probe = fakeProbe(['/home/dev/.colima/default/docker.sock'], { dirs: COLIMA_DIRS })
    expect(postgresContainerGate('suite-c', true, { probe, log, targetEnv })).toBe(true)
    expect(targetEnv).toEqual({
      DOCKER_HOST: 'unix:///home/dev/.colima/default/docker.sock',
      TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: '/var/run/docker.sock',
    })
    expect(lines[0]).toContain('unix:///home/dev/.colima/default/docker.sock')
  })

  test('an existing socket override is kept', () => {
    const targetEnv: Record<string, string | undefined> = {
      TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: '/custom.sock',
    }
    const probe = fakeProbe(['/home/dev/.docker/run/docker.sock'])
    postgresContainerGate('suite-d', true, { probe, log: silent, targetEnv })
    expect(targetEnv['TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE']).toBe('/custom.sock')
  })

  test('DOCKER_HOST and the standard socket run without touching the environment', () => {
    const { lines, log } = recorder()
    for (const probe of [
      fakeProbe([], { env: { DOCKER_HOST: 'tcp://172.20.0.2:2375' } }),
      fakeProbe(['/var/run/docker.sock']),
    ]) {
      const targetEnv: Record<string, string | undefined> = {}
      expect(postgresContainerGate('suite-e', true, { probe, log, targetEnv })).toBe(true)
      expect(targetEnv).toEqual({})
    }
    expect(lines).toEqual([])
  })
})
