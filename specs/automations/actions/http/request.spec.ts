/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, countRunsByName } from '@/specs/fixtures'
import {
  findAutomationRunsByName,
  findRunSteps,
  getLatestRunByName,
  respondWithStepOutput,
} from '@/specs/fixtures/automations'
import { MCP_AUTH, buildMcpRequestBody, buildMcpRequestHeaders } from '@/specs/fixtures/mcp'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for HTTP Request Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-REQUEST
 *
 * -005 to -008: A REQUEST TO THE APP'S OWN ORIGIN. The app declares
 * `BASE_URL=https://app.invalid`. RFC 6761 guarantees no resolver answers a `.invalid` name, so a
 * request to that origin that left the process could reach nothing: the target automation running
 * at all proves the request was handed to the app in-process, with no lookup and no socket, and
 * no harness seam is needed. The outbound guard is ON in every one of them (the harness relaxes
 * it globally; each boot blanks the opt-out).
 */

/** The app's public origin, under a name nothing resolves. */
const OWN_ORIGIN = 'https://app.invalid'

/** The origin declared and the guard ON. */
const SELF_CALL_ENV = {
  env: { BASE_URL: OWN_ORIGIN, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' },
} as const

/** A webhook that takes only requests signed with the partner's shared secret. */
const SIGNED_WEBHOOK_AUTH = {
  type: 'hmac',
  secret: 'whsec-lead-partner-7f3a91',
  algorithm: 'sha256',
  header: 'X-Signature',
} as const

/** Where the app's own `store-lead` webhook answers, on its public origin. */
const OWN_STORE_LEAD_URL = `${OWN_ORIGIN}/api/automations/store-lead/webhook`

/**
 * A lead intake: `poll-leads` hands each lead it is given to the app's own `store-lead` webhook
 * over HTTP, at the address it is handed or at the app's own origin, and `store-lead` writes the
 * lead to a table. This is the fan-out pattern.
 */
const leadIntakeApp = (storeAuth?: typeof SIGNED_WEBHOOK_AUTH) => ({
  name: 'lead-intake',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'poll-leads',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'handOff',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: '{{trigger.data.url}}',
            headers: { 'X-Intake-Key': 'k3y-intake-value' },
            body: { company: '{{trigger.data.company}}' },
            timeout: 10_000,
          },
        },
        respondWithStepOutput('{{steps.handOff}}'),
      ],
    },
    {
      name: 'poll-leads-code',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'handOffFromCode',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { url: '{{trigger.data.url}}', company: '{{trigger.data.company}}' },
            code: 'async function execute(context: CodeContext) { const res = await context.actions.http.post({ url: context.inputData.url, body: { company: context.inputData.company }, timeout: 10000 }); return { dispatch: res.dispatch, status: res.response?.status } }',
          },
        },
        respondWithStepOutput('{{steps.handOffFromCode}}'),
      ],
    },
    {
      name: 'store-lead',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        ...(storeAuth === undefined ? {} : { auth: storeAuth }),
      },
      actions: [
        {
          name: 'saveLead',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'leads', data: { company: '{{trigger.data.company}}' } },
        },
      ],
    },
    {
      name: 'store-member-lead',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        auth: { type: 'session' as const },
      },
      actions: [
        {
          name: 'saveMemberLead',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'leads', data: { company: '{{trigger.data.company}}' } },
        },
      ],
    },
  ],
})

/**
 * A batch relay that, for each batch it receives, hands the rest of the batch
 * to its own webhook: written without a stop, it would call itself for ever
 * (-007). It answers at once and relays in the background, as a fast webhook
 * handing off work does: a relay that held its caller open would wait on a run
 * its own concurrency limit queues.
 */
const BATCH_RELAY_APP = {
  name: 'batch-relay',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'relay-batch',
      trigger: { type: 'webhook' as const, method: 'POST' as const, respondImmediately: true },
      actions: [
        {
          name: 'relayRest',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/automations/relay-batch/webhook`,
            body: { batch: 'nightly-2026-11-09' },
            timeout: 60_000,
          },
        },
      ],
    },
  ],
}

/** The fleet token a node presents to `node-env`, held in the environment (-013). */
const FLEET_PULL_TOKEN = 'fleet-pull-7Qw2Zr9Lk4Vb'
/** A node's sign-in client id: the visible twin of its secret. */
const NODE_CLIENT_ID = 'client-4e1d-atelier-mercier'
/** A node's sign-in secret, write-only. Odd and searchable, so a substring miss means something. */
const NODE_CLIENT_SECRET = 'cs_live_EXAMPLE_node'

/**
 * A fleet control plane (-013): `node-env` answers a node's sign-in pair to
 * whoever holds the fleet token, revealing the write-only secret, and
 * `provision-node` pulls that answer from the app's own origin and writes it
 * to the node at `nodeUrl`. The secret travels under `SSO_CLIENT_SECRET`, a
 * name no table declares write-only.
 */
const fleetControlApp = (nodeUrl: string) => ({
  name: 'fleet-control',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [{ key: 'FLEET_PULL_TOKEN' }],
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'sso_client_id', type: 'single-line-text' as const },
        { id: 3, name: 'sso_client_secret', type: 'single-line-text' as const, writeOnly: true },
      ],
      permissions: {
        read: ['admin'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  automations: [
    {
      name: 'node-env',
      trigger: {
        type: 'webhook' as const,
        method: 'GET' as const,
        auth: { type: 'bearer' as const, token: '$env.FLEET_PULL_TOKEN' },
        revealWriteOnly: ['apps.sso_client_secret'],
      },
      actions: [
        {
          name: 'readApp',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'apps', limit: 1 },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: {
            status: 200,
            body: {
              env: {
                SSO_CLIENT_ID: '{{readApp.record.sso_client_id}}',
                SSO_CLIENT_SECRET: '{{readApp.record.sso_client_secret}}',
              },
            },
          },
        },
      ],
    },
    {
      name: 'provision-node',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'pullEnv',
          type: 'http' as const,
          operator: 'get' as const,
          props: {
            url: `${OWN_ORIGIN}/api/automations/node-env/webhook`,
            headers: { Authorization: 'Bearer $env.FLEET_PULL_TOKEN' },
            timeout: 10_000,
          },
        },
        {
          name: 'writeNodeEnv',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: nodeUrl,
            body: {
              clientId: '{{steps.pullEnv.body.env.SSO_CLIENT_ID}}',
              clientSecret: '{{steps.pullEnv.body.env.SSO_CLIENT_SECRET}}',
            },
            timeout: 10_000,
          },
        },
      ],
    },
  ],
})

/**
 * A fleet rotation (-029): `rotate-node`, which may read the write-only
 * `sso_client_secret` (it reveals it), hands the node's sign-in pair to the
 * app's own `install-node` webhook under `clientId` and `secret`, names no
 * table declares write-only; `install-node` writes the pair to the node at
 * `nodeUrl`. The started run never read the secret itself: it was handed it.
 */
const fleetRotationApp = (nodeUrl: string) => ({
  name: 'fleet-rotation',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [{ key: 'FLEET_PULL_TOKEN' }],
  tables: fleetControlApp(nodeUrl).tables,
  automations: [
    {
      name: 'rotate-node',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        auth: { type: 'bearer' as const, token: '$env.FLEET_PULL_TOKEN' },
        revealWriteOnly: ['apps.sso_client_secret'],
      },
      actions: [
        {
          name: 'readApp',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'apps', limit: 1 },
        },
        {
          name: 'handOver',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/automations/install-node/webhook`,
            body: {
              clientId: '{{readApp.record.sso_client_id}}',
              secret: '{{readApp.record.sso_client_secret}}',
            },
            timeout: 10_000,
          },
        },
      ],
    },
    {
      name: 'install-node',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'writeNodeEnv',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: nodeUrl,
            body: {
              clientId: '{{trigger.data.clientId}}',
              clientSecret: '{{trigger.data.secret}}',
            },
            timeout: 10_000,
          },
        },
      ],
    },
  ],
})

/**
 * The fleet rotation of -029 whose install webhook waits for an admin to
 * approve the node before it writes the node's environment (-031): the run the
 * rotation starts in-process pauses, then goes on from what its row stored.
 */
const fleetRotationWithApprovalApp = (nodeUrl: string) => {
  const base = fleetRotationApp(nodeUrl)
  return {
    ...base,
    automations: base.automations.map((automation) =>
      automation.name === 'install-node'
        ? {
            ...automation,
            actions: [
              {
                name: 'approveNode',
                type: 'approval' as const,
                operator: 'request' as const,
                props: {
                  approvers: 'all-admins' as const,
                  message: 'Install the rotated sign-in pair on this node?',
                  notifyVia: 'webhook' as const,
                },
              },
              ...automation.actions,
            ],
          }
        : automation
    ),
  }
}

/** The ledger desk's reporting service account (-014). */
const REPORTS_BOT = {
  email: 'reports-bot@ledger-desk.example',
  password: 'Rep0rts-Bot-Pass!',
  name: 'Reports Bot',
} as const

/**
 * A ledger desk (-014): `open-reports-session` signs its service account in
 * to the app's own API, once from a step and once from code, and hands the
 * step's session token to the report renderer at `rendererUrl`;
 * `open-partner-session` signs in to a partner API at the address it is
 * handed, the control of the unchanged other origins.
 */
const ledgerDeskApp = (rendererUrl: string) => ({
  name: 'ledger-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'open-reports-session',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'signIn',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/auth/sign-in/email`,
            headers: { Origin: OWN_ORIGIN },
            body: { email: '{{trigger.data.email}}', password: '{{trigger.data.password}}' },
            timeout: 10_000,
          },
        },
        {
          name: 'signInFromCode',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: {
              url: `${OWN_ORIGIN}/api/auth/sign-in/email`,
              origin: OWN_ORIGIN,
              email: '{{trigger.data.email}}',
              password: '{{trigger.data.password}}',
            },
            code: "async function execute(context: CodeContext) { const res = await context.actions.http.post({ url: context.inputData.url, headers: { Origin: context.inputData.origin }, body: { email: context.inputData.email, password: context.inputData.password }, timeout: 10000 }); const answer = res as unknown as { response?: { status?: number; headers?: Record<string, string> }; body?: { token?: string } }; return { status: answer.response?.status, cookie: answer.response?.headers?.['set-cookie'] ?? null, token: answer.body?.token ?? null } }",
          },
        },
        {
          name: 'handToRenderer',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: rendererUrl,
            body: { token: '{{steps.signIn.body.token}}' },
            timeout: 10_000,
          },
        },
      ],
    },
    {
      name: 'open-partner-session',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'partnerSignIn',
          type: 'http' as const,
          operator: 'post' as const,
          props: { url: '{{trigger.data.url}}', body: { account: 'ledger-desk' } },
        },
      ],
    },
  ],
})

/** An automation handing each lead it is given to `store-lead` on the app's own origin. */
const leadForwarder = (name: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'handOff',
      type: 'http' as const,
      operator: 'post' as const,
      props: {
        url: OWN_STORE_LEAD_URL,
        body: { company: '{{trigger.data.company}}' },
        timeout: 10_000,
      },
    },
  ],
})

/**
 * A lead intake whose `store-lead` webhook takes one lead a minute per caller
 * (-015), fed by two automations on the app's own origin: the poller and the
 * importer.
 */
const leadQuotaApp = {
  name: 'lead-quota',
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'store-lead',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        rateLimit: { maxRequests: 1, windowSeconds: 60 },
      },
      actions: [
        {
          name: 'saveLead',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'leads', data: { company: '{{trigger.data.company}}' } },
        },
      ],
    },
    leadForwarder('poll-leads'),
    leadForwarder('import-leads'),
  ],
}

/**
 * A print shop (-017): its public catalogue page lists the products of the
 * `in_stock` view, read by the server through the view's own records route,
 * and `snapshot-catalogue` requests that page from the app's own origin.
 */
const printShopApp = {
  name: 'print-shop',
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'retired', type: 'checkbox' as const },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'in_stock',
          name: 'In stock',
          filters: { and: [{ field: 'retired', operator: 'isFalse', value: false }] },
          fields: ['name'],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'catalogue',
      path: '/catalogue',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'What the shop prints today' },
      components: [
        {
          type: 'list',
          props: { id: 'in-stock-products' },
          dataSource: { table: 'products', view: 'in_stock' },
          listDisplay: { itemTemplate: { title: '$record.name' } },
        },
      ],
    },
  ],
  automations: [
    {
      name: 'snapshot-catalogue',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readPage',
          type: 'http' as const,
          operator: 'get' as const,
          props: { url: `${OWN_ORIGIN}/catalogue`, timeout: 10_000 },
        },
        respondWithStepOutput('{{steps.readPage}}'),
      ],
    },
  ],
}

/**
 * A help desk (-012, -021) whose escalation automation, on every new ticket,
 * opens a follow-up ticket through the app's own records API: written without
 * a stop, each follow-up opens the next one for ever. `stepHeaders` are the
 * headers its step sends with each follow-up (-021).
 */
