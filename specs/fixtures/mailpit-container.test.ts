/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  containerPublishing,
  discardCreatedContainer,
  findContainerByExactName,
  isPortConflictError,
  mailpitReadinessBudget,
  mismatchedClaims,
  portTakenMessage,
  publishedHostPorts,
  type PortClaim,
} from './mailpit-container'

const NAME = 'sovrium-mailpit-auto5'

describe('findContainerByExactName', () => {
  test('a prefix-sharing peer is not ours', () => {
    const listing = 'sovrium-mailpit-auto5c\tUp 2 hours (healthy)\n'
    expect(findContainerByExactName(listing, NAME)).toEqual({ kind: 'missing' })
  })

  test('a suffix-sharing peer is not ours', () => {
    const listing = 'x-sovrium-mailpit-auto5\tUp 2 hours\n'
    expect(findContainerByExactName(listing, NAME)).toEqual({ kind: 'missing' })
  })

  test('ours is picked out of a listing that also holds peers', () => {
    const listing = [
      'sovrium-mailpit-auto5c\tExited (0) 3 hours ago',
      `${NAME}\tUp 5 minutes (healthy)`,
      'x-sovrium-mailpit-auto5\tUp 1 hour',
    ].join('\n')
    expect(findContainerByExactName(listing, NAME)).toEqual({ kind: 'running' })
  })

  test('no container at all', () => {
    expect(findContainerByExactName('', NAME)).toEqual({ kind: 'missing' })
    expect(findContainerByExactName('\n', NAME)).toEqual({ kind: 'missing' })
  })

  test('an exited container of the same name is stopped, with its status', () => {
    const listing = `sovrium-mailpit-auto5c\tUp 2 hours\n${NAME}\tExited (137) 4 minutes ago\n`
    expect(findContainerByExactName(listing, NAME)).toEqual({
      kind: 'stopped',
      status: 'Exited (137) 4 minutes ago',
    })
  })

  test('a created-but-never-started container is stopped', () => {
    expect(findContainerByExactName(`${NAME}\tCreated`, NAME)).toEqual({
      kind: 'stopped',
      status: 'Created',
    })
  })

  test('a leading slash and comma-separated aliases still match exactly', () => {
    expect(findContainerByExactName(`/other,/${NAME}\tUp 1 second`, NAME)).toEqual({
      kind: 'running',
    })
  })
})

describe('publishedHostPorts', () => {
  test('reads IPv4 and IPv6 bindings once', () => {
    expect(publishedHostPorts('0.0.0.0:1721\n[::]:1721\n')).toEqual([1721])
  })

  test('nothing published', () => {
    expect(publishedHostPorts('')).toEqual([])
  })
})

describe('mismatchedClaims', () => {
  const claims: readonly PortClaim[] = [
    { variable: 'MAILPIT_SMTP_PORT', port: 1721, containerPort: 1025 },
    { variable: 'MAILPIT_WEB_PORT', port: 8721, containerPort: 8025 },
  ]

  test('a container publishing both ports matches', () => {
    expect(mismatchedClaims(claims, (p) => (p === 1025 ? [1721] : [8721]))).toEqual([])
  })

  test('a container publishing other ports reports each claim it misses', () => {
    const missed = mismatchedClaims(claims, (p) => (p === 1025 ? [1703] : [8721]))
    expect(missed.map((c) => c.variable)).toEqual(['MAILPIT_SMTP_PORT'])
  })
})

describe('port conflicts', () => {
  test('the message names the variable and the holder', () => {
    const message = portTakenMessage(
      { variable: 'MAILPIT_WEB_PORT', port: 8703, containerPort: 8025 },
      NAME,
      'sovrium-mailpit-auto5c'
    )
    expect(message).toContain('MAILPIT_WEB_PORT')
    expect(message).toContain('8703')
    expect(message).toContain('sovrium-mailpit-auto5c')
  })

  test('the container publishing a host port is found from a ps listing', () => {
    const listing =
      'sovrium-mailpit-auto5\t1110/tcp, 0.0.0.0:1703->1025/tcp, [::]:1703->1025/tcp, 0.0.0.0:8703->8025/tcp\n'
    expect(containerPublishing(listing, 8703)).toBe('sovrium-mailpit-auto5')
    expect(containerPublishing(listing, 1110)).toBeUndefined()
    expect(containerPublishing(listing, 870)).toBeUndefined()
  })

  test('docker run refusals are recognised', () => {
    expect(isPortConflictError('Bind for 0.0.0.0:1721 failed: port is already allocated')).toBe(
      true
    )
    expect(isPortConflictError('listen tcp4 0.0.0.0:1721: bind: address already in use')).toBe(true)
    expect(isPortConflictError('No such image: axllent/mailpit:v1.29')).toBe(false)
  })
})

describe('mailpitReadinessBudget', () => {
  test('waits at least 12 s, as long as CI always has', () => {
    const { maxAttempts, delayMs } = mailpitReadinessBudget()
    expect(maxAttempts * delayMs).toBeGreaterThanOrEqual(12_000)
  })
})

const failingRun = (): void => {
  throw new Error('no such container')
}

describe('discardCreatedContainer', () => {
  test('force-removes the named container', () => {
    const ran: string[] = []
    expect(discardCreatedContainer((command) => ran.push(command), 'docker', NAME)).toBe(true)
    expect(ran).toEqual([`docker rm -f ${NAME}`])
  })

  test('a failing removal is swallowed, so the setup error stays the one reported', () => {
    expect(discardCreatedContainer(failingRun, 'docker', NAME)).toBe(false)
  })
})
