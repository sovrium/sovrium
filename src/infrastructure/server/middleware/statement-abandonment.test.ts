/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  abandonableStatement,
  currentStatementScope,
} from '@/infrastructure/database/sql/statement-abandonment'
import {
  readerLeft,
  servedRequest,
  statementAbandonmentMiddleware,
  stopStatementsAtDeadline,
} from './statement-abandonment'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'

/** An app whose one route reports what its statement scope says, once `act` has run. */
const appUnder = (env: Record<string, string | undefined>, act: () => void = () => undefined) => {
  const app = new Hono()
  app.use('*', statementAbandonmentMiddleware(env as ProcessEnvShape))
  app.all('*', (c) => {
    act()
    const scope = currentStatementScope()
    return c.json({
      stopped: scope?.statements.aborted ?? null,
      interrupted: scope?.interrupt.aborted ?? null,
      left: readerLeft(),
    })
  })
  return app
}

/** A request whose client has already closed its connection. */
const abandoned = (method: string, path: string): Request => {
  const client = new AbortController()
  client.abort()
  return new Request(`http://localhost${path}`, { method, signal: client.signal })
}

describe('statementAbandonmentMiddleware', () => {
  test('a read of the API whose reader left is stopped and interrupted', async () => {
    const res = await appUnder({}).request(abandoned('GET', '/api/tables/orders/records'))
    expect(await res.json()).toEqual({ stopped: true, interrupted: true, left: true })
  })

  test('the batched reads are reads too', async () => {
    const res = await appUnder({}).request(abandoned('POST', '/api/reads'))
    expect(await res.json()).toEqual({ stopped: true, interrupted: true, left: true })
  })

  test('a write keeps its statements when its reader leaves', async () => {
    const res = await appUnder({}).request(abandoned('POST', '/api/tables/orders/records'))
    expect(await res.json()).toEqual({ stopped: false, interrupted: false, left: false })
  })

  test('the deadline stops the reads by default: the request deadline is the statement timeout', async () => {
    const res = await appUnder({}, stopStatementsAtDeadline).request('/api/tables/orders/records')
    expect(await res.json()).toEqual({ stopped: true, interrupted: false, left: false })
  })

  test('DATABASE_STATEMENT_TIMEOUT_MS wins: the database bounds the statements, not the deadline', async () => {
    const res = await appUnder(
      { DATABASE_STATEMENT_TIMEOUT_MS: '60000' },
      stopStatementsAtDeadline
    ).request('/api/tables/orders/records')
    expect(await res.json()).toEqual({ stopped: false, interrupted: false, left: false })
  })
})

/** A driver query answering `rows` at once, as the gated client hands one to the scope. */
const answered = (rows: unknown) => {
  const settled = Promise.resolve(rows)
  return {
    then: settled.then.bind(settled),
    values: () => settled,
  }
}

/**
 * An app whose one route sends `statements` first (each as the gated client
 * would), lets the client leave (`leave`), then reports what its scope says.
 */
const appSending = (statements: readonly string[], env: Record<string, unknown> = {}) => {
  const app = new Hono()
  app.use('*', statementAbandonmentMiddleware({} as ProcessEnvShape))
  app.get('*', async (c) => {
    await Promise.all(statements.map((text) => abandonableStatement(text, () => answered([]))()))
    const leave = (c.env as { leave?: () => void } | undefined)?.leave
    leave?.()
    const scope = currentStatementScope()
    const served = servedRequest()
    return c.json({
      stopped: scope?.statements.aborted ?? null,
      interrupted: scope?.interrupt.aborted ?? null,
      abandoned: scope?.abandoned.aborted ?? null,
      gone: served?.gone?.aborted ?? null,
    })
  })
  return { app, env }
}

/** A page load whose reader leaves while its route runs, and the request that carries it. */
const leavingLoad = (path: string) => {
  const client = new AbortController()
  return {
    request: new Request(`http://localhost${path}`, { signal: client.signal }),
    env: { leave: () => client.abort() },
  }
}

describe('a page load is a read request', () => {
  test('its reader leaving stops its statements and interrupts it', async () => {
    const { request, env } = leavingLoad('/projects')
    const { app } = appSending(['SELECT 1'])
    const res = await app.fetch(request, env)
    expect(await res.json()).toEqual({
      stopped: true,
      interrupted: true,
      abandoned: true,
      gone: true,
    })
  })

  test('a page that wrote (a session its lookup refreshed) is never cut when its reader leaves', async () => {
    const { request, env } = leavingLoad('/projects')
    const { app } = appSending(['UPDATE "session" SET "expires_at" = $1 WHERE "id" = $2'])
    const res = await app.fetch(request, env)
    // Its reader is gone, but nothing of the request is stopped: it wrote first.
    expect(await res.json()).toEqual({
      stopped: true,
      interrupted: false,
      abandoned: false,
      gone: true,
    })
  })

  test('a file off the API (an image) is not a page load: its statements are kept', async () => {
    const { request, env } = leavingLoad('/logo.png')
    const { app } = appSending(['SELECT 1'])
    const res = await app.fetch(request, env)
    expect(await res.json()).toMatchObject({ stopped: false, interrupted: false })
  })
})

/** An app whose route waits for the guard's cut, then reports its scope. */
const appCutBy = (env: Record<string, string | undefined>) => {
  const app = new Hono<{ Bindings: { idleCut: AbortSignal; cut: () => void } }>()
  app.use('*', statementAbandonmentMiddleware(env as ProcessEnvShape))
  app.get('*', (c) => {
    c.env.cut()
    const scope = currentStatementScope()
    return c.json({
      stopped: scope?.statements.aborted ?? null,
      reason: scope?.statements.reason ?? null,
      interrupted: scope?.interrupt.aborted ?? null,
      gone: servedRequest()?.gone?.aborted ?? null,
    })
  })
  return app
}
const cutEnv = () => {
  const cut = new AbortController()
  return { idleCut: cut.signal, cut: () => cut.abort() }
}

describe('the idle guard answering in the handler’s place', () => {
  test('stops the statements of a page load as its deadline, without interrupting it', async () => {
    const res = await appCutBy({}).request('/projects', {}, cutEnv())
    expect(await res.json()).toEqual({
      stopped: true,
      reason: 'deadline',
      interrupted: false,
      gone: true,
    })
  })

  test('stops the statements of a body-less API read long before the API deadline', async () => {
    const res = await appCutBy({}).request('/api/tables/orders/records', {}, cutEnv())
    expect(await res.json()).toMatchObject({ stopped: true, reason: 'deadline' })
  })

  test('with DATABASE_STATEMENT_TIMEOUT_MS set its reads stop all the same: nobody receives them', async () => {
    const res = await appCutBy({ DATABASE_STATEMENT_TIMEOUT_MS: '60000' }).request(
      '/projects',
      {},
      cutEnv()
    )
    expect(await res.json()).toEqual({
      stopped: true,
      reason: 'deadline',
      interrupted: false,
      gone: true,
    })
  })
})

describe('servedRequest', () => {
  test('is undefined outside a request', () => {
    expect(servedRequest()).toBeUndefined()
  })

  test('its `left` stops the reads of a page whose reader closed its stream', async () => {
    const app = new Hono()
    app.use('*', statementAbandonmentMiddleware({} as ProcessEnvShape))
    app.get('*', (c) => {
      servedRequest()?.left()
      return c.json({ interrupted: currentStatementScope()?.interrupt.aborted ?? null })
    })
    expect(await (await app.request('/projects')).json()).toEqual({ interrupted: true })
  })
})