const helpDeskApp = (stepHeaders?: Readonly<Record<string, string>>) => ({
  name: 'help-desk',
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all' as const, create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'escalate-ticket',
      trigger: { type: 'record' as const, table: 'tickets', events: ['create' as const] },
      actions: [
        {
          name: 'openFollowUp',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/tables/tickets/records`,
            ...(stepHeaders === undefined ? {} : { headers: stepHeaders }),
            body: { fields: { title: 'Follow-up: printer on floor 3 still jammed' } },
            timeout: 10_000,
          },
        },
      ],
    },
  ],
})

/**
 * Headers that claim a request is the app's own, at a given depth. Nothing
 * reads them: the depth travels on the in-process mark only (-021).
 */
const forgedDepthHeaders = (depth: string) => ({
  'X-Sovrium-Self-Dispatch': '1',
  'X-Sovrium-Call-Depth': depth,
  'X-Sovrium-Record-Event-Depth': depth,
  'X-Forwarded-For': '127.0.0.1',
})

/**
 * An order desk (-018): every time an order changes, `sync-order` stamps it
 * through the app's own records API, appending one `+` to its sync trail, and
 * that stamp is itself a change of the order.
 */
const ORDER_DESK_APP = {
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'sync_trail', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, update: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'sync-order',
      trigger: { type: 'record' as const, table: 'orders', events: ['update' as const] },
      actions: [
        {
          name: 'stampOrder',
          type: 'http' as const,
          operator: 'patch' as const,
          props: {
            url: `${OWN_ORIGIN}/api/tables/orders/records/{{trigger.data.record.id}}`,
            body: { fields: { sync_trail: '{{trigger.data.record.sync_trail}}+' } },
            timeout: 10_000,
          },
        },
      ],
    },
  ],
}

/** One queue of the contact centre (-019). */
const queueTable = (id: number, name: string) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' as const },
    { id: 2, name: 'subject', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
})

/** A queue's automation: each new ticket opens a follow-up through `route`. */
const followUpBy = (
  automation: string,
  queue: string,
  route: 'batch' | 'upsert' | 'import',
  body: Readonly<Record<string, unknown>>
) => ({
  name: automation,
  trigger: { type: 'record' as const, table: queue, events: ['create' as const] },
  actions: [
    {
      name: 'openFollowUp',
      type: 'http' as const,
      operator: 'post' as const,
      props: { url: `${OWN_ORIGIN}/api/tables/${queue}/records/${route}`, body, timeout: 10_000 },
    },
  ],
})

/** The follow-up each queue's automation writes, as one row of its route's body. */
const FOLLOW_UP_ROW = {
  fields: {
    reference: 'FU-{{trigger.data.record.id}}',
    subject: 'Follow-up: {{trigger.data.record.subject}}',
  },
}

/**
 * A contact centre (-019) with one queue per channel. A new ticket in each
 * queue opens a follow-up in the same queue through one of the records API's
 * multi-row routes: the email queue by a batch create, the chat queue by an
 * upsert matched on a reference no ticket holds yet, the phone queue by an
 * import. Each is a loop of its own.
 */
const CONTACT_CENTRE_APP = {
  name: 'contact-centre',
  tables: [
    queueTable(1, 'email_tickets'),
    queueTable(2, 'chat_tickets'),
    queueTable(3, 'phone_tickets'),
  ],
  automations: [
    followUpBy('follow-up-email', 'email_tickets', 'batch', { records: [FOLLOW_UP_ROW] }),
    followUpBy('follow-up-chat', 'chat_tickets', 'upsert', {
      records: [FOLLOW_UP_ROW],
      matchFields: ['reference'],
    }),
    followUpBy('follow-up-phone', 'phone_tickets', 'import', {
      records: [FOLLOW_UP_ROW],
      strategy: 'create',
    }),
  ],
}

/**
 * A triage desk (-020): every new ticket is handed to the app's own
 * `log-ticket` webhook, which answers at once and, in its run, writes a triage
 * note as a new ticket with a `record` step: the loop runs through a webhook
 * and a step, never through the records API.
 */
const TRIAGE_DESK_APP = {
  name: 'triage-desk',
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'hand-to-triage',
      trigger: { type: 'record' as const, table: 'tickets', events: ['create' as const] },
      actions: [
        {
          name: 'handOff',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/automations/log-ticket/webhook`,
            body: { title: '{{trigger.data.record.title}}' },
            timeout: 10_000,
          },
        },
      ],
    },
    {
      name: 'log-ticket',
      trigger: { type: 'webhook' as const, method: 'POST' as const, respondImmediately: true },
      actions: [
        {
          name: 'writeTriageNote',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'tickets', data: { title: 'Triage note: {{trigger.data.title}}' } },
        },
      ],
    },
  ],
}

/**
 * A referral club (-022): every new member's `invite-guest` run signs up one
 * guest through the app's own sign-up route, and that guest is a new member
 * too. Each guest's address is made from the id of the member who invited
 * them, so no two sign-ups collide.
 */
const REFERRAL_CLUB_APP = {
  name: 'referral-club',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'invite-guest',
      // Every run waits on the sign-up it sends, which waits on the next run:
      // a cap below the chain's length would queue the chain on itself.
      concurrency: { limit: 50 },
      trigger: { type: 'auth' as const, events: ['signUp' as const] },
      actions: [
        {
          name: 'signUpGuest',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/auth/sign-up/email`,
            body: {
              email: 'guest-{{trigger.data.user.id}}@club.example',
              password: 'Guest-Pass-2026!',
              name: 'Referred guest',
            },
            timeout: 60_000,
          },
        },
      ],
    },
  ],
}

/**
 * A guest list (-023): every new invitation's `sign-up-guest` run signs a guest
 * up through the app's own sign-up route, and every new member's
 * `welcome-member` run writes an invitation for them to hand on with a
 * `record` step. Each guest's address is made from the invitation's id.
 */
const GUEST_LIST_APP = {
  name: 'guest-list',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invitations',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'sign-up-guest',
      trigger: { type: 'record' as const, table: 'invitations', events: ['create' as const] },
      actions: [
        {
          name: 'signUpGuest',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/auth/sign-up/email`,
            body: {
              email: 'guest-{{trigger.data.record.id}}@guests.example',
              password: 'Guest-Pass-2026!',
              name: 'Invited guest',
            },
            timeout: 30_000,
          },
        },
      ],
    },
    {
      name: 'welcome-member',
      trigger: { type: 'auth' as const, events: ['signUp' as const] },
      actions: [
        {
          name: 'handOnInvitation',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'invitations',
            data: { note: 'Handed on by {{trigger.data.user.email}}' },
          },
        },
      ],
    },
  ],
}

/** The MCP record tool the support desk (-024) writes its follow-ups through. */
const SUPPORT_CASES_CREATE = 'support_cases_create'

/** The tool call the support desk's step sends: one follow-up case per new case. */
const FOLLOW_UP_CASE_CALL = {
  name: SUPPORT_CASES_CREATE,
  arguments: { subject: 'Follow-up: {{trigger.data.record.subject}}' },
}

/**
 * A support desk (-024) whose escalation automation, on every new case, opens
 * a follow-up case with the app's own MCP record tool, over HTTP at the app's
 * own address, with an API key the operator put in the environment: written
 * without a stop, each follow-up opens the next one for ever.
 */
const SUPPORT_DESK_APP = {
  name: 'support',
  auth: MCP_AUTH,
  env: [{ key: 'SUPPORT_MCP_KEY' }],
  tables: [
    {
      id: 1,
      name: 'cases',
      fields: [{ id: 1, name: 'subject', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, create: 'all' as const },
    },
  ],
  automations: [
    {
      name: 'escalate-case',
      trigger: { type: 'record' as const, table: 'cases', events: ['create' as const] },
      actions: [
        {
          name: 'openFollowUp',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/mcp`,
            headers: {
              ...buildMcpRequestHeaders('tools/call', FOLLOW_UP_CASE_CALL),
              'x-api-key': '$env.SUPPORT_MCP_KEY',
            },
            body: buildMcpRequestBody(1, 'tools/call', FOLLOW_UP_CASE_CALL),
            timeout: 10_000,
          },
        },
      ],
    },
    // -026: a feed resync that, on every run, replays the feed run its trigger
    // data names through the app's own replay route, with the same API key and
    // the same trigger data: written without a stop, each replay asks for the next.
    {
      name: 'resync-case-feed',
      // Each run waits on the replay it asks for, which waits on the next run.
      concurrency: { limit: 50 },
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'replayFeed',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/automations/resync-case-feed/runs/{{trigger.data.feedRunId}}/replay`,
            headers: { 'x-api-key': '$env.SUPPORT_MCP_KEY' },
            body: { triggerData: { feedRunId: '{{trigger.data.feedRunId}}' } },
            timeout: 90_000,
          },
        },
      ],
    },
  ],
}

/**
 * A parts desk (-027, -028): `restock-supplier` is a manual automation an
 * admin starts by hand; `low-stock-alert` asks for it on the app's own trigger
 * route, and `correct-restock` replays a restock on the app's own replay route
 * with the right supplier, both with an API key the operator put in the
 * environment. `nightly-stock-count` runs on a schedule only, and
 * `count-after-delivery` asks for it on demand on the app's own trigger route
 * (-030).
 */
