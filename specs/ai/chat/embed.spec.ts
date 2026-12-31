/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for an Agent Embedded on Another Website
 *
 * User Story: US-AI-CHAT-EMBED
 * Schema: src/domain/models/app/agents/embed.ts (`agents[].embed`)
 * API Schema: src/domain/models/api/agents/agents.ts (`POST /api/agents/{name}/embed/chat`)
 *
 * A bakery's help agent declares `embed: { enabled: true }` and is opened as a
 * chat widget on the bakery's shop by the script `/agents/embed.js`, from the
 * origins the operator names in `SOVRIUM_AGENT_EMBED_ORIGINS`. The variable is
 * read once at start, so this file stays on spawned servers: every boot
 * carries its own value.
 *
 * The shop is served by `page.route` at `http://127.0.0.1:4799`, an address no
 * server listens on, like the form launcher's specs.
 */

const SHOP_ORIGIN = 'http://127.0.0.1:4799'
const STRANGER_ORIGIN = 'http://127.0.0.1:4798'

/** The bakery: a help agent embedded on its shop, and an order desk that is not. */
const bakery = (
  options: {
    readonly helpActions?: readonly string[]
    readonly helpTables?: readonly string[]
    readonly helpEnabled?: boolean
  } = {}
) => ({
  name: 'bakery-shop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'opening_hours',
      fields: [
        { id: 1, name: 'day', type: 'single-line-text' as const },
        { id: 2, name: 'hours', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        { id: 2, name: 'total', type: 'decimal' as const },
      ],
      permissions: { read: ['admin'] as const },
    },
  ],
  agents: [
    {
      name: 'bakery-help',
      role: 'member',
      systemPrompt: 'You answer visitors of the bakery about its opening hours and its bread.',
      ...(options.helpEnabled === false && { enabled: false }),
      tools: {
        tables: [...(options.helpTables ?? ['opening_hours'])],
        actions: [...(options.helpActions ?? ['record.read', 'record.list'])] as (
          'record.read' | 'record.list' | 'record.update'
        )[],
      },
      embed: {
        enabled: true,
        title: 'Ask the bakery',
        greeting: 'Hello! Ask me about our opening hours.',
      },
    },
    {
      name: 'order-desk',
      role: 'admin',
      systemPrompt: 'You help the staff with orders.',
      tools: { tables: ['orders'], actions: ['record.read' as const] },
    },
  ],
})

/** Start the bakery on a spawned server, with the shop's origin named unless `env` says otherwise. */
const bootBakery = (
  startServerWithSchema: (
    app: ReturnType<typeof bakery>,
    options: { readonly mode: 'spawn'; readonly env: Readonly<Record<string, string>> }
  ) => Promise<{ readonly url: string }>,
  env: Readonly<Record<string, string>> = { SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN }
) => startServerWithSchema(bakery(), { mode: 'spawn', env })

