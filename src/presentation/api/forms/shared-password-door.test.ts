/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context } from 'effect'
import { Hono } from 'hono'
import { ServerEnv } from '@/application/ports/services/server-env'
import { parseServerEnv } from '@/domain/models/process-env/server'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { answerUnlockAttempt } from './shared-password-door'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

const door = {
  key: 'page:members',
  password: '$env.MEMBERS_DOOR_PASSWORD',
  action: '/members/unlock',
  fallbackReturn: '/members',
}

/** The configuration a server runs, as one object per load: a reload builds a new one. */
const load = (): App => ({ name: 'rowing-club' }) as App

/** A server: its own services, and the configuration it serves now, which a reload replaces. */
const serverOf = () => {
  const services = Context.make(ServerEnv, parseServerEnv({})) as unknown as DomainContext
  const state = { app: load() }
  const hono = new Hono()
    .use('*', domainContextMiddleware(services))
    .post('/members/unlock', (c) => answerUnlockAttempt(c, state.app, door))
  const attempt = async (password: string) =>
    (
      await hono.request('/members/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ password }).toString(),
      })
    ).status
  return { attempt, reload: () => (state.app = load()) }
}

describe('a page door counts wrong passwords per server process', () => {
  test('a reload of the configuration keeps the count', async () => {
    const server = serverOf()
    const statuses = await Array.from({ length: 10 }).reduce<Promise<number[]>>(
      async (done) => [...(await done), await server.attempt('not-the-password')],
      Promise.resolve([])
    )
    expect(statuses.every((status) => status === 401)).toBe(true)
    server.reload()
    expect(await server.attempt('not-the-password')).toBe(429)
  })

  test('another server process starts with no attempt counted', async () => {
    const first = serverOf()
    await Array.from({ length: 10 }).reduce<Promise<void>>(async (done) => {
      await done
      await first.attempt('not-the-password')
    }, Promise.resolve())
    expect(await first.attempt('not-the-password')).toBe(429)
    expect(await serverOf().attempt('not-the-password')).toBe(401)
  })
})