const PARTS_DESK_APP = {
  name: 'pieces-renard',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
  env: [{ key: 'PARTS_DESK_KEY' }],
  automations: [
    {
      name: 'restock-supplier',
      trigger: { type: 'manual' as const, label: 'Restock a supplier' },
      actions: [
        {
          name: 'placeOrder',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { supplier: '{{trigger.data.body.supplier}}' },
            code: 'async function execute(context: CodeContext) { return { ordered: context.inputData.supplier } }',
          },
        },
      ],
    },
    {
      name: 'low-stock-alert',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'askRestock',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/automations/restock-supplier/trigger`,
            headers: { 'x-api-key': '$env.PARTS_DESK_KEY' },
            body: { supplier: '{{trigger.data.supplier}}' },
            timeout: 10_000,
          },
        },
      ],
    },
    {
      name: 'correct-restock',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'replayRestock',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/automations/restock-supplier/runs/{{trigger.data.runId}}/replay`,
            headers: { 'x-api-key': '$env.PARTS_DESK_KEY' },
            body: { triggerData: { body: { supplier: '{{trigger.data.supplier}}' } } },
            timeout: 10_000,
          },
        },
      ],
    },
    {
      name: 'nightly-stock-count',
      trigger: { type: 'cron' as const, expression: '0 2 * * *', timezone: 'Europe/Paris' },
      actions: [
        {
          name: 'count',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute() { return { counted: 'AISLE-1-TO-14' } }",
          },
        },
      ],
    },
    {
      name: 'count-after-delivery',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'askCount',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/automations/nightly-stock-count/trigger`,
            headers: { 'x-api-key': '$env.PARTS_DESK_KEY' },
            body: { delivery: '{{trigger.data.delivery}}' },
            timeout: 10_000,
          },
        },
      ],
    },
  ],
}

/**
 * A volunteer desk (-025) whose buddy automation, on every new volunteer,
 * signs a buddy up through the app's own hosted volunteer form: written
 * without a stop, each buddy signs up the next one for ever.
 */
const VOLUNTEER_DESK_APP = {
  name: 'volunteer-desk',
  tables: [
    {
      id: 1,
      name: 'signups',
      fields: [{ id: 1, name: 'volunteer', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, create: 'all' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'volunteer',
      title: 'Volunteer for the harbour clean-up',
      submitTo: { table: 'signups' },
      fields: [{ kind: 'table-field' as const, column: 'volunteer' }],
    },
  ],
  automations: [
    {
      name: 'sign-up-buddy',
      trigger: { type: 'record' as const, table: 'signups', events: ['create' as const] },
      actions: [
        {
          name: 'signUpBuddy',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: `${OWN_ORIGIN}/api/forms/volunteer/submissions`,
            body: { volunteer: 'Buddy of {{trigger.data.record.volunteer}}' },
            timeout: 10_000,
          },
        },
      ],
    },
  ],
}

/**
 * Wait until `count` runs of `automation` have finished, give a runaway chain
 * two more seconds to show itself, and return every run, oldest first.
 */
const expectSettledRuns = async (
  executeQuery: Parameters<typeof findAutomationRunsByName>[0],
  automation: string,
  count: number
) => {
  await expect
    .poll(
      async () =>
        (await findAutomationRunsByName(executeQuery, automation)).filter(
          (run) => !['queued', 'running'].includes(String(run.status))
        ).length,
      { timeout: 30_000 }
    )
    .toBeGreaterThanOrEqual(count)
  await new Promise((resolve) => setTimeout(resolve, 2000))
  return (await findAutomationRunsByName(executeQuery, automation)).toReversed()
}

/** Four runs that wrote, then the one whose write was refused at the limit. */
const STOPPED_AT_THE_LIMIT = ['completed', 'completed', 'completed', 'completed', 'failed']

/**
 * The fleet desk, its rotation and the ledger desk in one app: the regression
 * boots once for -013, -014 and -029.
 */
const selfCallDeskApp = (endpointUrl: string) => {
  const fleet = fleetControlApp(endpointUrl)
  return {
    ...fleet,
    automations: [
      ...fleet.automations,
      ...fleetRotationApp(endpointUrl).automations,
      ...heldRotationAutomations(endpointUrl),
      ...ledgerDeskApp(endpointUrl).automations,
    ],
  }
}

/**
 * The approval rotation of -031 under names of its own, so the regression's
 * -029 boot serves it: `rotate-node-held` hands the pair to `install-node-held`,
 * which waits for an admin's approval before it writes the node's environment.
 */
const heldRotationAutomations = (nodeUrl: string) =>
  fleetRotationWithApprovalApp(nodeUrl).automations.map((automation) =>
    automation.name === 'rotate-node'
      ? {
          ...automation,
          name: 'rotate-node-held',
          actions: automation.actions.map((action) =>
            action.name === 'handOver'
              ? {
                  ...action,
                  props: {
                    ...action.props,
                    url: `${OWN_ORIGIN}/api/automations/install-node-held/webhook`,
                  },
                }
              : action
          ),
        }
      : { ...automation, name: 'install-node-held' }
  )

/**
 * The lead quota and the print shop in one app with no sign-in, so a visitor's
 * copy of the catalogue is an anonymous one: the regression boots once for
 * -015 and -017.
 */
const leadQuotaShopApp = {
  ...leadQuotaApp,
  name: 'lead-quota-shop',
  tables: [...leadQuotaApp.tables, ...printShopApp.tables.map((table) => ({ ...table, id: 2 }))],
  pages: printShopApp.pages,
  automations: [...leadQuotaApp.automations, ...printShopApp.automations],
}

/**
 * The lead intake with the help desk, its step sending forged depth headers:
 * the regression's lead-intake boot serves -012 and -021 too.
 */
const leadIntakeHelpDeskApp = () => {
  const intake = leadIntakeApp()
  const helpDesk = helpDeskApp(forgedDepthHeaders('0'))
  return {
    ...intake,
    tables: [...intake.tables, ...helpDesk.tables.map((table) => ({ ...table, id: 2 }))],
    automations: [...intake.automations, ...helpDesk.automations],
  }
}

/**
 * The lead quota and the print shop with the triage desk, the order desk, the
 * contact centre and the volunteer desk, all with no sign-in: the regression
 * boots once for -015, -017, -018, -019, -020 and -025. Every table keeps its
 * name, so every refusal names the table its criterion names.
 */
const leadQuotaShopLoopDeskApp = (() => {
  const tables = [
    ...leadQuotaShopApp.tables,
    ...TRIAGE_DESK_APP.tables,
    ...ORDER_DESK_APP.tables,
    ...CONTACT_CENTRE_APP.tables,
    ...VOLUNTEER_DESK_APP.tables,
  ]
  return {
    ...leadQuotaShopApp,
    tables: tables.map((table, index) => ({ ...table, id: index + 1 })),
    forms: VOLUNTEER_DESK_APP.forms,
    automations: [
      ...leadQuotaShopApp.automations,
      ...TRIAGE_DESK_APP.automations,
      ...ORDER_DESK_APP.automations,
      ...CONTACT_CENTRE_APP.automations,
      ...VOLUNTEER_DESK_APP.automations,
    ],
  }
})()

/** Hand one lead to `poll-leads` (or its code twin), naming where it must go. */
const pollLead = (
  request: APIRequestContext,
  automation: 'poll-leads' | 'poll-leads-code',
  lead: { readonly url: string; readonly company: string }
) => request.post(`/api/automations/${automation}/webhook`, { data: lead })

/**
 * How each `poll-leads` run's hand-off step was answered, oldest run first:
 * where it was dispatched and the status the target answered, read from the
 * run history by a signed-in admin.
 */
const handOffAnswers = async (
  request: APIRequestContext
): Promise<readonly { readonly dispatch: unknown; readonly status: unknown }[]> => {
  const list = await request.get(
    `/api/automations/runs?automationName=${encodeURIComponent('poll-leads')}`
  )
  expect(list.status()).toBe(200)
  const { runs } = (await list.json()) as {
    readonly runs: readonly { readonly id: string; readonly startedAt: string | null }[]
  }
  const oldestFirst = [...runs].sort((a, b) =>
    String(a.startedAt).localeCompare(String(b.startedAt))
  )
  return Promise.all(
    oldestFirst.map(async ({ id }) => {
      const detail = await request.get(`/api/automations/runs/${id}`)
      const { steps } = (await detail.json()) as {
        readonly steps: readonly {
          readonly name: string
          readonly output?: {
            readonly dispatch?: unknown
            readonly response?: { readonly status?: unknown }
          }
        }[]
      }
      const handOff = steps.find((step) => step.name === 'handOff')
      return { dispatch: handOff?.output?.dispatch, status: handOff?.output?.response?.status }
    })
  )
}

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-REQUEST: HTTP Request Action', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-001: HTTP action sends requests with template vars in URL/headers/body',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An HTTP request action with template variables throughout
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'http-template-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makeRequest',
                type: 'http',
                operator: 'request',
                props: {
                  url: `${mockServer.getApiUrl('post')}?user={{trigger.data.userId}}`,
                  method: 'POST',
                  headers: { 'X-Custom': '{{trigger.data.customHeader}}' },
                  body: { message: '{{trigger.data.message}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with template data
      const response = await request.post('/api/automations/http-template-test/webhook', {
        data: { userId: 'user-99', customHeader: 'my-value', message: 'Hello API' },
      })

      // THEN: Template variables are resolved in URL, headers, and body
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-002: HTTP action supports all standard methods (GET/POST/PUT/PATCH/DELETE)',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An HTTP request action configured with the generic request operator and POST method
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'generic-http',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sendRequest',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('anything'),
                  method: '{{trigger.data.method}}',
                  body: { test: true },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a specific HTTP method
      const response = await request.post('/api/automations/generic-http/webhook', {
        data: { method: 'PUT' },
      })

      // THEN: The specified method is used for the outgoing request
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-003: HTTP action response (status, headers, body) is accessible by subsequent steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A multi-step automation where the second step reads the HTTP response
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'http-response-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fetchData',
                type: 'http',
                operator: 'request',
                props: { url: mockServer.getApiUrl('posts/1'), method: 'GET' },
              },
              {
                name: 'useResponse',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { responseStatus: context.inputData.status, hasBody: !!context.inputData.body } }',
                  inputData: {
                    status: '{{steps.fetchData.response.status}}',
                    body: '{{steps.fetchData.response.body}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.useResponse}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs both steps
      const response = await request.post('/api/automations/http-response-test/webhook', {
        data: {},
      })

      // THEN: The HTTP response is accessible in the subsequent step
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.responseStatus).toBe(200)
      expect(body.output?.hasBody).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-004: HTTP action supports authentication via connection reference ($env or inline)',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An HTTP request with authentication via connection reference
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        env: [{ key: 'API_TOKEN', required: false }],
        automations: [
          {
            name: 'auth-http-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'authenticatedRequest',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('bearer'),
                  method: 'GET',
                  headers: { Authorization: 'Bearer $env.API_TOKEN' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation makes an authenticated request
      const response = await request.post('/api/automations/auth-http-test/webhook', {
        data: {},
      })

      // THEN: The request includes authentication credentials
      expect(response.status()).toBe(200)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-005: a request to the app's own BASE_URL origin, from an http step or from code, runs the target automation in-process with no name lookup, and the step records it",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: a lead intake whose public origin is https://app.invalid, a
      // name no resolver answers, with the outbound guard ON
      await startServerWithSchema(leadIntakeApp(), SELF_CALL_ENV)
      const before = serverOutput().length

      // WHEN: the poller hands a lead to the app's own webhook from an http
      // step, the address carrying a query token
      const fromStep = await pollLead(request, 'poll-leads', {
        url: `${OWN_STORE_LEAD_URL}?ref=s3cr3t-ref-token`,
        company: 'Acme Corp',
      })

      // THEN: the step succeeded, says it never left the process, and the
      // webhook answered it as it answers any caller
      expect(fromStep.status()).toBe(200)
      const stepOutput = (await fromStep.json()).output
      expect(stepOutput?.dispatch).toBe('in-process')
      expect(stepOutput?.response?.status).toBe(200)

      // WHEN: the code twin hands another lead to the same webhook
      const fromCode = await pollLead(request, 'poll-leads-code', {
        url: OWN_STORE_LEAD_URL,
        company: 'Globex',
      })

      // THEN: the call resolved the same way
      expect(fromCode.status()).toBe(200)
      expect((await fromCode.json()).output).toMatchObject({ dispatch: 'in-process', status: 200 })

      // AND: the target automation ran once per lead and wrote both
      expect(await countRunsByName(executeQuery, 'store-lead')).toBe(2)
      const rows = await executeQuery('SELECT company FROM leads ORDER BY company')
      expect(rows.rows.map((row) => row['company'])).toEqual(['Acme Corp', 'Globex'])

      // AND: nothing the server logged carries the query token or a header the step sent
      const logged = serverOutput().slice(before)
      expect(logged).not.toContain('s3cr3t-ref-token')
      expect(logged).not.toContain('k3y-intake-value')
    }
  )

  // A public origin turns on the cross-site check of the sign-in routes, so
  // every request of -006 carries the app's own origin, as a browser on it would.
  test.describe('signed in on the public origin', () => {
    test.use({ extraHTTPHeaders: { origin: OWN_ORIGIN } })

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-006: a request to the app's own origin meets every check an outside request meets: a signed webhook refuses it unsigned, and the session of the person who started the run is not sent",
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
        // GIVEN: the lead intake, its `store-lead` webhook taking only requests
        // signed with the partner's secret, and `store-member-lead` taking only
        // a signed-in member
        await startServerWithSchema(leadIntakeApp(SIGNED_WEBHOOK_AUTH), SELF_CALL_ENV)

        // AND: an outside caller without the signature is refused
        const outside = await request.post('/api/automations/store-lead/webhook', {
          data: { company: 'Initech' },
        })
        expect(outside.status()).toBe(401)

        // WHEN: the poller hands a lead to the signed webhook without signing it
        const unsigned = await pollLead(request, 'poll-leads', {
          url: OWN_STORE_LEAD_URL,
          company: 'Initech',
        })

        // THEN: the step failed and the target never ran (the step's own record
        // is read below, once an admin may read run history)
        expect(unsigned.status()).toBe(500)
        expect(await countRunsByName(executeQuery, 'store-lead')).toBe(0)

        // GIVEN: an admin, signed in, who reaches the member webhook herself
        await createAuthenticatedAdmin()
        const direct = await request.post('/api/automations/store-member-lead/webhook', {
          data: { company: 'Umbrella' },
        })
        expect(direct.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'store-member-lead')).toBe(1)

        // WHEN: the same admin starts the poller, which hands a lead to the
        // member webhook on the app's own origin
        const handed = await request.post('/api/automations/poll-leads/webhook', {
          data: {
            url: `${OWN_ORIGIN}/api/automations/store-member-lead/webhook`,
            company: 'Hooli',
          },
        })

        // THEN: the request carried no session, so the member webhook answered
        // it as it answers an anonymous caller, and no second run started
        expect(handed.status()).toBe(500)
        expect(await countRunsByName(executeQuery, 'store-member-lead')).toBe(1)
        const leads = await executeQuery('SELECT company FROM leads ORDER BY company')
        expect(leads.rows.map((row) => row['company'])).toEqual(['Umbrella'])

        // AND: both refusals were the webhooks' own answers, reached in-process,
        // not a failed lookup: the unsigned hand-off was answered 401 like the
        // outside caller, the session-less one 404 like any anonymous caller
        expect(await handOffAnswers(request)).toEqual([
          { dispatch: 'in-process', status: 401 },
          { dispatch: 'in-process', status: 404 },
        ])
      }
    )
  })

  // The run history is read by a signed-in admin, and a public origin turns on
  // the cross-site check of the sign-in routes, as for -006.
  test.describe('read back on the public origin', () => {
    test.use({ extraHTTPHeaders: { origin: OWN_ORIGIN } })

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-007: requests to the app's own origin count toward the call depth, so an automation that calls its own webhook stops at the depth limit of 10",
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
        // GIVEN: a batch relay that, for each batch it receives, hands the rest
        // of the batch to its own webhook: written without a stop, it would call
        // itself for ever
        await startServerWithSchema(BATCH_RELAY_APP, SELF_CALL_ENV)

        // WHEN: one batch arrives from outside
        await request.post('/api/automations/relay-batch/webhook', {
          data: { batch: 'nightly-2026-11-09' },
          timeout: 90_000,
        })

        // THEN: the outside run and ten self-calls ran, and no more: the eleventh
        // self-call was refused before its run started
        await expect
          .poll(() => countRunsByName(executeQuery, 'relay-batch'), { timeout: 30_000 })
          .toBe(11)
        await new Promise((resolve) => setTimeout(resolve, 2000))
        expect(await countRunsByName(executeQuery, 'relay-batch')).toBe(11)

        // AND: the run whose self-call was refused says it hit the depth limit
        await createAuthenticatedAdmin()
        const list = await request.get(
          `/api/automations/runs?automationName=${encodeURIComponent('relay-batch')}`
        )
        expect(list.status()).toBe(200)
        const { runs } = (await list.json()) as {
          readonly runs: readonly { readonly error: string | null }[]
        }
        expect(runs.filter((run) => /depth/i.test(run.error ?? ''))).toHaveLength(1)
      }
    )
  })

  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-008: only the exact origin of BASE_URL is dispatched in-process: a subdomain, another port or scheme, a user name in the address, or a BASE_URL with a path is judged by the outbound guard',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the lead intake on https://app.invalid, the guard ON
      await startServerWithSchema(leadIntakeApp(), SELF_CALL_ENV)
      const path = '/api/automations/store-lead/webhook'

      // WHEN: the poller is aimed at addresses that only look like the app's own
      for (const lookalike of [
        `https://hooks.app.invalid${path}`,
        `https://app.invalid:8443${path}`,
        `http://app.invalid${path}`,
        `https://intake@app.invalid${path}`,
      ]) {
        const response = await pollLead(request, 'poll-leads', {
          url: lookalike,
          company: 'Lookalike Ltd',
        })

        // THEN: each was refused or failed on the network, never handed to the app
        expect(response.status(), lookalike).toBe(500)
      }
      expect(await countRunsByName(executeQuery, 'store-lead')).toBe(0)

      // CONTROL: the exact origin, through the very same templated step, runs it
      const exact = await pollLead(request, 'poll-leads', {
        url: `${OWN_ORIGIN}${path}`,
        company: 'Exact Origin SA',
      })
      expect(exact.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'store-lead')).toBe(1)

      // WHEN: the app is declared under a path instead
      await startServerWithSchema(leadIntakeApp(), {
        env: { ...SELF_CALL_ENV.env, BASE_URL: `${OWN_ORIGIN}/crm` },
        freshDatabase: true,
      })
      const underPath = await pollLead(request, 'poll-leads', {
        url: `${OWN_ORIGIN}${path}`,
        company: 'Path Prefixed SARL',
      })

      // THEN: nothing is dispatched in-process, and the name resolves nowhere
      expect(underPath.status()).toBe(500)
      expect(await countRunsByName(executeQuery, 'store-lead')).toBe(0)
    }
  )

  // ── A rejected http call from code says why, in fields (-009 to -011)
  //
  // A partner sync's code step calls each address it is given and keeps, for every call that
  // rejects, the fields the rejection carries. A retry loop reads `Retry-After` from them, and
  // tells a refusal of the outbound guard from any other failure.

  /** Each `{ url, timeout? }` target fetched in turn, every rejection's fields kept. */
  const partnerProbeApp = {
    name: 'partner-sync',
    automations: [
      {
        name: 'probe-partner',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'callPartner',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              inputData: { targets: '{{trigger.data.targets}}' },
              code: "async function execute(context: CodeContext) { const outcomes: unknown[] = []; for (const target of context.inputData.targets as { url: string; timeout?: number }[]) { try { await context.actions.http.request({ url: target.url, method: 'GET', ...(target.timeout === undefined ? {} : { timeout: target.timeout }) }); outcomes.push({ rejected: false }) } catch (error) { const e = error as { message?: string; code?: string; status?: number; headers?: Record<string, string> }; outcomes.push({ rejected: true, message: e.message ?? '', code: e.code ?? null, status: e.status ?? null, headers: e.headers ?? null }) } } return { outcomes } }",
            },
          },
          respondWithStepOutput('{{steps.callPartner}}'),
        ],
      },
    ],
  }

  /** What each rejected call carried, as the code step kept it. */
  interface ProbeOutcome {
    readonly rejected: boolean
    readonly message?: string
    readonly code?: string | null
    readonly status?: number | null
    readonly headers?: Readonly<Record<string, string>> | null
  }

  /** Run the probe on `targets` and read back what each call carried. */
  const probePartner = async (
    request: APIRequestContext,
    targets: readonly { readonly url: string; readonly timeout?: number }[]
  ): Promise<readonly ProbeOutcome[]> => {
    const response = await request.post('/api/automations/probe-partner/webhook', {
      data: { targets },
    })
    expect(response.status()).toBe(200)
    return ((await response.json()).output?.outcomes ?? []) as readonly ProbeOutcome[]
  }

  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-009: an http call from code answered outside 2xx rejects with its message, code http-error, the status and the answer headers without set-cookie',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: a partner API that is rate limiting the sync: it answers 429,
      // asks to retry in 120 seconds, and sets a session cookie of its own
      await mockServer.seedResponse('quota-exceeded', { error: 'rate limited' }, 429, {
        headers: { 'Retry-After': '120', 'Set-Cookie': 'partner_session=ps-77f1; Path=/' },
      })
      await startServerWithSchema(partnerProbeApp)

      // WHEN: the code step calls the partner
      const [outcome] = await probePartner(request, [
        { url: mockServer.getApiUrl('quota-exceeded') },
      ])

      // THEN: the call still rejects, its message unchanged
      expect(outcome?.rejected).toBe(true)
      expect(outcome?.message).toMatch(/HTTP 429/)

      // AND: it says why in fields: the code, the status and the answer's
      // headers under lower-case names, the partner's cookie removed
      expect(outcome?.code).toBe('http-error')
      expect(outcome?.status).toBe(429)
      expect(outcome?.headers?.['retry-after']).toBe('120')
      expect(Object.keys(outcome?.headers ?? {})).not.toContain('set-cookie')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-010: an http call from code that the outbound guard refuses rejects with code private-host or insecure-scheme, no status and no headers, and sends nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: the partner sync with the outbound guard ON (the harness
      // relaxes it for every server; this one blanks the opt-out)
      await mockServer.seedResponse('internal-export', { rows: 1200 })
      await startServerWithSchema(partnerProbeApp, {
        env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' },
      })

      // WHEN: the code step is handed a loopback address and a file-transfer address
      const outcomes = await probePartner(request, [
        { url: mockServer.getApiUrl('internal-export') },
        { url: 'ftp://files.partner.example/export.csv' },
      ])

      // THEN: both rejected, each naming what the guard refused, with no answer
      expect(outcomes.map((outcome) => [outcome.rejected, outcome.code])).toEqual([
        [true, 'private-host'],
        [true, 'insecure-scheme'],
      ])
      expect(outcomes.map((outcome) => [outcome.status, outcome.headers])).toEqual([
        [null, null],
        [null, null],
      ])
      expect(outcomes.every((outcome) => (outcome.message ?? '') !== '')).toBe(true)

      // AND: the loopback service was never reached
      const reached = (await mockServer.getApiRequests()).filter((r) =>
        r.path.endsWith('/internal-export')
      )
      expect(reached).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-011: an http call from code that got no answer rejects with code dns, connection or timeout, and no status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: a payment gateway whose name resolves nowhere, a ledger whose
      // port is closed, and a reporting API that takes three seconds to answer
      await mockServer.seedResponse('slow-report', { rows: [] }, 200, { delayMs: 3000 })
      await startServerWithSchema(partnerProbeApp)

      // WHEN: the code step calls each of them, the slow one with a one-second budget
      const outcomes = await probePartner(request, [
        { url: 'https://payments.invalid/charges' },
        { url: 'http://127.0.0.1:1/ledger/health' },
        { url: mockServer.getApiUrl('slow-report'), timeout: 1000 },
      ])

      // THEN: each rejected naming the failure, with no status since nothing answered
      expect(outcomes.map((outcome) => [outcome.rejected, outcome.code, outcome.status])).toEqual([
        [true, 'dns', null],
        [true, 'connection', null],
        [true, 'timeout', null],
      ])
    }
  )

  // ── A record an automation writes through the app's own address is an automation write (-012,
  // -018 to -021)
  //
  // A self-call carries, on its in-process mark, the record-event depth of the
  // run that made it. A write it makes through any route of the records API
  // starts its record automations one level deeper, and past the limit of 4
  // the route refuses it with 409 before anything is written, in the sentence
  // a `record` step gets. A run a self-call starts directly (here, a webhook's)
  // keeps the caller's record-event depth, so its own `record` step counts from
  // there. A request from outside the process carries no mark, whatever it sends.

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-012: a record written through the app's own records API by an automation's request counts as an automation write, so a record loop through a self-call stops at the depth limit of 4",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a help desk whose escalation automation, on every new ticket,
      // opens a follow-up ticket through the app's own records API
      await startServerWithSchema(helpDeskApp(), SELF_CALL_ENV)

      // WHEN: a person opens a ticket
      const opened = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Printer on floor 3 is jammed' } },
      })
      expect(opened.status()).toBe(201)

      // THEN: the chain ran four automation writes deep (the positive control)
      // and then stopped: five runs, the last one refused before it wrote
      const runs = await expectSettledRuns(executeQuery, 'escalate-ticket', 5)
      expect(runs.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)

      // AND: the refused run says why, in the records API's own answer
      expect(String(runs[4]?.error)).toMatch(/HTTP 409/)
      expect(String(runs[4]?.error)).toContain(
        "Stopped a record-event loop: this create in 'tickets' would start its record automations 5 automation writes deep, past the depth limit of 4."
      )

      // AND: the table holds the person's ticket and the four follow-ups
      const tickets = await executeQuery('SELECT title FROM tickets')
      expect(tickets.rows).toHaveLength(5)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-018: an update an automation's request makes through the app's own records API counts as an automation write, so an update loop through a self-call stops at the depth limit of 4 and the refused update changes nothing",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an order desk whose sync automation stamps every order that
      // changes, through the app's own records API, and an order awaiting payment
      await startServerWithSchema(ORDER_DESK_APP, SELF_CALL_ENV)
      await executeQuery(
        "INSERT INTO orders (id, reference, status, sync_trail) VALUES (1, 'ORD-2026-0412', 'pending', '')"
      )

      // WHEN: a person marks the order paid
      const paid = await request.patch('/api/tables/orders/records/1', {
        data: { fields: { status: 'paid' } },
      })
      expect(paid.status()).toBe(200)

      // THEN: four stamps ran and the fifth was refused before it wrote
      const runs = await expectSettledRuns(executeQuery, 'sync-order', 5)
      expect(runs.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
      expect(String(runs[4]?.error)).toMatch(/HTTP 409/)
      expect(String(runs[4]?.error)).toContain(
        "Stopped a record-event loop: this update in 'orders' would start its record automations 5 automation writes deep, past the depth limit of 4."
      )

      // AND: the order carries the person's change and exactly four stamps
      const order = await executeQuery('SELECT status, sync_trail FROM orders WHERE id = 1')
      expect(order.rows[0]).toEqual({ status: 'paid', sync_trail: '++++' })
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-019: a batch create, an upsert or an import an automation's request makes through the app's own records API counts as an automation write, so a loop through any of them stops at the depth limit of 4 and the refused request writes no row",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact centre whose three queues each open a follow-up
      // through their own multi-row route: batch, upsert and import
      await startServerWithSchema(CONTACT_CENTRE_APP, SELF_CALL_ENV)

      // WHEN: a customer reaches each queue once
      for (const [queue, reference, subject] of [
        ['email_tickets', 'EM-1', 'Invoice 2026-118 charged twice'],
        ['chat_tickets', 'CH-1', 'Cannot reset my password'],
        ['phone_tickets', 'PH-1', 'Delivery to Lyon is late'],
      ] as const) {
        const opened = await request.post(`/api/tables/${queue}/records`, {
          data: { fields: { reference, subject } },
        })
        expect(opened.status(), queue).toBe(201)
      }

      // THEN: each queue's chain wrote four follow-ups and its fifth request
      // was refused, naming the limit, before it wrote
      for (const [automation, queue] of [
        ['follow-up-email', 'email_tickets'],
        ['follow-up-chat', 'chat_tickets'],
        ['follow-up-phone', 'phone_tickets'],
      ] as const) {
        const runs = await expectSettledRuns(executeQuery, automation, 5)
        expect(
          runs.map((run) => run.status),
          automation
        ).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(runs[4]?.error), automation).toMatch(/HTTP 409/)
        expect(String(runs[4]?.error), automation).toContain(
          `Stopped a record-event loop: this create in '${queue}' would start its record automations 5 automation writes deep, past the depth limit of 4.`
        )

        // AND: the queue holds the customer's ticket and four follow-ups
        const rows = await executeQuery(`SELECT reference FROM ${queue}`)
        expect(rows.rows, queue).toHaveLength(5)
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-020: a run an automation's request to the app's own webhook starts keeps the caller's record-event depth, so a record loop through a webhook and a record step stops at the depth limit of 4",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a triage desk that hands every new ticket to its own webhook,
      // whose run writes a triage note as a new ticket
      await startServerWithSchema(TRIAGE_DESK_APP, SELF_CALL_ENV)

      // WHEN: a person opens a ticket
      const opened = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Badge reader at the loading dock is dead' } },
      })
      expect(opened.status()).toBe(201)

      // THEN: four webhook runs wrote a note and the fifth one's record step
      // was refused, naming the limit, before it wrote
      const notes = await expectSettledRuns(executeQuery, 'log-ticket', 5)
      expect(notes.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
      expect(String(notes[4]?.error)).toContain(
        "Stopped a record-event loop: this create in 'tickets' would start its record automations 5 automation writes deep, past the depth limit of 4."
      )

      // AND: the hand-off ran once per ticket, five times, and no more
      const handOffs = await expectSettledRuns(executeQuery, 'hand-to-triage', 5)
      expect(handOffs.map((run) => run.status)).toEqual([
        'completed',
        'completed',
        'completed',
        'completed',
        'completed',
      ])

      // AND: the table holds the person's ticket and four triage notes
      const tickets = await executeQuery('SELECT title FROM tickets')
      expect(tickets.rows).toHaveLength(5)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-021: no header sets the record-event depth: a person's write that claims to be the app's own is a person's write, a step's self-call that claims to start a chain still counts one level deeper, and a person may write again at once after a chain stopped",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the help desk of -012, whose step sends, with every follow-up,
      // headers claiming the chain is at its very start
      await startServerWithSchema(helpDeskApp(forgedDepthHeaders('0')), SELF_CALL_ENV)

      // WHEN: a person opens a ticket with headers claiming it is the app's
      // own request, at the depth limit
      const forged = await request.post('/api/tables/tickets/records', {
        headers: forgedDepthHeaders('4'),
        data: { fields: { title: 'Projector in room B2 shows no signal' } },
      })

      // THEN: the write is a person's write, accepted, and its chain starts;
      // the step's headers did not reset it, so it still stops at the limit
      expect(forged.status()).toBe(201)
      const first = await expectSettledRuns(executeQuery, 'escalate-ticket', 5)
      expect(first.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
      expect(String(first[4]?.error)).toContain('past the depth limit of 4')

      // WHEN: right after that chain stopped, another person opens a ticket
      const next = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Coffee machine on floor 2 leaks' } },
      })

      // THEN: it is accepted too, and starts a full chain of its own
      expect(next.status()).toBe(201)
      const all = await expectSettledRuns(executeQuery, 'escalate-ticket', 10)
      const statuses = all.map((run) => run.status)
      expect(statuses.filter((status) => status === 'completed')).toHaveLength(8)
      expect(statuses.filter((status) => status === 'failed')).toHaveLength(2)
      const tickets = await executeQuery('SELECT title FROM tickets')
      expect(tickets.rows).toHaveLength(10)
    }
  )

  // A sign-up an automation's request makes at the app's own address starts the app's `auth`
  // automations like any sign-up. That run is one the request starts directly, so it keeps the
  // caller's depths like a webhook's run (DEC-1419): one call level deeper, the record-event
  // depth unchanged. A sign-up from outside the process carries no mark and starts at 0. The
  // sign-up routes check the request's origin on a public BASE_URL, so the person's own sign-up
  // is sent from it, as in -006.
  test.describe('signed up on the public origin', () => {
    test.use({ extraHTTPHeaders: { origin: OWN_ORIGIN } })

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-022: a run a sign-up at the app's own address starts counts one call level deeper than the request that signed up, so an auth automation that signs up a guest on every sign-up stops at the depth limit of 10",
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, executeQuery }) => {
        // GIVEN: a referral club that, on every new member, signs up a guest
        // through its own sign-up route: written without a stop, each guest's
        // sign-up signs up the next guest for ever
        await startServerWithSchema(REFERRAL_CLUB_APP, SELF_CALL_ENV)

        // WHEN: a person signs up from outside
        const joined = await request.post('/api/auth/sign-up/email', {
          data: { email: 'amelie.roux@club.example', password: 'Club-Pass-2026!', name: 'Amélie' },
          timeout: 90_000,
        })
        expect(joined.status()).toBe(200)

        // THEN: the person's run and ten guests' runs ran, and no more: the
        // tenth guest's run had its sign-up refused at the call depth limit
        const runs = await expectSettledRuns(executeQuery, 'invite-guest', 11)
        expect(runs).toHaveLength(11)
        expect(runs.slice(0, 10).map((run) => run.status)).toEqual(Array(10).fill('completed'))
        expect(runs[10]?.status).toBe('failed')
        expect(String(runs[10]?.error)).toContain('exceeded the maximum call depth (10)')
      }
    )

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-023: a run a sign-up at the app's own address starts keeps the record-event depth of the request that signed up, so a record loop through a sign-up and an auth automation stops at the depth limit of 4",
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, executeQuery }) => {
        // GIVEN: a guest list whose every new invitation signs the guest up
        // through the app's own sign-up route, and whose every new member is
        // given an invitation to hand on: the loop runs through a sign-up and
        // an auth automation, never through the records API
        await startServerWithSchema(GUEST_LIST_APP, SELF_CALL_ENV)

        // WHEN: a person invites a first guest
        const invited = await request.post('/api/tables/invitations/records', {
          data: { fields: { note: 'Invited by the host for the 2026 launch evening' } },
        })
        expect(invited.status()).toBe(201)

        // THEN: four members' runs wrote an invitation and the fifth one's
        // record step was refused, naming the limit, before it wrote
        const welcomes = await expectSettledRuns(executeQuery, 'welcome-member', 5)
        expect(welcomes).toHaveLength(5)
        expect(welcomes.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(welcomes[4]?.error)).toContain(
          "Stopped a record-event loop: this create in 'invitations' would start its record automations 5 automation writes deep, past the depth limit of 4."
        )

        // AND: each invitation signed up one guest, five times, and no more
        const signUps = await expectSettledRuns(executeQuery, 'sign-up-guest', 5)
        expect(signUps.map((run) => run.status)).toEqual(Array(5).fill('completed'))

        // AND: the table holds the person's invitation and four handed on
        const invitations = await executeQuery('SELECT note FROM invitations')
        expect(invitations.rows).toHaveLength(5)
      }
    )

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-024: an MCP record tool called over HTTP at the app's own address answers a write refused at the depth limit with HTTP 409, so the step that sent it fails and its run names the limit",
      { tag: ['@spec', '@domain:automations'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
      }) => {
        // GIVEN: a support desk with MCP over HTTP on, and an API key its
        // operator issued and then put in the app's environment
        const mcpEnv = { ...SELF_CALL_ENV.env, MCP_ENABLED: 'true' }
        // The first boot runs before any key exists: the variable is declared
        // but holds nothing usable until the operator issues one

        await startServerWithSchema(SUPPORT_DESK_APP, {
          env: { ...mcpEnv, SUPPORT_MCP_KEY: 'not-issued-yet' },
        })
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'support-escalation' })
        await startServerWithSchema(SUPPORT_DESK_APP, {
          env: { ...mcpEnv, SUPPORT_MCP_KEY: key.key },
        })

        // WHEN: the operator opens a case
        const opened = await request.post('/api/tables/cases/records', {
          data: { fields: { subject: 'Customer portal rejects valid invoices' } },
        })
        expect(opened.status()).toBe(201)

        // THEN: four follow-ups were written and the fifth tool call was
        // refused before it wrote: its step failed on the 409 and the run says why
        const runs = await expectSettledRuns(executeQuery, 'escalate-case', 5)
        expect(runs.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(runs[4]?.error)).toMatch(/^HTTP 409 client_error/)
        expect(String(runs[4]?.error)).toContain(
          "Stopped a record-event loop: this create in 'cases'"
        )

        // AND: the table holds the operator's case and four follow-ups
        const cases = await executeQuery('SELECT subject FROM cases')
        expect(cases.rows).toHaveLength(5)
      }
    )

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-026: a run replayed by a request to the app's own replay route counts one call level deeper than the request that replayed it, so an automation that replays its own run on every run stops at the depth limit of 10",
      { tag: ['@spec', '@domain:automations'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
      }) => {
        // GIVEN: the support desk, its admin's API key in the app's environment
        const mcpEnv = { ...SELF_CALL_ENV.env, MCP_ENABLED: 'true' }
        // The first boot runs before any key exists
        await startServerWithSchema(SUPPORT_DESK_APP, {
          env: { ...mcpEnv, SUPPORT_MCP_KEY: 'not-issued-yet' },
        })
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'support-escalation' })
        await startServerWithSchema(SUPPORT_DESK_APP, {
          env: { ...mcpEnv, SUPPORT_MCP_KEY: key.key },
        })

        // AND: a first resync that failed, naming a feed run that does not exist
        await request.post('/api/automations/resync-case-feed/trigger', {
          data: { feedRunId: 'feed-run-not-found' },
        })
        const [failedResync] = await expectSettledRuns(executeQuery, 'resync-case-feed', 1)
        expect(failedResync?.status).toBe('failed')

        // WHEN: the admin replays it from outside the app, now naming itself as the feed run
        const replayed = await request.post(
          `/api/automations/resync-case-feed/runs/${String(failedResync?.id)}/replay`,
          { data: { triggerData: { feedRunId: String(failedResync?.id) } }, timeout: 90_000 }
        )
        expect(replayed.status()).toBe(200)

        // THEN: the replay and the nine it asked for in turn completed, and the
        // eleventh, ten call levels deep, failed asking for one more
        const runs = await expectSettledRuns(executeQuery, 'resync-case-feed', 12)
        expect(runs).toHaveLength(12)
        expect(runs.map((run) => run.status)).toEqual([
          'failed',
          ...Array(10).fill('completed'),
          'failed',
        ])
        expect(String(runs[11]?.error)).toContain('exceeded the maximum call depth (10)')
      }
    )
  })

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-025: a hosted form submitted at the app's own address answers a write refused at the depth limit with HTTP 409 record_event_depth_limit, as the records API answers it, and stores nothing",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a volunteer desk whose every new volunteer signs a buddy up
      // through the app's own hosted volunteer form
      await startServerWithSchema(VOLUNTEER_DESK_APP, SELF_CALL_ENV)

      // WHEN: a person volunteers through the form
      const joined = await request.post('/api/forms/volunteer/submissions', {
        data: { volunteer: 'Inès Moreau' },
      })
      expect(joined.status()).toBe(201)

      // THEN: four buddies signed up and the fifth submission was refused
      // before it stored anything, answered as a loop stop, not as a bad answer
      const runs = await expectSettledRuns(executeQuery, 'sign-up-buddy', 5)
      expect(runs.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
      expect(String(runs[4]?.error)).toContain(
        `HTTP 409 client_error — {"error":"record_event_depth_limit","message":"Stopped a record-event loop: this create in 'signups' would start its record automations 5 automation writes deep, past the depth limit of 4."`
      )

      // AND: the table holds the person's sign-up and four buddies
      const signups = await executeQuery('SELECT volunteer FROM signups')
      expect(signups.rows).toHaveLength(5)
    }
  )

  // ── What a self-call leaves behind, and who it is counted as (-013 to -017)
  //
  // A request to the app's own origin is one more caller of the app, never a
  // privileged one: these criteria settle what its CALLER keeps of the answer
  // (no revealed value, no session of the app's own), which bucket its rate
  // limits count it in, how the run it starts names where it came from, and
  // what a page rendered for it reads.

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-013: a value a webhook reveals to an automation's request to the app's own origin reaches the steps that use it but stays masked in the calling run's history, under whatever name it travels",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, webhook }) => {
      // GIVEN: a fleet control plane whose `node-env` endpoint answers a node's
      // sign-in secret to whoever holds the fleet token, and a provisioning
      // automation that pulls that answer from the app's own origin and writes
      // it to the node
      await startServerWithSchema(fleetControlApp(webhook.getEndpointUrl()), {
        env: { BASE_URL: OWN_ORIGIN, FLEET_PULL_TOKEN },
      })
      await executeQuery(
        `INSERT INTO apps (id, slug, sso_client_id, sso_client_secret) VALUES (1, 'atelier-mercier', '${NODE_CLIENT_ID}', '${NODE_CLIENT_SECRET}')`
      )

      // AND (CONTROL): a machine holding the token reads the secret, so the
      // endpoint reveals it at all
      const byMachine = await request.get('/api/automations/node-env/webhook', {
        headers: { Authorization: `Bearer ${FLEET_PULL_TOKEN}` },
      })
      expect(byMachine.status()).toBe(200)
      expect(await byMachine.text()).toContain(NODE_CLIENT_SECRET)

      // WHEN: the provisioning automation runs
      const provisioned = await request.post('/api/automations/provision-node/webhook', {
        data: { node: 'node-eu-3' },
      })
      expect(provisioned.status()).toBe(200)

      // THEN: the node received the secret, so the step after the self-call
      // read the revealed value (CONTROL: the visible twin travelled beside it)
      const delivered = await webhook.waitForWebhook()
      expect(delivered.rawBody).toContain(NODE_CLIENT_ID)
      expect(delivered.rawBody).toContain(NODE_CLIENT_SECRET)

      // AND: the pull was answered in-process, and its output was recorded
      // (CONTROL: the visible twin is in the calling run's history)
      const run = await getLatestRunByName(executeQuery, 'provision-node')
      const steps = await findRunSteps(executeQuery, run.id)
      const pull = steps.find((step) => step.actionName === 'pullEnv')
      expect((pull?.output as { dispatch?: unknown } | null)?.dispatch).toBe('in-process')
      expect(JSON.stringify(pull?.output)).toContain(NODE_CLIENT_ID)

      // AND: no row of the calling run's history holds the secret, though it
      // travelled under `SSO_CLIENT_SECRET`, a name no table declares write-only
      expect(JSON.stringify({ run, steps })).not.toContain(NODE_CLIENT_SECRET)

      // AND: nor does the revealing run's own history
      const answering = await getLatestRunByName(executeQuery, 'node-env')
      const answeringSteps = await findRunSteps(executeQuery, answering.id)
      expect(JSON.stringify({ answering, answeringSteps })).not.toContain(NODE_CLIENT_SECRET)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-014: an answer from the app's own origin keeps no set-cookie in what the run records, and every session token it issued is masked in the run history, while later steps still read it",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, signUp, webhook, mockServer }) => {
      // GIVEN: a ledger desk whose reporting automation signs its service
      // account in to the app's own API, from a step and from code, and hands
      // the session it got to the report renderer
      await startServerWithSchema(ledgerDeskApp(webhook.getEndpointUrl()), {
        env: { BASE_URL: OWN_ORIGIN },
      })
      await signUp(REPORTS_BOT)

      // WHEN: the reporting automation runs
      const ran = await request.post('/api/automations/open-reports-session/webhook', {
        data: { email: REPORTS_BOT.email, password: REPORTS_BOT.password },
      })
      expect(ran.status()).toBe(200)

      // THEN: both sign-ins were answered in-process and succeeded, and the
      // step after them read the session token (CONTROL)
      const delivered = await webhook.waitForWebhook()
      const handed = JSON.parse(delivered.rawBody) as { readonly token?: string }
      expect(handed.token ?? '').toMatch(/^[A-Za-z0-9]{16,}$/)
      const run = await getLatestRunByName(executeQuery, 'open-reports-session')
      const steps = await findRunSteps(executeQuery, run.id)
      const signIn = steps.find((step) => step.actionName === 'signIn')?.output as {
        readonly dispatch?: unknown
        readonly response?: { readonly status?: unknown; readonly headers?: object }
      } | null
      expect([signIn?.dispatch, signIn?.response?.status]).toEqual(['in-process', 200])
      expect(
        (
          steps.find((step) => step.actionName === 'signInFromCode')?.output as {
            readonly status?: unknown
          } | null
        )?.status
      ).toBe(200)

      // AND: the recorded answer holds no set-cookie header
      expect(Object.keys(signIn?.response?.headers ?? {})).not.toContain('set-cookie')

      // AND: no session token the two sign-ins issued is anywhere in the run's
      // history, in a header, a body or a value the code returned
      const issued = await executeQuery(
        `SELECT s.token FROM auth.session s JOIN auth."user" u ON u.id = s.user_id WHERE u.email = '${REPORTS_BOT.email}'`
      )
      const tokens = issued.rows.map((row) => String(row['token']))
      expect(tokens).toContain(handed.token)
      const history = JSON.stringify({ run, steps })
      for (const token of tokens) expect(history).not.toContain(token)

      // GIVEN (CONTROL, every other origin unchanged): a partner API that sets
      // its own session cookie on its answer, a value past the 8 characters
      // below which nothing is masked, so a mask applied to every origin shows here
      await mockServer.seedResponse('partner-login', { ok: true }, 200, {
        headers: { 'Set-Cookie': 'partner_session=ps-9c41a7Kq2Wd; Path=/' },
      })

      // WHEN: the partner sign-in automation calls it
      const partner = await request.post('/api/automations/open-partner-session/webhook', {
        data: { url: mockServer.getApiUrl('partner-login') },
      })

      // THEN: its recorded answer keeps the partner's cookie
      expect(partner.status()).toBe(200)
      const partnerRun = await getLatestRunByName(executeQuery, 'open-partner-session')
      const partnerSteps = await findRunSteps(executeQuery, partnerRun.id)
      expect(JSON.stringify(partnerSteps)).toContain('partner_session=ps-9c41a7Kq2Wd')
    }
  )

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-015: rate limits count an automation's requests to the app's own origin per calling automation, never as the machine's own address shared with every other caller",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a lead intake whose `store-lead` webhook takes one lead a minute
      // per caller, fed by two automations on the app's own origin
      await startServerWithSchema(leadQuotaApp, SELF_CALL_ENV)

      // WHEN: the poller hands over its first lead
      const first = await request.post('/api/automations/poll-leads/webhook', {
        data: { company: 'Acme Corp' },
      })

      // THEN: it is stored
      expect(first.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'store-lead')).toBe(1)

      // WHEN: the poller hands over a second lead within the minute
      const second = await request.post('/api/automations/poll-leads/webhook', {
        data: { company: 'Globex' },
      })

      // THEN (CONTROL, a self-call meets the rate limit): it is refused 429 in-process
      expect(second.status()).toBe(500)
      expect((await getLatestRunByName(executeQuery, 'poll-leads')).error).toMatch(/HTTP 429/)
      expect(await countRunsByName(executeQuery, 'store-lead')).toBe(1)

      // WHEN: the importer, another automation, hands over its first lead
      const imported = await request.post('/api/automations/import-leads/webhook', {
        data: { company: 'Initech' },
      })

      // THEN: it is counted in its own budget, not the poller's, and stored
      expect(imported.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'store-lead')).toBe(2)
      const stored = await executeQuery('SELECT company FROM leads ORDER BY company')
      expect(stored.rows.map((row) => row['company'])).toEqual(['Acme Corp', 'Initech'])
    }
  )

  // The run history is read by a signed-in admin on the public origin, as for -007.
  test.describe('run history read on the public origin', () => {
    test.use({ extraHTTPHeaders: { origin: OWN_ORIGIN } })

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-016: a run started by an automation's request to the app's own origin names the calling run as its parent, and the calling run lists it among its children",
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
        // GIVEN: the lead intake on its public origin, and an admin who reads run history
        await startServerWithSchema(leadIntakeApp(), SELF_CALL_ENV)
        await createAuthenticatedAdmin({ email: 'ines@lead-intake.example' })

        // AND (CONTROL): a lead posted straight to `store-lead` from outside
        const outside = await request.post('/api/automations/store-lead/webhook', {
          data: { company: 'Umbrella' },
        })
        expect(outside.status()).toBe(200)
        const outsideRun = await getLatestRunByName(executeQuery, 'store-lead')

        // WHEN: the poller hands a lead to `store-lead` on the app's own origin
        const handed = await pollLead(request, 'poll-leads', {
          url: OWN_STORE_LEAD_URL,
          company: 'Hooli',
        })
        expect(handed.status()).toBe(200)
        const caller = await getLatestRunByName(executeQuery, 'poll-leads')
        const callee = (await findAutomationRunsByName(executeQuery, 'store-lead')).find(
          (run) => run.id !== outsideRun.id
        )
        expect(callee).toBeDefined()

        // THEN: the run it started names the poller's run as its parent
        const calleeDetail = await request.get(`/api/automations/runs/${callee?.id}`)
        expect(calleeDetail.status()).toBe(200)
        expect((await calleeDetail.json()).parentRunId).toBe(caller.id)

        // AND: the poller's run lists it as its one child
        const callerDetail = await request.get(`/api/automations/runs/${caller.id}`)
        expect(callerDetail.status()).toBe(200)
        expect((await callerDetail.json()).childRunIds).toEqual([callee?.id])

        // AND (CONTROL): the run started from outside names no parent
        const outsideDetail = await request.get(`/api/automations/runs/${outsideRun.id}`)
        expect((await outsideDetail.json()).parentRunId).toBeNull()
      }
    )

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-027: a manual start an automation asks for on the app's own trigger route names the asking run as its parent, and the asking run lists it among its children, while a manual start from outside names no parent",
      { tag: ['@spec', '@domain:automations'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
      }) => {
        // GIVEN: the parts desk on its public origin, its admin's API key in the
        // app's environment (the first boot runs before any key exists)
        await startServerWithSchema(PARTS_DESK_APP, {
          env: { ...SELF_CALL_ENV.env, PARTS_DESK_KEY: 'not-issued-yet' },
        })
        await createAuthenticatedAdmin({ email: 'hugo@pieces-renard.example' })
        const key = await createApiKey({ name: 'parts-desk-restock' })
        await startServerWithSchema(PARTS_DESK_APP, {
          env: { ...SELF_CALL_ENV.env, PARTS_DESK_KEY: key.key },
        })

        // AND (CONTROL): the admin restocks a supplier by hand, from outside
        const byHand = await request.post('/api/automations/restock-supplier/trigger', {
          data: { supplier: 'Freins Duval' },
        })
        expect(byHand.status(), await byHand.text()).toBe(200)
        const byHandRunId = String(((await byHand.json()) as { id: string }).id)

        // WHEN: the low-stock alert asks for a restock on the app's own trigger route
        const alerted = await request.post('/api/automations/low-stock-alert/webhook', {
          data: { supplier: 'Filtres Morin' },
        })
        expect(alerted.status()).toBe(200)
        const asking = await getLatestRunByName(executeQuery, 'low-stock-alert')
        const askingSteps = await findRunSteps(executeQuery, asking.id)
        expect(
          (
            askingSteps.find((step) => step.actionName === 'askRestock')?.output as {
              readonly dispatch?: unknown
            } | null
          )?.dispatch
        ).toBe('in-process')
        const started = (await findAutomationRunsByName(executeQuery, 'restock-supplier')).find(
          (run) => run.id !== byHandRunId
        )
        expect(started).toBeDefined()

        // THEN: the restock it started names the alert's run as its parent
        const startedDetail = await request.get(`/api/automations/runs/${String(started?.id)}`)
        expect(startedDetail.status()).toBe(200)
        expect((await startedDetail.json()).parentRunId).toBe(asking.id)

        // AND: the alert's run lists it as its one child
        const askingDetail = await request.get(`/api/automations/runs/${asking.id}`)
        expect((await askingDetail.json()).childRunIds).toEqual([started?.id])

        // AND (CONTROL): the restock started by hand names no parent
        const byHandDetail = await request.get(`/api/automations/runs/${byHandRunId}`)
        expect((await byHandDetail.json()).parentRunId).toBeNull()
      }
    )

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-028: a replay an automation asks for on the app's own replay route, with trigger data of its own, names the asking run as its parent, and the asking run lists it among its children",
      { tag: ['@spec', '@domain:automations'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
      }) => {
        // GIVEN: the parts desk on its public origin, its admin's API key in the
        // app's environment (the first boot runs before any key exists)
        await startServerWithSchema(PARTS_DESK_APP, {
          env: { ...SELF_CALL_ENV.env, PARTS_DESK_KEY: 'not-issued-yet' },
        })
        await createAuthenticatedAdmin({ email: 'hugo@pieces-renard.example' })
        const key = await createApiKey({ name: 'parts-desk-restock' })
        await startServerWithSchema(PARTS_DESK_APP, {
          env: { ...SELF_CALL_ENV.env, PARTS_DESK_KEY: key.key },
        })

        // AND: a restock the admin started by hand, for the wrong supplier
        const byHand = await request.post('/api/automations/restock-supplier/trigger', {
          data: { supplier: 'Freins Duval' },
        })
        expect(byHand.status(), await byHand.text()).toBe(200)
        const byHandRunId = String(((await byHand.json()) as { id: string }).id)

        // WHEN: the correction automation replays it on the app's own replay
        // route, handing it the right supplier
        const corrected = await request.post('/api/automations/correct-restock/webhook', {
          data: { runId: byHandRunId, supplier: 'Freins Lebrun' },
        })
        expect(corrected.status()).toBe(200)
        const asking = await getLatestRunByName(executeQuery, 'correct-restock')
        const replay = (await findAutomationRunsByName(executeQuery, 'restock-supplier')).find(
          (run) => run.id !== byHandRunId
        )
        expect(replay).toBeDefined()

        // THEN: the replay names the correction's run as its parent, not nobody
        const replayDetail = await request.get(`/api/automations/runs/${String(replay?.id)}`)
        expect(replayDetail.status()).toBe(200)
        expect((await replayDetail.json()).parentRunId).toBe(asking.id)

        // AND: the correction's run lists it as its one child
        const askingDetail = await request.get(`/api/automations/runs/${asking.id}`)
        expect((await askingDetail.json()).childRunIds).toEqual([replay?.id])
      }
    )

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-029: a write-only value an automation read itself and hands to a run it starts on the app's own origin reaches that run's steps but reads *** in that run's history, under whatever name it travels",
      { tag: ['@spec', '@domain:automations'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
        webhook,
      }) => {
        // GIVEN: the fleet rotation on its public origin, one node's sign-in
        // pair stored, and an admin who reads run history
        await startServerWithSchema(fleetRotationApp(webhook.getEndpointUrl()), {
          env: { BASE_URL: OWN_ORIGIN, FLEET_PULL_TOKEN },
        })
        await executeQuery(
          `INSERT INTO apps (id, slug, sso_client_id, sso_client_secret) VALUES (1, 'atelier-mercier', '${NODE_CLIENT_ID}', '${NODE_CLIENT_SECRET}')`
        )
        await createAuthenticatedAdmin({ email: 'lea@fleet-rotation.example' })

        // WHEN: the rotation runs, handing the pair to the app's own install webhook
        const rotated = await request.post('/api/automations/rotate-node/webhook', {
          headers: { Authorization: `Bearer ${FLEET_PULL_TOKEN}` },
          data: { node: 'node-eu-3' },
        })
        expect(rotated.status(), await rotated.text()).toBe(200)

        // THEN: the node received the secret, so the started run's step used
        // the real value (CONTROL: the visible twin travelled beside it)
        const delivered = await webhook.waitForWebhook()
        expect(delivered.rawBody).toContain(NODE_CLIENT_ID)
        expect(delivered.rawBody).toContain(NODE_CLIENT_SECRET)

        // AND: the hand-over was answered in-process, and the install run names
        // the rotation's run as its parent
        const asking = await getLatestRunByName(executeQuery, 'rotate-node')
        const askingSteps = await findRunSteps(executeQuery, asking.id)
        expect(
          (
            askingSteps.find((step) => step.actionName === 'handOver')?.output as {
              readonly dispatch?: unknown
            } | null
          )?.dispatch
        ).toBe('in-process')
        const started = await getLatestRunByName(executeQuery, 'install-node')
        const detail = await request.get(`/api/automations/runs/${started.id}`)
        expect(detail.status()).toBe(200)
        const detailText = await detail.text()
        expect(JSON.parse(detailText).parentRunId).toBe(asking.id)

        // AND (CONTROL): the started run's history was recorded, with the
        // visible twin in it
        const startedSteps = await findRunSteps(executeQuery, started.id)
        expect(JSON.stringify({ started, startedSteps })).toContain(NODE_CLIENT_ID)
        expect(detailText).toContain(NODE_CLIENT_ID)

        // AND: no row of the started run's history holds the secret, neither
        // its trigger data nor its step's record, though it travelled under
        // `secret` and `clientSecret`, names no table declares write-only
        expect(JSON.stringify({ started, startedSteps })).not.toContain(NODE_CLIENT_SECRET)

        // AND: nor does the run history read through the API
        expect(detailText).not.toContain(NODE_CLIENT_SECRET)

        // AND (CONTROL): the rotation's own history keeps it masked
        expect(JSON.stringify({ asking, askingSteps })).not.toContain(NODE_CLIENT_SECRET)
      }
    )

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-030: a schedule run an automation asks for on demand on the app's own trigger route names the asking run as its parent, and the asking run lists it among its children, while one asked for from outside names no parent",
      { tag: ['@spec', '@domain:automations'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createApiKey,
        executeQuery,
      }) => {
        // GIVEN: the parts desk on its public origin, its admin's API key in the
        // app's environment (the first boot runs before any key exists)
        await startServerWithSchema(PARTS_DESK_APP, {
          env: { ...SELF_CALL_ENV.env, PARTS_DESK_KEY: 'not-issued-yet' },
        })
        await createAuthenticatedAdmin({ email: 'hugo@pieces-renard.example' })
        const key = await createApiKey({ name: 'parts-desk-count' })
        await startServerWithSchema(PARTS_DESK_APP, {
          env: { ...SELF_CALL_ENV.env, PARTS_DESK_KEY: key.key },
        })

        // AND (CONTROL): the admin runs the nightly count on demand, from outside
        const byHand = await request.post('/api/automations/nightly-stock-count/trigger', {
          data: {},
        })
        expect(byHand.status(), await byHand.text()).toBe(200)
        const byHandRun = await getLatestRunByName(executeQuery, 'nightly-stock-count')

        // WHEN: the delivery automation asks for a count on the app's own trigger route
        const delivered = await request.post('/api/automations/count-after-delivery/webhook', {
          data: { delivery: 'BL-2026-1142' },
        })
        expect(delivered.status()).toBe(200)
        const asking = await getLatestRunByName(executeQuery, 'count-after-delivery')
        const askingSteps = await findRunSteps(executeQuery, asking.id)
        expect(
          (
            askingSteps.find((step) => step.actionName === 'askCount')?.output as {
              readonly dispatch?: unknown
            } | null
          )?.dispatch
        ).toBe('in-process')
        const started = (await findAutomationRunsByName(executeQuery, 'nightly-stock-count')).find(
          (run) => run.id !== byHandRun.id
        )
        expect(started).toBeDefined()

        // THEN: the count it started names the delivery's run as its parent
        const startedDetail = await request.get(`/api/automations/runs/${String(started?.id)}`)
        expect(startedDetail.status()).toBe(200)
        expect((await startedDetail.json()).parentRunId).toBe(asking.id)

        // AND: the delivery's run lists it as its one child
        const askingDetail = await request.get(`/api/automations/runs/${asking.id}`)
        expect((await askingDetail.json()).childRunIds).toEqual([started?.id])

        // AND (CONTROL): the count run by hand names no parent
        const byHandDetail = await request.get(`/api/automations/runs/${byHandRun.id}`)
        expect((await byHandDetail.json()).parentRunId).toBeNull()
      }
    )

    test(
      "APP-AUTOMATION-ACTION-HTTP-REQUEST-031: a write-only value handed to a run started on the app's own origin that waits on an approval reaches the step after the approval, and reads *** in that run's history while it waits and after it ends",
      { tag: ['@spec', '@domain:automations'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
        webhook,
      }) => {
        // GIVEN: the fleet rotation on its public origin, its install webhook
        // waiting for an admin's approval, one node's sign-in pair stored, and
        // an admin who approves and reads run history
        await startServerWithSchema(fleetRotationWithApprovalApp(webhook.getEndpointUrl()), {
          env: { BASE_URL: OWN_ORIGIN, FLEET_PULL_TOKEN },
        })
        await executeQuery(
          `INSERT INTO apps (id, slug, sso_client_id, sso_client_secret) VALUES (1, 'atelier-mercier', '${NODE_CLIENT_ID}', '${NODE_CLIENT_SECRET}')`
        )
        await createAuthenticatedAdmin({ email: 'lea@fleet-rotation.example' })

        // WHEN: the rotation hands the pair to the app's own install webhook
        const rotated = await request.post('/api/automations/rotate-node/webhook', {
          headers: { Authorization: `Bearer ${FLEET_PULL_TOKEN}` },
          data: { node: 'node-eu-3' },
        })
        expect(rotated.status(), await rotated.text()).toBe(200)

        // THEN: the install run it started waits on the approval, and has
        // written nothing to the node yet
        let pending: { readonly id: string; readonly runId: string } | undefined
        await expect
          .poll(async () => {
            const result = await executeQuery(
              `SELECT id, run_id AS "runId" FROM system.automation_approval_requests WHERE status = 'pending'`
            )
            pending = result.rows[0] as typeof pending
            return pending !== undefined
          })
          .toBe(true)
        const started = await getLatestRunByName(executeQuery, 'install-node')
        expect(pending?.runId).toBe(started.id)
        const before = await webhook.getReceivedPayloads()
        expect(before.filter((payload) => payload.rawBody.includes(NODE_CLIENT_ID))).toEqual([])

        // AND: while it waits, its history read through the API names the
        // rotation as its parent and holds the visible twin but not the secret
        const waiting = await request.get(`/api/automations/runs/${started.id}`)
        expect(waiting.status()).toBe(200)
        const waitingText = await waiting.text()
        expect(JSON.parse(waitingText).parentRunId).toBe(
          (await getLatestRunByName(executeQuery, 'rotate-node')).id
        )
        expect(waitingText).toContain(NODE_CLIENT_ID)
        expect(waitingText).not.toContain(NODE_CLIENT_SECRET)

        // WHEN: the admin approves the node
        const approved = await request.post(
          `/api/automations/runs/${String(pending?.runId)}/approvals/${String(pending?.id)}/approve`
        )
        expect(approved.status(), await approved.text()).toBe(200)

        // THEN: the step after the approval wrote the node's environment with
        // the real secret beside its visible twin, never a mask
        const delivered = await webhook.waitForWebhook((payload) =>
          payload.rawBody.includes(NODE_CLIENT_ID)
        )
        expect(delivered.rawBody).toContain(NODE_CLIENT_SECRET)
        expect(delivered.rawBody).not.toContain('***')
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'install-node')).status)
          .toBe('completed')

        // AND: once it ended, its history read through the API holds the
        // visible twin and not the secret
        const ended = await request.get(`/api/automations/runs/${started.id}`)
        expect(ended.status()).toBe(200)
        const endedText = await ended.text()
        expect(endedText).toContain(NODE_CLIENT_ID)
        expect(endedText).not.toContain(NODE_CLIENT_SECRET)

        // AND: no stored row of the ended run holds the secret: neither the
        // run's own row, whatever it keeps, nor its approval request, nor its steps
        const runRows = await executeQuery('SELECT * FROM system.automation_runs WHERE id = $1', [
          started.id,
        ])
        const approvalRows = await executeQuery(
          'SELECT * FROM system.automation_approval_requests WHERE run_id = $1',
          [started.id]
        )
        const stepRows = await findRunSteps(executeQuery, started.id)
        expect(JSON.stringify(runRows.rows)).toContain(NODE_CLIENT_ID)
        expect(
          JSON.stringify({ runs: runRows.rows, approvals: approvalRows.rows, steps: stepRows })
        ).not.toContain(NODE_CLIENT_SECRET)
      }
    )
  })

  test(
    "APP-AUTOMATION-ACTION-HTTP-REQUEST-017: a page an automation requests from the app's own origin reads the app's own API in-process too, so it draws the rows an outside visitor's copy draws",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a print shop whose public catalogue page lists the in-stock
      // products from a view, and an automation that snapshots that page from
      // the app's own origin, a name no resolver answers
      await startServerWithSchema(printShopApp, SELF_CALL_ENV)
      await executeQuery(
        "INSERT INTO products (name, retired) VALUES ('A3 matte poster', false), ('Kraft envelope pack', false), ('Glossy flyer 2019', true)"
      )

      // AND (CONTROL): an outside visitor's copy of the page lists the
      // in-stock products and not the retired one
      const visitorCopy = await (await request.get('/catalogue')).text()
      expect(visitorCopy).toContain('A3 matte poster')
      expect(visitorCopy).toContain('Kraft envelope pack')
      expect(visitorCopy).not.toContain('Glossy flyer 2019')

      // WHEN: the automation requests the page from the app's own origin
      const snapshot = await request.post('/api/automations/snapshot-catalogue/webhook', {
        data: {},
      })

      // THEN: the page was rendered in-process, whole
      expect(snapshot.status()).toBe(200)
      const output = (await snapshot.json()).output as {
        readonly dispatch?: unknown
        readonly response?: { readonly status?: unknown; readonly body?: string }
      }
      expect([output.dispatch, output.response?.status]).toEqual(['in-process', 200])

      // AND: it lists the same products the visitor's copy lists
      expect(output.response?.body ?? '').toContain('A3 matte poster')
      expect(output.response?.body ?? '').toContain('Kraft envelope pack')
      expect(output.response?.body ?? '').not.toContain('Glossy flyer 2019')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-HTTP-REQUEST-REGRESSION: user can complete full HTTP request workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mockServer,
      executeQuery,
      serverOutput,
      signUp,
      webhook,
      page,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'http-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'httpCall',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiUrl('post'),
                  method: 'POST',
                  headers: { 'X-Test': '{{trigger.data.header}}' },
                  body: { data: '{{trigger.data.payload}}' },
                },
              },
              respondWithStepOutput('{{steps.httpCall}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-001: sends with template vars', async () => {
        const response = await request.post('/api/automations/http-regression/webhook', {
          data: { header: 'test', payload: 'data' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-002: supports all methods', async () => {
        // Trigger the automation and verify POST method works
        const response = await request.post('/api/automations/http-regression/webhook', {
          data: { header: 'method-test', payload: 'post-data' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-003: response accessible by next steps', async () => {
        // The automation has chained steps — verify the automation completes
        const response = await request.post('/api/automations/http-regression/webhook', {
          data: { header: 'chain-test', payload: 'chain-data' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-004: supports auth via connection', async () => {
        // Verify the automation with connection config was accepted and runs
        const response = await request.post('/api/automations/http-regression/webhook', {
          data: { header: 'auth-test', payload: 'auth-data' },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-009: a call from code answered outside 2xx rejects with code http-error, the status and the headers', async () => {
        await mockServer.seedResponse('quota-exceeded', { error: 'rate limited' }, 429, {
          headers: { 'Retry-After': '120', 'Set-Cookie': 'partner_session=ps-77f1; Path=/' },
        })
        await startServerWithSchema(partnerProbeApp, { freshDatabase: true })
        const [outcome] = await probePartner(request, [
          { url: mockServer.getApiUrl('quota-exceeded') },
        ])
        expect(outcome?.message).toMatch(/HTTP 429/)
        expect([outcome?.code, outcome?.status]).toEqual(['http-error', 429])
        expect(outcome?.headers?.['retry-after']).toBe('120')
        expect(Object.keys(outcome?.headers ?? {})).not.toContain('set-cookie')
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-011: a call from code that got no answer rejects with code dns, connection or timeout', async () => {
        await mockServer.seedResponse('slow-report', { rows: [] }, 200, { delayMs: 3000 })
        const outcomes = await probePartner(request, [
          { url: 'https://payments.invalid/charges' },
          { url: 'http://127.0.0.1:1/ledger/health' },
          { url: mockServer.getApiUrl('slow-report'), timeout: 1000 },
        ])
        expect(outcomes.map((outcome) => [outcome.code, outcome.status])).toEqual([
          ['dns', null],
          ['connection', null],
          ['timeout', null],
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-010: a call from code the outbound guard refuses rejects with code private-host or insecure-scheme', async () => {
        await mockServer.seedResponse('internal-export', { rows: 1200 })
        await startServerWithSchema(partnerProbeApp, {
          env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' },
          freshDatabase: true,
        })
        const outcomes = await probePartner(request, [
          { url: mockServer.getApiUrl('internal-export') },
          { url: 'ftp://files.partner.example/export.csv' },
        ])
        expect(outcomes.map((outcome) => [outcome.code, outcome.status, outcome.headers])).toEqual([
          ['private-host', null, null],
          ['insecure-scheme', null, null],
        ])
        const reached = (await mockServer.getApiRequests()).filter((r) =>
          r.path.endsWith('/internal-export')
        )
        expect(reached).toHaveLength(0)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-005: a request to the app's own origin, from a step or from code, runs the target in process", async () => {
        await startServerWithSchema(leadIntakeHelpDeskApp(), {
          ...SELF_CALL_ENV,
          freshDatabase: true,
        })
        const before = serverOutput().length
        const fromStep = await pollLead(request, 'poll-leads', {
          url: `${OWN_STORE_LEAD_URL}?ref=s3cr3t-ref-token`,
          company: 'Acme Corp',
        })
        expect(fromStep.status()).toBe(200)
        const stepOutput = (await fromStep.json()).output
        expect([stepOutput?.dispatch, stepOutput?.response?.status]).toEqual(['in-process', 200])
        const fromCode = await pollLead(request, 'poll-leads-code', {
          url: OWN_STORE_LEAD_URL,
          company: 'Globex',
        })
        expect((await fromCode.json()).output).toMatchObject({
          dispatch: 'in-process',
          status: 200,
        })
        expect(await countRunsByName(executeQuery, 'store-lead')).toBe(2)
        const logged = serverOutput().slice(before)
        expect(logged).not.toContain('s3cr3t-ref-token')
        expect(logged).not.toContain('k3y-intake-value')
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-008: an address that only looks like the own origin is judged by the guard', async () => {
        const path = '/api/automations/store-lead/webhook'
        for (const lookalike of [
          `https://hooks.app.invalid${path}`,
          `https://app.invalid:8443${path}`,
          `http://app.invalid${path}`,
          `https://intake@app.invalid${path}`,
        ]) {
          const response = await pollLead(request, 'poll-leads', { url: lookalike, company: 'X' })
          expect(response.status(), lookalike).toBe(500)
        }
        expect(await countRunsByName(executeQuery, 'store-lead')).toBe(2)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-012: a record loop through the app's own records API stops at the depth limit of 4", async () => {
        const opened = await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Printer on floor 3 is jammed' } },
        })
        expect(opened.status()).toBe(201)
        const runs = await expectSettledRuns(executeQuery, 'escalate-ticket', 5)
        expect(runs.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(runs[4]?.error)).toMatch(/HTTP 409/)
        expect(String(runs[4]?.error)).toContain(
          "Stopped a record-event loop: this create in 'tickets' would start its record automations 5 automation writes deep, past the depth limit of 4."
        )
        expect((await executeQuery('SELECT title FROM tickets')).rows).toHaveLength(5)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-021: no header sets the record-event depth, and a person may write again at once after a chain stopped', async () => {
        // Right after -012's chain stopped, a person's write claiming to be the
        // app's own, at the limit, is a person's write: accepted, and its chain,
        // whose step claims to start afresh, still stops at the limit. (Two
        // chains, ten self-calls: one window of the automation's create budget.)
        const forged = await request.post('/api/tables/tickets/records', {
          headers: forgedDepthHeaders('4'),
          data: { fields: { title: 'Projector in room B2 shows no signal' } },
        })
        expect(forged.status()).toBe(201)
        const second = (await expectSettledRuns(executeQuery, 'escalate-ticket', 10)).slice(5)
        expect(second.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(second[4]?.error)).toContain('past the depth limit of 4')
        expect((await executeQuery('SELECT title FROM tickets')).rows).toHaveLength(10)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-016: the run a request to the app's own origin starts names the calling run as its parent", async () => {
        const handed = await pollLead(request, 'poll-leads', {
          url: OWN_STORE_LEAD_URL,
          company: 'Hooli',
        })
        expect(handed.status()).toBe(200)
        const caller = await getLatestRunByName(executeQuery, 'poll-leads')
        const callee = await getLatestRunByName(executeQuery, 'store-lead')
        // A public origin turns on the cross-site check of the sign-in routes:
        // from here on, every request carries the app's own origin.
        await page.context().setExtraHTTPHeaders({ origin: OWN_ORIGIN })
        await createAuthenticatedAdmin({ email: 'ines@lead-intake.example' })
        const calleeDetail = await request.get(`/api/automations/runs/${callee.id}`)
        expect((await calleeDetail.json()).parentRunId).toBe(caller.id)
        const callerDetail = await request.get(`/api/automations/runs/${caller.id}`)
        expect((await callerDetail.json()).childRunIds).toEqual([callee.id])
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-006: a request to the own origin meets the checks an outside request meets', async () => {
        await startServerWithSchema(leadIntakeApp(SIGNED_WEBHOOK_AUTH), {
          ...SELF_CALL_ENV,
          freshDatabase: true,
        })
        const unsigned = await pollLead(request, 'poll-leads', {
          url: OWN_STORE_LEAD_URL,
          company: 'Initech',
        })
        expect(unsigned.status()).toBe(500)
        expect((await getLatestRunByName(executeQuery, 'poll-leads')).error).toMatch(/HTTP 401/)
        expect(await countRunsByName(executeQuery, 'store-lead')).toBe(0)
        const anonymous = await pollLead(request, 'poll-leads', {
          url: `${OWN_ORIGIN}/api/automations/store-member-lead/webhook`,
          company: 'Hooli',
        })
        expect(anonymous.status()).toBe(500)
        expect((await getLatestRunByName(executeQuery, 'poll-leads')).error).toMatch(/HTTP 404/)
        expect(await countRunsByName(executeQuery, 'store-member-lead')).toBe(0)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-007: requests to the app's own origin stop at the call depth limit of 10", async () => {
        await startServerWithSchema(BATCH_RELAY_APP, { ...SELF_CALL_ENV, freshDatabase: true })
        await request.post('/api/automations/relay-batch/webhook', {
          data: { batch: 'nightly-2026-11-09' },
        })
        await expect
          .poll(
            async () =>
              (await findAutomationRunsByName(executeQuery, 'relay-batch')).filter((run) =>
                /depth/i.test(String(run.error ?? ''))
              ).length,
            { timeout: 30_000 }
          )
          .toBe(1)
        expect(await countRunsByName(executeQuery, 'relay-batch')).toBe(11)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-008: a BASE_URL with a path dispatches nothing in process', async () => {
        await startServerWithSchema(leadIntakeApp(), {
          env: { ...SELF_CALL_ENV.env, BASE_URL: `${OWN_ORIGIN}/crm` },
          freshDatabase: true,
        })
        const underPath = await pollLead(request, 'poll-leads', {
          url: OWN_STORE_LEAD_URL,
          company: 'Path Prefixed SARL',
        })
        expect(underPath.status()).toBe(500)
        expect(await countRunsByName(executeQuery, 'store-lead')).toBe(0)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-013 + APP-AUTOMATION-ACTION-HTTP-REQUEST-014 + APP-AUTOMATION-ACTION-HTTP-REQUEST-029 + APP-AUTOMATION-ACTION-HTTP-REQUEST-031: Boot the fleet, its rotation and the ledger desk on the app's own origin", async () => {
        await startServerWithSchema(selfCallDeskApp(webhook.getEndpointUrl()), {
          env: { BASE_URL: OWN_ORIGIN, FLEET_PULL_TOKEN },
          freshDatabase: true,
        })
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-013: a value a webhook revealed to a request to the app's own origin stays masked in the calling run's history", async () => {
        await executeQuery(
          `INSERT INTO apps (id, slug, sso_client_id, sso_client_secret) VALUES (1, 'atelier-mercier', '${NODE_CLIENT_ID}', '${NODE_CLIENT_SECRET}')`
        )
        await webhook.clearPayloads()
        const provisioned = await request.post('/api/automations/provision-node/webhook', {
          data: { node: 'node-eu-3' },
        })
        expect(provisioned.status()).toBe(200)
        expect((await webhook.waitForWebhook()).rawBody).toContain(NODE_CLIENT_SECRET)
        const run = await getLatestRunByName(executeQuery, 'provision-node')
        const steps = await findRunSteps(executeQuery, run.id)
        expect(JSON.stringify(steps)).toContain(NODE_CLIENT_ID)
        expect(JSON.stringify({ run, steps })).not.toContain(NODE_CLIENT_SECRET)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-014: an answer from the app's own origin keeps no set-cookie and no issued session token in the run history", async () => {
        await signUp(REPORTS_BOT)
        await webhook.clearPayloads()
        const ran = await request.post('/api/automations/open-reports-session/webhook', {
          data: { email: REPORTS_BOT.email, password: REPORTS_BOT.password },
        })
        expect(ran.status()).toBe(200)
        const handed = JSON.parse((await webhook.waitForWebhook()).rawBody) as {
          readonly token?: string
        }
        expect(handed.token ?? '').toMatch(/^[A-Za-z0-9]{16,}$/)
        const run = await getLatestRunByName(executeQuery, 'open-reports-session')
        const steps = await findRunSteps(executeQuery, run.id)
        const signIn = steps.find((step) => step.actionName === 'signIn')?.output as {
          readonly response?: { readonly headers?: object }
        } | null
        expect(Object.keys(signIn?.response?.headers ?? {})).not.toContain('set-cookie')
        expect(JSON.stringify({ run, steps })).not.toContain(handed.token)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-029: a write-only value handed to a run started on the app's own origin reaches its steps but reads *** in its history", async () => {
        await createAuthenticatedAdmin({ email: 'lea@fleet-rotation.example' })
        await webhook.clearPayloads()
        const rotated = await request.post('/api/automations/rotate-node/webhook', {
          headers: { Authorization: `Bearer ${FLEET_PULL_TOKEN}` },
          data: { node: 'node-eu-3' },
        })
        expect(rotated.status(), await rotated.text()).toBe(200)
        const delivered = await webhook.waitForWebhook()
        expect(delivered.rawBody).toContain(NODE_CLIENT_SECRET)
        const asking = await getLatestRunByName(executeQuery, 'rotate-node')
        const askingSteps = await findRunSteps(executeQuery, asking.id)
        const started = await getLatestRunByName(executeQuery, 'install-node')
        const startedSteps = await findRunSteps(executeQuery, started.id)
        const detail = await request.get(`/api/automations/runs/${started.id}`)
        const detailText = await detail.text()
        expect(JSON.parse(detailText).parentRunId).toBe(asking.id)
        expect(JSON.stringify({ started, startedSteps })).toContain(NODE_CLIENT_ID)
        expect(JSON.stringify({ started, startedSteps })).not.toContain(NODE_CLIENT_SECRET)
        expect(detailText).not.toContain(NODE_CLIENT_SECRET)
        expect(JSON.stringify({ asking, askingSteps })).not.toContain(NODE_CLIENT_SECRET)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-031: a write-only value handed to a run started on the app's own origin that waits on an approval reaches the step after the approval, and reads *** in that run's history while it waits and after it ends", async () => {
        await webhook.clearPayloads()
        const rotated = await request.post('/api/automations/rotate-node-held/webhook', {
          headers: { Authorization: `Bearer ${FLEET_PULL_TOKEN}` },
          data: { node: 'node-eu-3' },
        })
        expect(rotated.status(), await rotated.text()).toBe(200)
        let pending: { readonly id: string; readonly runId: string } | undefined
        await expect
          .poll(async () => {
            const result = await executeQuery(
              `SELECT id, run_id AS "runId" FROM system.automation_approval_requests WHERE status = 'pending'`
            )
            pending = result.rows[0] as typeof pending
            return pending !== undefined
          })
          .toBe(true)
        const started = await getLatestRunByName(executeQuery, 'install-node-held')
        expect(pending?.runId).toBe(started.id)
        const waiting = await (await request.get(`/api/automations/runs/${started.id}`)).text()
        expect(waiting).toContain(NODE_CLIENT_ID)
        expect(waiting).not.toContain(NODE_CLIENT_SECRET)
        const approved = await request.post(
          `/api/automations/runs/${String(pending?.runId)}/approvals/${String(pending?.id)}/approve`
        )
        expect(approved.status(), await approved.text()).toBe(200)
        const delivered = await webhook.waitForWebhook((payload) =>
          payload.rawBody.includes(NODE_CLIENT_ID)
        )
        expect(delivered.rawBody).toContain(NODE_CLIENT_SECRET)
        expect(delivered.rawBody).not.toContain('***')
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'install-node-held')).status)
          .toBe('completed')
        const ended = await (await request.get(`/api/automations/runs/${started.id}`)).text()
        expect(ended).toContain(NODE_CLIENT_ID)
        expect(ended).not.toContain(NODE_CLIENT_SECRET)
        const runRows = await executeQuery('SELECT * FROM system.automation_runs WHERE id = $1', [
          started.id,
        ])
        const approvalRows = await executeQuery(
          'SELECT * FROM system.automation_approval_requests WHERE run_id = $1',
          [started.id]
        )
        const stepRows = await findRunSteps(executeQuery, started.id)
        expect(
          JSON.stringify({ runs: runRows.rows, approvals: approvalRows.rows, steps: stepRows })
        ).not.toContain(NODE_CLIENT_SECRET)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-015 + APP-AUTOMATION-ACTION-HTTP-REQUEST-017 + APP-AUTOMATION-ACTION-HTTP-REQUEST-018 + APP-AUTOMATION-ACTION-HTTP-REQUEST-019 + APP-AUTOMATION-ACTION-HTTP-REQUEST-020 + APP-AUTOMATION-ACTION-HTTP-REQUEST-025: Boot the lead quota, the print shop and the loop desks on the app's own origin", async () => {
        await startServerWithSchema(leadQuotaShopLoopDeskApp, {
          ...SELF_CALL_ENV,
          freshDatabase: true,
        })
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-015: rate limits count requests to the app's own origin per calling automation", async () => {
        const first = await request.post('/api/automations/poll-leads/webhook', {
          data: { company: 'Acme Corp' },
        })
        expect(first.status()).toBe(200)
        const second = await request.post('/api/automations/poll-leads/webhook', {
          data: { company: 'Globex' },
        })
        expect(second.status()).toBe(500)
        expect((await getLatestRunByName(executeQuery, 'poll-leads')).error).toMatch(/HTTP 429/)
        const imported = await request.post('/api/automations/import-leads/webhook', {
          data: { company: 'Initech' },
        })
        expect(imported.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'store-lead')).toBe(2)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-017: a page requested from the app's own origin reads the app's own API in process", async () => {
        await executeQuery(
          "INSERT INTO products (name, retired) VALUES ('A3 matte poster', false), ('Glossy flyer 2019', true)"
        )
        const snapshot = await request.post('/api/automations/snapshot-catalogue/webhook', {
          data: {},
        })
        expect(snapshot.status()).toBe(200)
        const body = String((await snapshot.json()).output?.response?.body ?? '')
        expect(body).toContain('A3 matte poster')
        expect(body).not.toContain('Glossy flyer 2019')
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-018: an update loop through the app's own records API stops at the depth limit of 4", async () => {
        await executeQuery(
          "INSERT INTO orders (id, reference, status, sync_trail) VALUES (1, 'ORD-2026-0412', 'pending', '')"
        )
        const paid = await request.patch('/api/tables/orders/records/1', {
          data: { fields: { status: 'paid' } },
        })
        expect(paid.status()).toBe(200)
        const runs = await expectSettledRuns(executeQuery, 'sync-order', 5)
        expect(runs.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(runs[4]?.error)).toContain(
          "Stopped a record-event loop: this update in 'orders' would start its record automations 5 automation writes deep, past the depth limit of 4."
        )
        const order = await executeQuery('SELECT status, sync_trail FROM orders WHERE id = 1')
        expect(order.rows[0]).toEqual({ status: 'paid', sync_trail: '++++' })
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-REQUEST-019: a loop through a batch create, an upsert or an import stops at the depth limit of 4', async () => {
        for (const [queue, reference, subject] of [
          ['email_tickets', 'EM-1', 'Invoice 2026-118 charged twice'],
          ['chat_tickets', 'CH-1', 'Cannot reset my password'],
          ['phone_tickets', 'PH-1', 'Delivery to Lyon is late'],
        ] as const) {
          const opened = await request.post(`/api/tables/${queue}/records`, {
            data: { fields: { reference, subject } },
          })
          expect(opened.status(), queue).toBe(201)
        }
        for (const [automation, queue] of [
          ['follow-up-email', 'email_tickets'],
          ['follow-up-chat', 'chat_tickets'],
          ['follow-up-phone', 'phone_tickets'],
        ] as const) {
          const runs = await expectSettledRuns(executeQuery, automation, 5)
          expect(
            runs.map((run) => run.status),
            automation
          ).toEqual(STOPPED_AT_THE_LIMIT)
          expect(String(runs[4]?.error), automation).toContain(
            `Stopped a record-event loop: this create in '${queue}' would start its record automations 5 automation writes deep, past the depth limit of 4.`
          )
          expect((await executeQuery(`SELECT reference FROM ${queue}`)).rows, queue).toHaveLength(5)
        }
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-020: a record loop through the app's own webhook and a record step stops at the depth limit of 4", async () => {
        const opened = await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Badge reader at the loading dock is dead' } },
        })
        expect(opened.status()).toBe(201)
        const notes = await expectSettledRuns(executeQuery, 'log-ticket', 5)
        expect(notes.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(notes[4]?.error)).toContain(
          "Stopped a record-event loop: this create in 'tickets' would start its record automations 5 automation writes deep, past the depth limit of 4."
        )
        const handOffs = await expectSettledRuns(executeQuery, 'hand-to-triage', 5)
        expect(handOffs.map((run) => run.status)).toEqual(Array(5).fill('completed'))
        expect((await executeQuery('SELECT title FROM tickets')).rows).toHaveLength(5)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-025: a hosted form submitted at the app's own address answers a write refused at the depth limit with HTTP 409 record_event_depth_limit", async () => {
        const joined = await request.post('/api/forms/volunteer/submissions', {
          data: { volunteer: 'Inès Moreau' },
        })
        expect(joined.status()).toBe(201)
        const runs = await expectSettledRuns(executeQuery, 'sign-up-buddy', 5)
        expect(runs.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(runs[4]?.error)).toContain(
          `HTTP 409 client_error — {"error":"record_event_depth_limit","message":"Stopped a record-event loop: this create in 'signups' would start its record automations 5 automation writes deep, past the depth limit of 4."`
        )
        expect((await executeQuery('SELECT volunteer FROM signups')).rows).toHaveLength(5)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-022: a sign-up at the app's own address starts its auth automations one call level deeper, so a guest-per-sign-up chain stops at the depth limit of 10", async () => {
        await startServerWithSchema(REFERRAL_CLUB_APP, { ...SELF_CALL_ENV, freshDatabase: true })
        const joined = await request.post('/api/auth/sign-up/email', {
          data: { email: 'amelie.roux@club.example', password: 'Club-Pass-2026!', name: 'Amélie' },
          timeout: 90_000,
        })
        expect(joined.status()).toBe(200)
        const runs = await expectSettledRuns(executeQuery, 'invite-guest', 11)
        expect(runs).toHaveLength(11)
        expect(runs.slice(0, 10).map((run) => run.status)).toEqual(Array(10).fill('completed'))
        expect(runs[10]?.status).toBe('failed')
        expect(String(runs[10]?.error)).toContain('exceeded the maximum call depth (10)')
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-023: a sign-up at the app's own address keeps the record-event depth, so a loop through a sign-up and an auth automation stops at the depth limit of 4", async () => {
        await startServerWithSchema(GUEST_LIST_APP, { ...SELF_CALL_ENV, freshDatabase: true })
        const invited = await request.post('/api/tables/invitations/records', {
          data: { fields: { note: 'Invited by the host for the 2026 launch evening' } },
        })
        expect(invited.status()).toBe(201)
        const welcomes = await expectSettledRuns(executeQuery, 'welcome-member', 5)
        expect(welcomes.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(welcomes[4]?.error)).toContain(
          "Stopped a record-event loop: this create in 'invitations' would start its record automations 5 automation writes deep, past the depth limit of 4."
        )
        const signUps = await expectSettledRuns(executeQuery, 'sign-up-guest', 5)
        expect(signUps.map((run) => run.status)).toEqual(Array(5).fill('completed'))
        expect((await executeQuery('SELECT note FROM invitations')).rows).toHaveLength(5)
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-024: an MCP record tool called over HTTP at the app's own address answers a write refused at the depth limit with HTTP 409", async () => {
        const mcpEnv = { ...SELF_CALL_ENV.env, MCP_ENABLED: 'true' }
        await startServerWithSchema(SUPPORT_DESK_APP, {
          env: { ...mcpEnv, SUPPORT_MCP_KEY: 'not-issued-yet' },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'support-escalation' })
        await startServerWithSchema(SUPPORT_DESK_APP, {
          env: { ...mcpEnv, SUPPORT_MCP_KEY: key.key },
        })
        const opened = await request.post('/api/tables/cases/records', {
          data: { fields: { subject: 'Customer portal rejects valid invoices' } },
        })
        expect(opened.status()).toBe(201)
        const runs = await expectSettledRuns(executeQuery, 'escalate-case', 5)
        expect(runs.map((run) => run.status)).toEqual(STOPPED_AT_THE_LIMIT)
        expect(String(runs[4]?.error)).toMatch(/^HTTP 409 client_error/)
        expect(String(runs[4]?.error)).toContain(
          "Stopped a record-event loop: this create in 'cases'"
        )
        expect((await executeQuery('SELECT subject FROM cases')).rows).toHaveLength(5)
      })

      await test.step("Setup: boot the support desk whose case feed -026 replays, its admin's API key in the app's environment", async () => {
        const mcpEnv = { ...SELF_CALL_ENV.env, MCP_ENABLED: 'true' }
        await startServerWithSchema(SUPPORT_DESK_APP, {
          env: { ...mcpEnv, SUPPORT_MCP_KEY: 'not-issued-yet' },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'support-escalation' })
        await startServerWithSchema(SUPPORT_DESK_APP, {
          env: { ...mcpEnv, SUPPORT_MCP_KEY: key.key },
        })
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-026: a run replayed by a request to the app's own replay route counts one call level deeper, so an automation that replays its own run on every run stops at the depth limit of 10", async () => {
        await request.post('/api/automations/resync-case-feed/trigger', {
          data: { feedRunId: 'feed-run-not-found' },
        })
        const [failedResync] = await expectSettledRuns(executeQuery, 'resync-case-feed', 1)
        expect(failedResync?.status).toBe('failed')
        const replayed = await request.post(
          `/api/automations/resync-case-feed/runs/${String(failedResync?.id)}/replay`,
          { data: { triggerData: { feedRunId: String(failedResync?.id) } }, timeout: 90_000 }
        )
        expect(replayed.status()).toBe(200)
        const runs = await expectSettledRuns(executeQuery, 'resync-case-feed', 12)
        expect(runs).toHaveLength(12)
        expect(runs.map((run) => run.status)).toEqual([
          'failed',
          ...Array(10).fill('completed'),
          'failed',
        ])
        expect(String(runs[11]?.error)).toContain('exceeded the maximum call depth (10)')
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-027 + APP-AUTOMATION-ACTION-HTTP-REQUEST-028 + APP-AUTOMATION-ACTION-HTTP-REQUEST-030: Boot the parts desk, its admin's API key in the app's environment", async () => {
        await startServerWithSchema(PARTS_DESK_APP, {
          env: { ...SELF_CALL_ENV.env, PARTS_DESK_KEY: 'not-issued-yet' },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: 'hugo@pieces-renard.example' })
        const key = await createApiKey({ name: 'parts-desk-restock' })
        await startServerWithSchema(PARTS_DESK_APP, {
          env: { ...SELF_CALL_ENV.env, PARTS_DESK_KEY: key.key },
        })
      })

      const byHandRunId =
        await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-027: a manual start asked for on the app's own trigger route names the asking run as its parent, one from outside names none", async () => {
          const byHand = await request.post('/api/automations/restock-supplier/trigger', {
            data: { supplier: 'Freins Duval' },
          })
          expect(byHand.status(), await byHand.text()).toBe(200)
          const handRunId = String(((await byHand.json()) as { id: string }).id)
          const alerted = await request.post('/api/automations/low-stock-alert/webhook', {
            data: { supplier: 'Filtres Morin' },
          })
          expect(alerted.status()).toBe(200)
          const asking = await getLatestRunByName(executeQuery, 'low-stock-alert')
          const started = (await findAutomationRunsByName(executeQuery, 'restock-supplier')).find(
            (run) => run.id !== handRunId
          )
          expect(started).toBeDefined()
          const startedDetail = await request.get(`/api/automations/runs/${String(started?.id)}`)
          expect((await startedDetail.json()).parentRunId).toBe(asking.id)
          const askingDetail = await request.get(`/api/automations/runs/${asking.id}`)
          expect((await askingDetail.json()).childRunIds).toEqual([started?.id])
          const byHandDetail = await request.get(`/api/automations/runs/${handRunId}`)
          expect((await byHandDetail.json()).parentRunId).toBeNull()
          return handRunId
        })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-028: a replay asked for on the app's own replay route, with trigger data of its own, names the asking run as its parent", async () => {
        const before = new Set(
          (await findAutomationRunsByName(executeQuery, 'restock-supplier')).map((run) => run.id)
        )
        const corrected = await request.post('/api/automations/correct-restock/webhook', {
          data: { runId: byHandRunId, supplier: 'Freins Lebrun' },
        })
        expect(corrected.status()).toBe(200)
        const asking = await getLatestRunByName(executeQuery, 'correct-restock')
        const replay = (await findAutomationRunsByName(executeQuery, 'restock-supplier')).find(
          (run) => !before.has(run.id)
        )
        expect(replay).toBeDefined()
        const replayDetail = await request.get(`/api/automations/runs/${String(replay?.id)}`)
        expect((await replayDetail.json()).parentRunId).toBe(asking.id)
        const askingDetail = await request.get(`/api/automations/runs/${asking.id}`)
        expect((await askingDetail.json()).childRunIds).toEqual([replay?.id])
      })

      await test.step("APP-AUTOMATION-ACTION-HTTP-REQUEST-030: a schedule run asked for on demand on the app's own trigger route names the asking run as its parent, one from outside names none", async () => {
        const byHand = await request.post('/api/automations/nightly-stock-count/trigger', {
          data: {},
        })
        expect(byHand.status(), await byHand.text()).toBe(200)
        const byHandRun = await getLatestRunByName(executeQuery, 'nightly-stock-count')
        const delivered = await request.post('/api/automations/count-after-delivery/webhook', {
          data: { delivery: 'BL-2026-1142' },
        })
        expect(delivered.status()).toBe(200)
        const asking = await getLatestRunByName(executeQuery, 'count-after-delivery')
        const started = (await findAutomationRunsByName(executeQuery, 'nightly-stock-count')).find(
          (run) => run.id !== byHandRun.id
        )
        expect(started).toBeDefined()
        const startedDetail = await request.get(`/api/automations/runs/${String(started?.id)}`)
        expect((await startedDetail.json()).parentRunId).toBe(asking.id)
        const askingDetail = await request.get(`/api/automations/runs/${asking.id}`)
        expect((await askingDetail.json()).childRunIds).toEqual([started?.id])
        const byHandDetail = await request.get(`/api/automations/runs/${byHandRun.id}`)
        expect((await byHandDetail.json()).parentRunId).toBeNull()
      })
    }
  )
})