/** Open the shop's page, which loads the bakery's agent launcher. */
async function openShop(page: Page, appUrl: string): Promise<void> {
  const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>The bakery shop</title></head>
  <body>
    <h1>The bakery shop</h1>
    <script src="${appUrl}/agents/embed.js" data-sovrium-agent="bakery-help"></script>
  </body>
</html>`
  await page.route(`${SHOP_ORIGIN}/**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html })
  )
  await page.goto(`${SHOP_ORIGIN}/shop`)
}

/** An earlier turn of about 9,000 characters, opening with `mark`. */
const earlier = (mark: string): string => `${mark} ${'I would like to order bread. '.repeat(310)}`

/** One visitor turn on the embed route; answers the status, the body and the headers. */
async function visitorTurn(
  request: APIRequestContext,
  agent: string,
  body: Readonly<Record<string, unknown>>
): Promise<{
  readonly status: number
  readonly body: Record<string, unknown>
  readonly headers: Record<string, string>
}> {
  const response = await request.post(`/api/agents/${agent}/embed/chat`, { data: body })
  const text = await response.text()
  return {
    status: response.status(),
    body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
    headers: response.headers(),
  }
}

/** Validate `config` with the CLI; answer its exit code and everything it printed. */
async function validated(
  config: unknown
): Promise<{ readonly code: number | null; readonly said: string }> {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const run = await captureCliCommand('validate', [path])
    return { code: run.exitCode, said: `${run.stdout}\n${run.stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

test.describe('US-AI-CHAT-EMBED: An agent embedded on another website, as a chat widget', () => {
  test(
    "APP-AI-CHAT-EMBED-001: On a page of a named origin, the launcher script opens the agent's widget with its title and greeting, and a visitor who is not signed in asks a question and reads the answer",
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, request, startServerWithSchema, ai }) => {
      // GIVEN: the bakery with the shop's origin named, and a model answering about Sunday
      const { url } = await bootBakery(startServerWithSchema)
      await ai.seedResponse('open on Sunday', 'We open from 8 am to 1 pm on Sunday.')

      // THEN: the launcher is a JavaScript file the app serves
      const launcher = await request.get('/agents/embed.js')
      expect(launcher.status()).toBe(200)
      expect(launcher.headers()['content-type']).toMatch(/javascript/)

      // WHEN: a visitor opens the shop and presses the widget's button
      await openShop(page, url)
      await page.getByRole('button', { name: 'Ask the bakery' }).click()

      // THEN: the widget shows the agent's greeting
      const widget = page.frameLocator('iframe[data-sovrium-agent="bakery-help"]')
      await expect(widget.getByText('Hello! Ask me about our opening hours.')).toBeVisible()

      // WHEN: she asks a question
      await widget.getByLabel('Message').fill('Are you open on Sunday?')
      await widget.getByRole('button', { name: 'Send' }).click()

      // THEN: the agent's answer is shown in the widget
      await expect(widget.getByText('We open from 8 am to 1 pm on Sunday.')).toBeVisible()
    }
  )

  test(
    "APP-AI-CHAT-EMBED-002: An embedded agent's widget page may be framed by the app and the named origins only, and an agent that is not embedded has no widget page",
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the bakery with the shop's origin named
      await bootBakery(startServerWithSchema)

      // WHEN: the help agent's widget page is requested
      const widget = await request.get('/agents/bakery-help/embed')

      // THEN: it may be framed by the app itself and by the shop, by no one else
      expect(widget.status()).toBe(200)
      const csp = widget.headers()['content-security-policy'] ?? ''
      expect(csp).toContain(`frame-ancestors 'self' ${SHOP_ORIGIN}`)
      expect(csp).not.toContain(STRANGER_ORIGIN)
      expect(widget.headers()['x-frame-options']).toBeUndefined()

      // WHEN: the order desk, which is not embedded, is asked for its widget page
      // THEN: it has none
      expect((await request.get('/agents/order-desk/embed')).status()).toBe(404)
    }
  )

  test(
    'APP-AI-CHAT-EMBED-003: A visitor turn needs no session and stores no conversation, and a turn to an agent that is not embedded is answered 404 before the model is asked',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the bakery, and a model answering a follow-up about Sunday
      await bootBakery(startServerWithSchema)
      await ai.seedResponse('And on Sunday', 'On Sunday we open from 8 am to 1 pm.')

      // WHEN: a visitor with no session asks a follow-up, sending the turns before it
      const turn = await visitorTurn(request, 'bakery-help', {
        message: 'And on Sunday?',
        history: [
          { role: 'visitor', text: 'When do you open?' },
          { role: 'agent', text: 'From 7 am, Tuesday to Saturday.' },
        ],
      })

      // THEN: the agent answers, and the model received the earlier turns
      expect(turn.status).toBe(200)
      expect(turn.body).toEqual({ reply: 'On Sunday we open from 8 am to 1 pm.' })
      const prompt = ((await ai.getLastRequest())?.messages ?? []).map((m) => m.content).join('\n')
      expect(prompt).toContain('When do you open?')

      // AND: no conversation was stored for the visitor
      const stored = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.ai_conversations WHERE agent_name = 'bakery-help'`
      )
      expect(Number(stored.rows[0]?.count)).toBe(0)

      // WHEN: the same turn is sent to the order desk, which is not embedded
      // THEN: it is answered 404 and the model is not asked
      const asked = (await ai.getChatRequests()).length
      expect(
        (await visitorTurn(request, 'order-desk', { message: 'Show me the orders' })).status
      ).toBe(404)
      expect(await ai.getChatRequests()).toHaveLength(asked)
    }
  )

  test(
    'APP-AI-CHAT-EMBED-004: Visitor turns are counted per client address, so once AI_ANON_RATE_LIMIT is spent the next one is answered 429 with Retry-After and the model is not asked',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, ai }) => {
      // GIVEN: the bakery allowing two anonymous turns per minute per address
      await bootBakery(startServerWithSchema, {
        SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN,
        AI_ANON_RATE_LIMIT: '2',
        AI_ANON_RATE_WINDOW: '60',
      })
      await ai.seedResponse('bread', 'Today we have sourdough, rye and baguettes.')

      // WHEN: one visitor sends three turns
      const first = await visitorTurn(request, 'bakery-help', { message: 'Which bread today?' })
      const second = await visitorTurn(request, 'bakery-help', { message: 'Any bread left?' })
      const asked = (await ai.getChatRequests()).length
      const third = await visitorTurn(request, 'bakery-help', { message: 'More bread?' })

      // THEN: the first two are answered and the third refused with when to try again
      expect(first.status).toBe(200)
      expect(second.status).toBe(200)
      expect(third.status).toBe(429)
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0)

      // AND: the model was not asked for the third
      expect(await ai.getChatRequests()).toHaveLength(asked)
    }
  )

  test(
    'APP-AI-CHAT-EMBED-005: Validate refuses an embedded agent whose tools may write, and one whose tools list a table not everyone may read, each naming the agent',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a bakery whose help agent may update, one whose help agent reads the
      // orders, and the right one
      // WHEN: each is validated
      const [writes, privateTable, control] = await Promise.all([
        validated(bakery({ helpActions: ['record.read', 'record.update'] })),
        validated(bakery({ helpTables: ['opening_hours', 'orders'] })),
        validated(bakery()),
      ])

      // THEN: each is refused with its sentence
      expect(writes.code).not.toBe(0)
      expect(writes.said).toContain(
        "Agent 'bakery-help' is embedded, so visitors who are not signed in reach it: its tools may only read. Remove 'record.update' from tools.actions, or the embed."
      )
      expect(privateTable.code).not.toBe(0)
      expect(privateTable.said).toContain(
        "Agent 'bakery-help' is embedded, so its tables must be readable by everyone: table 'orders' is not. Set its permissions.read to 'all', or remove it from tools.tables."
      )

      // AND: the right bakery validates (control)
      expect(control.code).toBe(0)
    }
  )

  test(
    'APP-AI-CHAT-EMBED-006: The server refuses to start when SOVRIUM_AGENT_EMBED_ORIGINS names something that is not an origin, quoting it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an origin list holding a host name where an origin belongs
      // WHEN: the bakery is started with it
      const refused = bootBakery(startServerWithSchema, {
        SOVRIUM_AGENT_EMBED_ORIGINS: `${SHOP_ORIGIN},shop.bakery.example`,
      })

      // THEN: the server refuses to start, naming the variable and the value
      await expect(refused).rejects.toThrow(
        "SOVRIUM_AGENT_EMBED_ORIGINS must list origins such as https://shop.example, separated by commas: 'shop.bakery.example' is not one."
      )

      // AND: a list of origins starts (control)
      await expect(bootBakery(startServerWithSchema)).resolves.toBeDefined()
    }
  )

  test(
    'APP-AI-CHAT-EMBED-007: A visitor signed in to the app gets the same answer and the same tools as one who is not, and the turn sets no cookie',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: the bakery, and a model answering about Sunday
      await bootBakery(startServerWithSchema)
      await ai.seedResponse('open on Sunday', 'We open from 8 am to 1 pm on Sunday.')

      // WHEN: a visitor with no session asks, then the same visitor signs in and asks again
      const bare = await visitorTurn(request, 'bakery-help', { message: 'Are you open on Sunday?' })
      const bareTools = (await ai.getLastRequest())?.tools ?? []
      await createAuthenticatedUser({
        email: 'baker@bakery-shop.example',
        password: 'Bakery123!',
        name: 'Baker',
      })
      const signedIn = await visitorTurn(request, 'bakery-help', {
        message: 'Are you open on Sunday?',
      })

      // THEN: both are answered the same, with the same tools offered to the model
      expect(bare.status).toBe(200)
      expect(signedIn.status).toBe(bare.status)
      expect(signedIn.body).toEqual(bare.body)
      expect(bareTools.length).toBeGreaterThan(0)
      expect((await ai.getLastRequest())?.tools ?? []).toEqual(bareTools)

      // AND: the turn sets no cookie
      expect(signedIn.headers['set-cookie']).toBeUndefined()
    }
  )

  test(
    "APP-AI-CHAT-EMBED-008: A visitor turn is charged to the agent's stored daily budget, and once the stored day is spent the next turn is answered 429 with the budget sentence before the model is asked",
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the bakery, and a model answering about Sunday
      await bootBakery(startServerWithSchema)
      await ai.seedResponse('open on Sunday', 'We open from 8 am to 1 pm on Sunday.')
      const today = new Date().toISOString().slice(0, 10)

      // WHEN: a visitor asks once
      expect(
        (await visitorTurn(request, 'bakery-help', { message: 'Are you open on Sunday?' })).status
      ).toBe(200)

      // THEN: the turn is charged to the agent's stored day
      const charged = await executeQuery(
        `SELECT tokens FROM system.ai_agent_daily_usage WHERE agent = 'bakery-help' AND day = $1`,
        [today]
      )
      expect(Number(charged.rows[0]?.tokens)).toBeGreaterThan(0)

      // WHEN: the stored day reaches the default budget of 200,000 tokens, and she asks again
      await executeQuery(
        `UPDATE system.ai_agent_daily_usage SET tokens = 200000 WHERE agent = 'bakery-help' AND day = $1`,
        [today]
      )
      const asked = (await ai.getChatRequests()).length
      const spent = await visitorTurn(request, 'bakery-help', {
        message: 'Are you open on Sunday?',
      })

      // THEN: she is answered 429 with the budget sentence, and the model is not asked
      expect(spent.status).toBe(429)
      expect(spent.body['error']).toBe("Daily token budget exhausted for agent 'bakery-help'.")
      expect(await ai.getChatRequests()).toHaveLength(asked)
    }
  )

  test(
    "APP-AI-CHAT-EMBED-009: A turn whose body is not JSON is answered 415, and a turn sent from another site's page is answered as for an agent that is not embedded, before the model is asked",
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, ai }) => {
      // GIVEN: the bakery, and a model answering about Sunday
      const { url } = await bootBakery(startServerWithSchema)
      await ai.seedResponse('open on Sunday', 'We open from 8 am to 1 pm on Sunday.')
      const turn = Buffer.from(JSON.stringify({ message: 'Are you open on Sunday?' }))
      const send = async (agent: string, headers: Readonly<Record<string, string>>) => {
        const response = await request.post(`/api/agents/${agent}/embed/chat`, {
          headers,
          data: turn,
        })
        return { status: response.status(), text: await response.text() }
      }
      const notEmbedded = await send('order-desk', { 'Content-Type': 'application/json' })
      expect(notEmbedded.status).toBe(404)
      const asked = (await ai.getChatRequests()).length

      // WHEN: the turn's JSON arrives labelled as plain text, as a form posted by any page sends it
      const plain = await send('bakery-help', { 'Content-Type': 'text/plain' })

      // THEN: it is answered 415
      expect(plain.status).toBe(415)

      // WHEN: the turn comes from the shop's page itself, and from a page the browser marks cross-site
      const foreign = await send('bakery-help', {
        'Content-Type': 'application/json',
        Origin: SHOP_ORIGIN,
      })
      const crossSite = await send('bakery-help', {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      })

      // THEN: each is answered exactly as the agent that is not embedded is answered
      expect(foreign).toEqual(notEmbedded)
      expect(crossSite).toEqual(notEmbedded)

      // AND: the model was asked for none of them
      expect(await ai.getChatRequests()).toHaveLength(asked)

      // AND: the widget's own turn, sent from the app's origin, is answered (control)
      const own = await send('bakery-help', {
        'Content-Type': 'application/json',
        Origin: new URL(url).origin,
        'Sec-Fetch-Site': 'same-origin',
      })
      expect(own.status).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-EMBED-010: On an instance without an AI provider, and for an embedded agent that is disabled, the widget page and the turn answer exactly as for an agent that is not embedded',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema }) => {
      const answerOf = async (agent: string) => {
        const response = await request.post(`/api/agents/${agent}/embed/chat`, {
          data: { message: 'Are you open on Sunday?' },
        })
        return { status: response.status(), text: await response.text() }
      }

      // GIVEN: the bakery on an instance with no AI provider
      await startServerWithSchema(bakery(), {
        mode: 'spawn',
        useAi: false,
        env: { SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN },
      })

      // WHEN: the help agent's widget page and a turn are requested
      // THEN: there is no widget page, and the turn is answered as the order desk's is
      expect((await request.get('/agents/bakery-help/embed')).status()).toBe(404)
      const notEmbedded = await answerOf('order-desk')
      expect(notEmbedded.status).toBe(404)
      expect(await answerOf('bakery-help')).toEqual(notEmbedded)

      // GIVEN: the bakery with a provider, its help agent embedded but disabled
      await startServerWithSchema(bakery({ helpEnabled: false }), {
        mode: 'spawn',
        env: { SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN },
      })

      // WHEN: its launcher, its widget page and a turn are requested
      const launcher = await request.get('/agents/embed.js')

      // THEN: the launcher does not offer it, it has no widget page, and the turn is
      // answered as the order desk's is
      expect(launcher.status() === 200 ? await launcher.text() : '').not.toContain('Ask the bakery')
      expect((await request.get('/agents/bakery-help/embed')).status()).toBe(404)
      const stillNotEmbedded = await answerOf('order-desk')
      expect(stillNotEmbedded.status).toBe(404)
      expect(await answerOf('bakery-help')).toEqual(stillNotEmbedded)
    }
  )

  test(
    "APP-AI-CHAT-EMBED-011: The widget page may be framed by the app and the agent's named origins only, never by the instance's own framing list",
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the bakery, whose instance also lets a partner site frame the app's own pages
      const PARTNER_ORIGIN = 'http://127.0.0.1:4797'
      await bootBakery(startServerWithSchema, {
        SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN,
        SOVRIUM_FRAME_ANCESTORS: PARTNER_ORIGIN,
      })

      // WHEN: the help agent's widget page is requested
      const widget = await request.get('/agents/bakery-help/embed')

      // THEN: only the app and the shop may frame it
      expect(widget.status()).toBe(200)
      const ancestors = (widget.headers()['content-security-policy'] ?? '')
        .split(';')
        .map((directive) => directive.trim())
        .find((directive) => directive.startsWith('frame-ancestors'))
      expect(ancestors).toBe(`frame-ancestors 'self' ${SHOP_ORIGIN}`)
    }
  )

  test(
    'APP-AI-CHAT-EMBED-012: A visitor turn whose agent reads a table writes no activity row, for the agent or for the visitor',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: the bakery's opening hours, and a model that lists them before answering
      await bootBakery(startServerWithSchema)
      await executeQuery(
        `INSERT INTO opening_hours (day, hours) VALUES ('Sunday', '8 am to 1 pm'), ('Monday', 'closed')`
      )
      await ai.seedToolCallResponse(
        'open on Sunday',
        [{ name: 'query_opening_hours', arguments: {} }],
        { once: true }
      )
      await ai.seedResponse('8 am to 1 pm', 'We open from 8 am to 1 pm on Sunday.')
      const before = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.ai_activity_logs`
      )

      // WHEN: a visitor asks, and the agent reads the opening hours to answer
      const turn = await visitorTurn(request, 'bakery-help', { message: 'Are you open on Sunday?' })

      // THEN: she is answered from the table (the agent's tool ran)
      expect(turn.status).toBe(200)
      expect(turn.body).toEqual({ reply: 'We open from 8 am to 1 pm on Sunday.' })
      const toolResults = ((await ai.getLastRequest())?.messages ?? [])
        .filter((message) => message.role === 'tool')
        .map((message) => message.content)
        .join('\n')
      expect(toolResults).toContain('8 am to 1 pm')

      // AND: no activity row was written for the turn
      const after = await executeQuery(`SELECT COUNT(*)::int AS count FROM system.ai_activity_logs`)
      expect(Number(after.rows[0]?.count)).toBe(Number(before.rows[0]?.count))
    }
  )

  test(
    'APP-AI-CHAT-EMBED-013: Of the earlier turns a visitor sends, the model receives the latest ones that fit 20,000 characters together, and the earliest are left out without an error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, ai }) => {
      // GIVEN: the bakery holding each turn to 10,000 characters, and a model answering about rye
      await bootBakery(startServerWithSchema, {
        SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN,
        AI_CHAT_MAX_MESSAGE_LENGTH: '10000',
      })
      await ai.seedResponse('rye bread today', 'Yes, we baked rye this morning.')

      // WHEN: a visitor sends three earlier turns of about 9,000 characters each with her message
      const turn = await visitorTurn(request, 'bakery-help', {
        message: 'Do you have rye bread today?',
        history: [
          { role: 'visitor', text: earlier('FIRST-TURN-MARK') },
          { role: 'agent', text: earlier('SECOND-TURN-MARK') },
          { role: 'visitor', text: earlier('THIRD-TURN-MARK') },
        ],
      })

      // THEN: she is answered
      expect(turn.status).toBe(200)

      // AND: the model received the two latest earlier turns, never the earliest
      const prompt = ((await ai.getLastRequest())?.messages ?? []).map((m) => m.content).join('\n')
      expect(prompt).toContain('SECOND-TURN-MARK')
      expect(prompt).toContain('THIRD-TURN-MARK')
      expect(prompt).not.toContain('FIRST-TURN-MARK')
    }
  )

  test(
    "APP-AI-CHAT-EMBED-014: Behind a proxy that passes its own upstream name as Host, the widget's own turn sent from the declared BASE_URL origin is answered, while a turn from that host over http or from a stranger's page is still answered as for an agent that is not embedded",
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, ai }) => {
      // GIVEN: the bakery published at https://help.bakery.example, behind a proxy
      // that rewrites Host to the upstream address it calls (no declared hops,
      // no forwarded host), and a model answering about croissants
      await bootBakery(startServerWithSchema, {
        SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN,
        BASE_URL: 'https://help.bakery.example',
      })
      await ai.seedResponse(
        'croissants left',
        'Yes, a dozen butter croissants are still on the shelf.'
      )
      const turn = Buffer.from(JSON.stringify({ message: 'Any croissants left this afternoon?' }))
      const send = async (headers: Readonly<Record<string, string>>) => {
        const response = await request.post('/api/agents/bakery-help/embed/chat', {
          headers: { 'Content-Type': 'application/json', ...headers },
          data: turn,
        })
        return { status: response.status(), text: await response.text() }
      }
      const notEmbedded = await (
        await request.post('/api/agents/order-desk/embed/chat', {
          headers: { 'Content-Type': 'application/json' },
          data: turn,
        })
      ).text()

      // WHEN: a turn arrives from the http form of the public host, and from a stranger's page
      const plainHttp = await send({
        Origin: 'http://help.bakery.example',
        'Sec-Fetch-Site': 'cross-site',
      })
      const stranger = await send({ Origin: STRANGER_ORIGIN, 'Sec-Fetch-Site': 'cross-site' })

      // THEN: each is still answered as for an agent that is not embedded (control)
      expect(plainHttp).toEqual({ status: 404, text: notEmbedded })
      expect(stranger).toEqual({ status: 404, text: notEmbedded })
      const asked = (await ai.getChatRequests()).length

      // WHEN: the widget's own turn arrives from the page at the declared public origin
      const own = await send({
        Origin: 'https://help.bakery.example',
        'Sec-Fetch-Site': 'same-origin',
      })

      // THEN: it is answered, and the model is asked once
      expect(own.status).toBe(200)
      expect(own.text).toContain('croissants')
      expect(await ai.getChatRequests()).toHaveLength(asked + 1)
    }
  )

  test(
    'APP-AI-CHAT-EMBED-REGRESSION: a visitor of another website talks to an embedded agent, within its read-only tools and the anonymous rate limit',
    { tag: ['@regression', '@domain:ai'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery, ai }) => {
      await test.step('APP-AI-CHAT-EMBED-005: validate refuses a writing tool and a private table', async () => {
        const writes = await validated(bakery({ helpActions: ['record.read', 'record.update'] }))
        expect(writes.said).toContain(
          "Agent 'bakery-help' is embedded, so visitors who are not signed in reach it: its tools may only read. Remove 'record.update' from tools.actions, or the embed."
        )
        expect((await validated(bakery())).code).toBe(0)
      })

      await test.step('APP-AI-CHAT-EMBED-006: an origin list holding a host name refuses the start', async () => {
        await expect(
          bootBakery(startServerWithSchema, { SOVRIUM_AGENT_EMBED_ORIGINS: 'shop.bakery.example' })
        ).rejects.toThrow('SOVRIUM_AGENT_EMBED_ORIGINS must list origins')
      })

      // One boot serves the steps that share the bakery and its anonymous limit.
      const PARTNER_ORIGIN = 'http://127.0.0.1:4797'
      const { url } = await bootBakery(startServerWithSchema, {
        SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN,
        SOVRIUM_FRAME_ANCESTORS: PARTNER_ORIGIN,
        AI_ANON_RATE_LIMIT: '2',
        AI_ANON_RATE_WINDOW: '60',
      })
      await ai.seedResponse('open on Sunday', 'We open from 8 am to 1 pm on Sunday.')

      await test.step('APP-AI-CHAT-EMBED-002: only the shop may frame the widget page', async () => {
        const widget = await request.get('/agents/bakery-help/embed')
        expect(widget.headers()['content-security-policy']).toContain(
          `frame-ancestors 'self' ${SHOP_ORIGIN}`
        )
        expect((await request.get('/agents/order-desk/embed')).status()).toBe(404)
      })

      await test.step("APP-AI-CHAT-EMBED-011: the widget page's framing list never adds the instance's own", async () => {
        const widget = await request.get('/agents/bakery-help/embed')
        const ancestors = (widget.headers()['content-security-policy'] ?? '')
          .split(';')
          .map((directive) => directive.trim())
          .find((directive) => directive.startsWith('frame-ancestors'))
        expect(ancestors).toBe(`frame-ancestors 'self' ${SHOP_ORIGIN}`)
      })

      await test.step('APP-AI-CHAT-EMBED-001: the launcher opens the widget and the visitor is answered', async () => {
        await openShop(page, url)
        await page.getByRole('button', { name: 'Ask the bakery' }).click()
        const widget = page.frameLocator('iframe[data-sovrium-agent="bakery-help"]')
        await expect(widget.getByText('Hello! Ask me about our opening hours.')).toBeVisible()
        await widget.getByLabel('Message').fill('Are you open on Sunday?')
        await widget.getByRole('button', { name: 'Send' }).click()
        await expect(widget.getByText('We open from 8 am to 1 pm on Sunday.')).toBeVisible()
      })

      await test.step('APP-AI-CHAT-EMBED-003: no session, no stored conversation, 404 for an agent not embedded', async () => {
        const turn = await visitorTurn(request, 'bakery-help', {
          message: 'Are you open on Sunday?',
        })
        expect(turn.status).toBe(200)
        const stored = await executeQuery(
          `SELECT COUNT(*)::int AS count FROM system.ai_conversations WHERE agent_name = 'bakery-help'`
        )
        expect(Number(stored.rows[0]?.count)).toBe(0)
        expect((await visitorTurn(request, 'order-desk', { message: 'Orders?' })).status).toBe(404)
      })

      await test.step('APP-AI-CHAT-EMBED-004: the third turn from one address is 429', async () => {
        const limited = await visitorTurn(request, 'bakery-help', {
          message: 'Are you open on Sunday?',
        })
        expect(limited.status).toBe(429)
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
      })

      // A second boot, under the default anonymous limit, serves the steps that need more turns.
      const second = await bootBakery(startServerWithSchema, {
        SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN,
        AI_CHAT_MAX_MESSAGE_LENGTH: '10000',
      })
      await ai.seedResponse('open on Sunday', 'We open from 8 am to 1 pm on Sunday.')

      await test.step("APP-AI-CHAT-EMBED-009: a body that is not JSON is 415, and another site's turn is the not-embedded 404", async () => {
        const turn = Buffer.from(JSON.stringify({ message: 'Are you open on Sunday?' }))
        const send = async (agent: string, headers: Readonly<Record<string, string>>) => {
          const response = await request.post(`/api/agents/${agent}/embed/chat`, {
            headers,
            data: turn,
          })
          return { status: response.status(), text: await response.text() }
        }
        const notEmbedded = await send('order-desk', { 'Content-Type': 'application/json' })
        expect(notEmbedded.status).toBe(404)
        const asked = (await ai.getChatRequests()).length
        expect((await send('bakery-help', { 'Content-Type': 'text/plain' })).status).toBe(415)
        expect(
          await send('bakery-help', { 'Content-Type': 'application/json', Origin: SHOP_ORIGIN })
        ).toEqual(notEmbedded)
        expect(
          await send('bakery-help', {
            'Content-Type': 'application/json',
            'Sec-Fetch-Site': 'cross-site',
          })
        ).toEqual(notEmbedded)
        expect(await ai.getChatRequests()).toHaveLength(asked)
        const own = await send('bakery-help', {
          'Content-Type': 'application/json',
          Origin: new URL(second.url).origin,
          'Sec-Fetch-Site': 'same-origin',
        })
        expect(own.status).toBe(200)
      })

      await test.step('APP-AI-CHAT-EMBED-013: the model receives the latest earlier turns that fit 20,000 characters', async () => {
        await ai.seedResponse('rye bread today', 'Yes, we baked rye this morning.')
        const turn = await visitorTurn(request, 'bakery-help', {
          message: 'Do you have rye bread today?',
          history: [
            { role: 'visitor', text: earlier('FIRST-TURN-MARK') },
            { role: 'agent', text: earlier('SECOND-TURN-MARK') },
            { role: 'visitor', text: earlier('THIRD-TURN-MARK') },
          ],
        })
        expect(turn.status).toBe(200)
        const prompt = ((await ai.getLastRequest())?.messages ?? [])
          .map((m) => m.content)
          .join('\n')
        expect(prompt).toContain('SECOND-TURN-MARK')
        expect(prompt).toContain('THIRD-TURN-MARK')
        expect(prompt).not.toContain('FIRST-TURN-MARK')
      })

      await test.step('APP-AI-CHAT-EMBED-012: a turn whose agent reads a table writes no activity row', async () => {
        await executeQuery(
          `INSERT INTO opening_hours (day, hours) VALUES ('Sunday', '8 am to 1 pm'), ('Monday', 'closed')`
        )
        await ai.seedToolCallResponse(
          'open on Monday',
          [{ name: 'query_opening_hours', arguments: {} }],
          { once: true }
        )
        await ai.seedResponse('closed', 'We are closed on Monday.')
        const before = await executeQuery(
          `SELECT COUNT(*)::int AS count FROM system.ai_activity_logs`
        )
        const turn = await visitorTurn(request, 'bakery-help', {
          message: 'Are you open on Monday?',
        })
        expect(turn.status).toBe(200)
        const toolResults = ((await ai.getLastRequest())?.messages ?? [])
          .filter((message) => message.role === 'tool')
          .map((message) => message.content)
          .join('\n')
        expect(toolResults).toContain('closed')
        const after = await executeQuery(
          `SELECT COUNT(*)::int AS count FROM system.ai_activity_logs`
        )
        expect(Number(after.rows[0]?.count)).toBe(Number(before.rows[0]?.count))
      })

      await test.step('APP-AI-CHAT-EMBED-007: a signed-in session changes neither the answer nor the tools offered', async () => {
        const bare = await visitorTurn(request, 'bakery-help', {
          message: 'Are you open on Sunday?',
        })
        const bareTools = (await ai.getLastRequest())?.tools ?? []
        expect(bareTools.length).toBeGreaterThan(0)
        await createAuthenticatedUser({
          email: 'baker@bakery-shop.example',
          password: 'Bakery123!',
          name: 'Baker',
        })
        const session = (await (await request.get('/api/auth/get-session')).json()) as {
          readonly user?: { readonly email?: string }
        } | null
        expect(session?.user?.email).toBe('baker@bakery-shop.example')
        const signedIn = await visitorTurn(request, 'bakery-help', {
          message: 'Are you open on Sunday?',
        })
        expect(signedIn.status).toBe(bare.status)
        expect(signedIn.body).toEqual(bare.body)
        expect(signedIn.headers['set-cookie']).toBeUndefined()
        expect((await ai.getLastRequest())?.tools ?? []).toEqual(bareTools)
      })

      await test.step("APP-AI-CHAT-EMBED-008: a visitor turn is charged to the agent's stored daily budget, which refuses the next one before the model is asked", async () => {
        const today = new Date().toISOString().slice(0, 10)
        const charged = await executeQuery(
          `SELECT tokens FROM system.ai_agent_daily_usage WHERE agent = 'bakery-help' AND day = $1`,
          [today]
        )
        expect(Number(charged.rows[0]?.tokens)).toBeGreaterThan(0)
        await executeQuery(
          `INSERT INTO system.ai_agent_daily_usage (agent, day, tokens) VALUES ('bakery-help', $1, 200000)
           ON CONFLICT (agent, day) DO UPDATE SET tokens = 200000`,
          [today]
        )
        const asked = (await ai.getChatRequests()).length
        const spent = await visitorTurn(request, 'bakery-help', {
          message: 'Are you open on Sunday?',
        })
        expect(spent.status).toBe(429)
        expect(spent.body['error']).toBe("Daily token budget exhausted for agent 'bakery-help'.")
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })

      await test.step('APP-AI-CHAT-EMBED-010: no AI provider, or a disabled agent, answers as an agent that is not embedded', async () => {
        const answerOf = async (agent: string) => {
          const response = await request.post(`/api/agents/${agent}/embed/chat`, {
            data: { message: 'Are you open on Sunday?' },
          })
          return { status: response.status(), text: await response.text() }
        }
        await startServerWithSchema(bakery(), {
          mode: 'spawn',
          useAi: false,
          env: { SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN },
        })
        expect((await request.get('/agents/bakery-help/embed')).status()).toBe(404)
        const notEmbedded = await answerOf('order-desk')
        expect(notEmbedded.status).toBe(404)
        expect(await answerOf('bakery-help')).toEqual(notEmbedded)
        await startServerWithSchema(bakery({ helpEnabled: false }), {
          mode: 'spawn',
          env: { SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN },
        })
        const launcher = await request.get('/agents/embed.js')
        expect(launcher.status() === 200 ? await launcher.text() : '').not.toContain(
          'Ask the bakery'
        )
        expect((await request.get('/agents/bakery-help/embed')).status()).toBe(404)
        const stillNotEmbedded = await answerOf('order-desk')
        expect(stillNotEmbedded.status).toBe(404)
        expect(await answerOf('bakery-help')).toEqual(stillNotEmbedded)
      })

      await test.step("APP-AI-CHAT-EMBED-014: behind a proxy passing its own Host, the declared BASE_URL origin's turn is answered, its http form and a stranger's are not", async () => {
        // A fresh database: step 008 spent the agent's stored daily budget.
        await startServerWithSchema(bakery(), {
          mode: 'spawn',
          freshDatabase: true,
          env: {
            SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_ORIGIN,
            BASE_URL: 'https://help.bakery.example',
          },
        })
        await ai.seedResponse(
          'croissants left',
          'Yes, a dozen butter croissants are still on the shelf.'
        )
        const turn = Buffer.from(JSON.stringify({ message: 'Any croissants left this afternoon?' }))
        const send = async (headers: Readonly<Record<string, string>>) => {
          const response = await request.post('/api/agents/bakery-help/embed/chat', {
            headers: { 'Content-Type': 'application/json', ...headers },
            data: turn,
          })
          return { status: response.status(), text: await response.text() }
        }
        const notEmbedded = await (
          await request.post('/api/agents/order-desk/embed/chat', {
            headers: { 'Content-Type': 'application/json' },
            data: turn,
          })
        ).text()
        const plainHttp = await send({
          Origin: 'http://help.bakery.example',
          'Sec-Fetch-Site': 'cross-site',
        })
        const stranger = await send({ Origin: STRANGER_ORIGIN, 'Sec-Fetch-Site': 'cross-site' })
        expect(plainHttp).toEqual({ status: 404, text: notEmbedded })
        expect(stranger).toEqual({ status: 404, text: notEmbedded })
        const asked = (await ai.getChatRequests()).length
        const own = await send({
          Origin: 'https://help.bakery.example',
          'Sec-Fetch-Site': 'same-origin',
        })
        expect(own.status).toBe(200)
        expect(own.text).toContain('croissants')
        expect(await ai.getChatRequests()).toHaveLength(asked + 1)
      })
    }
  )
})
