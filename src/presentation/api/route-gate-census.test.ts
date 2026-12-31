/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Route-gate census: every API route either refuses an anonymous caller or is
 * on a reviewed list of routes that are anonymous by design.
 *
 * WHY BEHAVIOURAL, NOT STRUCTURAL
 * -------------------------------
 * Most `/api/*` prefixes mount the EXTRACT-ONLY `authMiddleware` (it attaches a
 * session when one is presented and never refuses) and leave the decision to
 * the handler, so that 401, 403 and 404 stay distinguishable per spec. A census
 * that read middleware identities would have to trust every handler's private
 * gate.
 *
 * So the census does not ask "which middleware is mounted?"; it composes the
 * real `/api/*` chain from a representative config, sends every registered
 * route an anonymous request for every declared entity its path can name, and
 * requires a refusal — 401, 403, 404 or 405. Anything else means the request
 * got past every gate, and is either on {@link ANONYMOUS_BY_DESIGN} with a
 * written reason, or a finding.
 *
 * THE DOMAIN CONTEXT IS DELIBERATELY ALMOST EMPTY
 * -----------------------------------------------
 * The chain runs with a domain context holding ONE stub (the automation pause
 * list, which the manual-trigger program reads before it checks the trigger
 * type). Any other database-backed service a handler reaches for is missing,
 * so the handler fails with a 500 — and a 500 for an anonymous request is a
 * finding: it means the request reached the data layer before anything
 * refused it. A gate that needs a NEW service before it can refuse belongs in
 * that stub, with a line saying why. The 500 is not the only sign: the error
 * sanitizer answers 404 for any message saying "not found", and Effect's own
 * message for a missing service is "Service not found: …", so each probe runs
 * alone with the server log captured and a probe whose log names a missing
 * service or the SQL layer is a finding whatever its status.
 *
 * SCOPE AND LIMITS
 * ----------------
 * - Covers `createApiRoutes` (the whole `/api/*` chain, including its
 *   `/forms/*` and custom form paths, and the function endpoints at `/fn/*`,
 *   probed at each declared path and at one no function declares) plus the
 *   single-route setups that are mounted beside it: bootstrap claim, short
 *   links, design-system shares, the OAuth consent page, the form runtime
 *   script. The other mounts have their own specs.
 * - Anonymous callers only. A member reaching an admin route is the job of
 *   the admin-plane specs, not of this census.
 * - A route whose path names no declared entity is probed with a placeholder,
 *   so a "not found" there is weaker evidence than a refusal of a real one.
 *   The representative config declares one of each kind that has a
 *   per-entity gate, and that list should grow with the surface.
 *
 * THE NO-AUTH CHAIN (second `describe`)
 * -------------------------------------
 * An app that declares no `auth` block has no sign-in, so a visitor holds
 * exactly the operations a table opens with `all` (`anonymousGrant`). There
 * the census probes every `/api/tables/:tableId/*` route against three tables
 * — one that opens nothing, one `read: all`, one `create: all` — and an
 * unknown one, and requires that a closed table or operation answers EXACTLY
 * as the unknown table does, without touching the data layer.
 *
 * Status codes alone cannot prove that: the error sanitizer reports any error
 * whose message says "not found" as a 404 with the unknown-table body, and
 * Effect's own message for a service missing from the context is "Service not
 * found: …". With the near-empty domain context, a handler that ADMITTED the
 * visitor and then reached for a repository therefore answers byte-for-byte
 * like a refusal. So each no-auth probe runs alone, with the server log
 * captured, and "reached the data layer" is read off that log (a missing
 * service, a SQL error) as well as off a 2xx or 5xx status. A canary pins the
 * detector: the readable table's record list must be seen reaching data.
 */

import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { Context, Effect, Schema } from 'effect'
import { Hono } from 'hono'
import { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import { LinkRepository } from '@/application/ports/repositories/links/link-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { EmailLinkTokens } from '@/application/ports/services/email-link-tokens'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { SigningSessionSeal } from '@/application/ports/services/signing-session-seal'
import { AppSchema, type App } from '@/domain/models/app'
import { resetRateLimitersForTests } from '@/infrastructure/process/sliding-window-limiter'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { setupDesignSystemShareRoutes } from '@/presentation/api/admin/design-system-share-reader-routes'
import { setupOauthConsentRoutes } from '@/presentation/api/auth/oauth-consent-routes'
import { setupOrganizationChangedAssetRoutes } from '@/presentation/api/auth/organization-changed-asset-routes'
import { createApiRoutes } from '@/presentation/api/compose-api-routes'
import { setupFormRuntimeAssetRoutes } from '@/presentation/api/forms/form-runtime-asset-routes'
import { setupLinkRoutes } from '@/presentation/api/links/routes'
import { authMiddleware, requireAuth } from '@/presentation/api/middleware/auth'
import { setupBootstrapRoutes } from '@/presentation/api/server/bootstrap-routes'
import { FORM_RUNTIME_ASSET_PATH } from '@/presentation/render/forms/form-runtime-asset'
import { ORGANIZATION_CHANGED_ASSET_PATH } from '@/presentation/render/scripts/organization-changed-asset'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

const NOOP_ACTION = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return {} }' },
} as const

/** Automation names, one per trigger type the entry points must tell apart. */
const AUTOMATIONS = {
  signedWebhook: 'signed-hook',
  openWebhook: 'open-hook',
  cron: 'nightly',
  record: 'on-create',
  manualAdmin: 'admin-only',
  manualDefault: 'default-manual',
  signedFunction: 'signed-quote',
  openFunction: 'open-quote',
  emailRelay: 'support-inbox',
} as const

/** The paths the two function endpoints are served at, under `/fn`. */
const FUNCTION_PATHS = { signed: 'signed-quote', open: 'open-quote' } as const

const FORMS = { public: 'contact', signedIn: 'staff-only' } as const

/**
 * An address question with suggestions, on both forms, so the suggestions
 * route is probed past its form lookup: without one it answers the 404 of a
 * form that asks no address, whatever its gate does.
 */
const SUGGESTING_ADDRESS = {
  kind: 'standalone',
  name: 'site_address',
  inputType: 'address',
  label: 'Site address',
  address: { autocomplete: true },
} as const

/**
 * One of each entity a route can name, under an app with auth, SCIM and
 * analytics on — so every conditionally-mounted family is mounted.
 */
const REPRESENTATIVE_CONFIG = {
  name: 'route-census',
  env: [
    { key: 'SCIM_TOKEN', required: true },
    { key: 'HOOK_TOKEN', required: true },
  ],
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    scim: { token: '$env.SCIM_TOKEN' },
    organizations: {},
  },
  analytics: true,
  tables: [{ id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] }],
  buckets: [{ name: 'private-files' }],
  forms: [
    {
      id: 1,
      name: FORMS.public,
      title: 'Contact',
      path: '/contact-us',
      access: { require: 'all' },
      submitTo: { table: 'tasks' },
      fields: [{ kind: 'table-field', column: 'title' }, SUGGESTING_ADDRESS],
    },
    {
      id: 2,
      name: FORMS.signedIn,
      title: 'Staff',
      path: '/staff-form',
      access: { require: 'authenticated' },
      submitTo: { table: 'tasks' },
      fields: [{ kind: 'table-field', column: 'title' }, SUGGESTING_ADDRESS],
    },
  ],
  automations: [
    {
      name: AUTOMATIONS.signedWebhook,
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: { type: 'bearer', token: '$env.HOOK_TOKEN' },
      },
      actions: [NOOP_ACTION],
    },
    {
      name: AUTOMATIONS.openWebhook,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [NOOP_ACTION],
    },
    {
      // A function endpoint (`/fn/<path>`): a webhook trigger declaring `path`.
      name: AUTOMATIONS.signedFunction,
      trigger: {
        type: 'webhook',
        method: 'POST',
        path: FUNCTION_PATHS.signed,
        auth: { type: 'bearer', token: '$env.HOOK_TOKEN' },
      },
      actions: [NOOP_ACTION],
    },
    {
      name: AUTOMATIONS.openFunction,
      trigger: {
        type: 'webhook',
        method: 'POST',
        path: FUNCTION_PATHS.open,
        auth: { type: 'public' },
      },
      actions: [NOOP_ACTION],
    },
    {
      name: AUTOMATIONS.cron,
      trigger: { type: 'cron', expression: '0 3 * * *' },
      actions: [NOOP_ACTION],
    },
    {
      name: AUTOMATIONS.record,
      trigger: { type: 'record', table: 'tasks', events: ['create'] },
      actions: [NOOP_ACTION],
    },
    {
      name: AUTOMATIONS.manualAdmin,
      trigger: { type: 'manual', requiredRole: 'admin' },
      actions: [NOOP_ACTION],
    },
    {
      name: AUTOMATIONS.manualDefault,
      trigger: { type: 'manual' },
      actions: [NOOP_ACTION],
    },
    {
      // The email relay: a probe carries no bearer, so it is the relay's one 404.
      name: AUTOMATIONS.emailRelay,
      trigger: { type: 'email', source: { type: 'relay', token: '$env.HOOK_TOKEN' } },
      actions: [NOOP_ACTION],
    },
  ],
  agents: [
    {
      name: 'helper',
      role: 'member',
      systemPrompt: 'Help.',
      tools: { tables: ['tasks'], actions: ['record.read'] },
    },
    {
      // Embedded, so the widget's launcher, page and turn route are mounted
      // (with EMBED_ENV below) and probed like every other route. No table
      // tools: an embedded agent may only reach tables everyone reads.
      name: 'concierge',
      role: 'member',
      systemPrompt: 'Help visitors.',
      embed: { enabled: true },
    },
  ],
  pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: 'Home' }] }],
}

/**
 * The process environment the embedded agent's routes need to exist at all:
 * an origin the operator allows to frame the widget (without one nothing is
 * mounted), and an AI provider (without one every embedded name answers 404,
 * which would read as a refusal of a route that is in fact open), and a
 * geocoder (without one the address suggestions route answers 404 for every
 * form, the same blind refusal). No probe sends a typed text, so the geocoder
 * is never asked. Set for the census `describe` only, and restored after it.
 */
const EMBED_ENV: Readonly<Record<string, string>> = {
  SOVRIUM_AGENT_EMBED_ORIGINS: 'https://partner.example',
  AI_PROVIDER: 'ollama',
  GEOCODER_URL: 'https://geocoder.example/search',
}

/**
 * Concrete anonymous requests that may get past every gate, each with the
 * reason it is anonymous by design. Keyed by `METHOD /concrete/path` — a
 * concrete probe, not a route pattern — so that, for instance, the open
 * webhook may run anonymously while the signed one next to it must still
 * refuse.
 *
 * Adding an entry is a security review, not a test fix: the reason has to say
 * what authorises the request when no session does.
 */
const ANONYMOUS_BY_DESIGN: ReadonlyMap<string, string> = new Map([
  ['GET /api/health', 'liveness probe for load balancers; reports no app data'],
  [
    'GET /__sovrium/eco/low-data-opt-out',
    'sets the visitor’s own low-data preference cookie and redirects',
  ],
  ['POST /api/analytics/collect', 'page-view beacon sent by anonymous visitors'],
  ['POST /api/analytics/click', 'link-click beacon sent by anonymous visitors'],
  [
    `POST /api/automations/${AUTOMATIONS.openWebhook}/webhook`,
    'inbound webhook the config declares with no auth block; the operator chose an open endpoint',
  ],
  [
    `POST /fn/${FUNCTION_PATHS.open}`,
    'function endpoint the config declares with `auth: { type: public }`; the operator chose an open endpoint (its bearer-signed sibling must still refuse)',
  ],
  [
    'GET /api/buckets/private-files/signed',
    'signed-URL read: authorised by the signature in the query, not a session (400 without one)',
  ],
  [
    'PUT /api/buckets/private-files/signed',
    'signed-URL upload: authorised by the signature in the query, not a session (400 without one)',
  ],
  [`GET /forms/${FORMS.public}`, 'form whose access rule is `all`'],
  [
    `GET /forms/${FORMS.public}/qr.svg`,
    'QR code of the address of the form whose access rule is `all`',
  ],
  [
    'GET /forms/embed.js',
    'the form-embedding launcher: a static script naming no form, no record and no visitor',
  ],
  [`GET /contact-us`, 'custom path of the form whose access rule is `all`'],
  [`POST /api/forms/${FORMS.public}/submissions`, 'submission to the form whose access is `all`'],
  [
    `POST /api/forms/${FORMS.public}/draft/reset`,
    'clears the caller’s own draft cookie for a public form; touches no stored data',
  ],
  [
    `GET /api/forms/${FORMS.public}/address-suggestions`,
    'address suggestions for a question of the form whose access is `all`: the same form gate as its submission ' +
      '(the signed-in form refuses), 30 lookups a minute per address per form, and only the typed text, the form’s ' +
      'language and countries reach the operator’s geocoder (400 without a text)',
  ],
  [
    `POST /api/forms/${FORMS.signedIn}/draft/reset`,
    'clears the caller’s own draft cookie; touches no stored data',
  ],
  [
    'GET /api/command-search',
    'palette search; results are filtered by the caller’s page access, so anonymous sees public pages only',
  ],
  [
    'POST /api/reads',
    'batched record reads; each read is sent through the app as its GET, so every table gate judges it as it judges the GET',
  ],
  [
    'GET /api/search/pages',
    'page search; filtered by the caller’s page access, so anonymous sees public pages only',
  ],
  [
    'GET /api/search/records',
    'grouped records search; each table is read through the records list as the caller, so a visitor gets only the tables open to everyone, and a hidden table answers as an unknown one',
  ],
  [
    'POST /api/admin/bootstrap/claim',
    'first-admin claim; authorised by the one-time bootstrap token, refused once an admin exists',
  ],
  [
    'GET /auth/first-account',
    'the page that posts the first-admin claim; carries no token and reads nothing but whether the claim is open (404 once it is not)',
  ],
  ['GET /s/design-system/1', 'design-system share; authorised by the unguessable share token'],
  [
    `GET ${FORM_RUNTIME_ASSET_PATH}`,
    'the form runtime script: engine code, the same bytes for every caller, nothing read from the request',
  ],
  [
    `GET ${ORGANIZATION_CHANGED_ASSET_PATH}`,
    'the module a page of organisations loads once refused: engine code, the same bytes for every caller, nothing read from the request',
  ],
  [
    'GET /api/email/unsubscribe',
    'unsubscribe confirmation page; authorised by the sealed token in the query (404 without one)',
  ],
  [
    'POST /api/email/unsubscribe',
    'one-click unsubscribe (RFC 8058); authorised by the sealed token in the query (404 without one)',
  ],
  [
    'GET /api/email/open/1',
    'open pixel; the same GIF for every token, and only a sealed token counts an open',
  ],
  [
    'GET /oauth/consent',
    'consent screen; a signed-out visitor is redirected to /login before any client lookup',
  ],
  [
    'GET /agents/embed.js',
    'the agent-widget launcher: engine code listing the embedded agents by title and widget address, nothing per visitor',
  ],
  [
    'GET /agents/concierge/embed',
    'the widget page of an agent the config embeds; framed only by the operator’s SOVRIUM_AGENT_EMBED_ORIGINS',
  ],
  [
    'POST /api/agents/concierge/embed/chat',
    'a visitor turn to an agent the config embeds for visitors who are not signed in: no session by design, ' +
      'refused (404) from another site, rate-limited per address (AI_ANON_RATE_LIMIT), body capped at 512 KiB ' +
      'and each text at AI_CHAT_MAX_MESSAGE_LENGTH (embed-routes.ts), and charged to the agent’s daily budget',
  ],
])

/** What an anonymous request to a gated route may receive. */
const REFUSALS: ReadonlySet<number> = new Set([401, 403, 404, 405])

/** Every value a path parameter is probed with, keyed by what the path is about. */
const valuesFor = (path: string, param: string): readonly string[] => {
  if (path.startsWith('/api/automations/') && param === 'name') return Object.values(AUTOMATIONS)
  if (path.startsWith('/api/admin/automations/') && param === 'name') {
    return Object.values(AUTOMATIONS)
  }
  if ((path.includes('/forms/') && param === 'name') || param === 'formName') {
    return Object.values(FORMS)
  }
  if (path.includes('/agents/') && param === 'name') return ['helper', 'concierge']
  if (param === 'bucketName') return ['private-files']
  return ['1']
}

/** Expand a Hono route pattern into every concrete path the census probes. */
const concretePaths = (pattern: string): readonly string[] => {
  const segments = pattern.split('/').map((segment): readonly string[] => {
    // `/fn/*` is probed at each declared function path, and at one no function declares.
    if (segment === '*') {
      return pattern === '/fn/*' ? [...Object.values(FUNCTION_PATHS), 'x'] : ['x']
    }
    const match = /^:([A-Za-z]+)(\{.*\})?$/.exec(segment)
    return match?.[1] !== undefined ? valuesFor(pattern, match[1]) : [segment]
  })
  return segments
    .reduce<readonly string[]>(
      (prefixes, options) => prefixes.flatMap((prefix) => options.map((o) => `${prefix}/${o}`)),
      ['']
    )
    .map((path) => path.replace(/^\/\//, '/'))
}

/** A body that gets past body validation, so the probe reaches the gate. */
const requestInit = (method: string, path: string): RequestInit => {
  if (method === 'GET' || method === 'HEAD') return { method }
  if (method === 'POST' && /^\/api\/buckets\/[^/]+\/files$/.test(path)) {
    const form = new FormData()
    form.append('file', new File(['census'], 'census.txt', { type: 'text/plain' }))
    return { method, body: form }
  }
  return { method, body: '{}', headers: { 'content-type': 'application/json' } }
}

/** A Better Auth stand-in that never resolves a session. */
const anonymousAuth = {
  api: { getSession: async (): Promise<null> => null },
  handler: async (): Promise<Response> => new Response(null, { status: 404 }),
}

/** The fiber bridge's promise runner, which the census never reaches. */
const refuseUserCode = (): Promise<never> =>
  Promise.reject(new Error('the census never runs user code'))

/**
 * The domain services a gate may legitimately need BEFORE it refuses.
 * Everything else is absent on purpose; see the module doc.
 */
const gateServices = Context.make(AutomationPauseRepository, {
  // The manual and cron trigger programs read the pause list first.
  listPausedNames: Effect.succeed(new Set<string>()),
  listPauses: Effect.succeed([]),
  pause: () => Effect.die('the census never pauses'),
  resume: () => Effect.die('the census never resumes'),
}).pipe(
  // The email link routes' gate IS the token check: a probe's token opens to nothing.
  Context.add(EmailLinkTokens, {
    sealUnsubscribe: () => 'census',
    openUnsubscribe: () => undefined,
    sealOpen: () => 'census',
    openOpen: () => undefined,
    sealApprovalDecision: () => 'census',
    openApprovalDecision: () => undefined,
    sealAccessRequestDecision: () => 'census',
    openAccessRequestDecision: () => undefined,
  }),
  // The signing roads' gate IS the session cookie: a probe carries none, so it opens to nothing.
  Context.add(SigningSessionSeal, {
    seal: () => Effect.die('the census never opens a signing session'),
    open: () => Effect.undefined,
  }),
  // The manual trigger runs its program, refusals included, on a fiber the
  // bridge tracks, so it may answer 202 once the request budget runs out. The
  // bridge only tracks: the program it is handed refuses as it did inline.
  Context.add(AutomationFiberBridge, {
    promiseRunner: () => refuseUserCode,
    trackBackground: (_kind, program) => program,
  }),
  // A short link's gate IS its slug: `/l/:token` reads the stored row (or its
  // overlay) off the request before deciding, and a probe's slug names nothing.
  // Only the lookup is answered; any write the route reached would die.
  Context.add(LinkRepository, {
    findBySlug: () => Effect.void,
  } as unknown as LinkRepository['Service'])
) as unknown as DomainContext

/**
 * What the server log says when a handler went past every gate and reached
 * for data: a service absent from the census context, or the SQL layer.
 */
const DATA_LAYER_TRACE = /Service not found|SQLiteError|SQLITE_|no such table|PostgresError/

/** Capture everything the server logs while one probe runs. */
const captureLog = (): { readonly text: () => string; readonly restore: () => void } => {
  const chunks: string[] = []
  const push = (...args: readonly unknown[]): void => {
    chunks.push(args.map((arg) => (arg instanceof Error ? arg.stack : String(arg))).join(' '))
  }
  const spies = [
    spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      push(chunk)
      return true
    }),
    spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      push(chunk)
      return true
    }),
    ...(['error', 'warn', 'log', 'info', 'debug'] as const).map((level) =>
      spyOn(console, level).mockImplementation(push)
    ),
  ]
  return { text: () => chunks.join('\n'), restore: () => spies.forEach((spy) => spy.mockRestore()) }
}

interface Probe {
  readonly route: string
  readonly request: string
  readonly status: number
  /**
   * The server log of this probe named a missing service or the SQL layer: the
   * handler went past every gate and reached for data, whatever status the
   * error sanitizer then turned that into (a "Service not found" reads as 404).
   */
  readonly reachedData: boolean
}

/**
 * Send every registered route its anonymous probes, one at a time, so the
 * captured log belongs to exactly one request (see the no-auth chain below for
 * why a status alone cannot tell a refusal from a handler that died on a
 * missing service). The limiter is reset before each probe: every probe shares
 * one address, and a 429 would otherwise read as a non-refusal.
 */
const probeAll = async (hono: Hono): Promise<readonly Probe[]> => {
  const routes = [
    ...new Map(
      hono.routes
        .filter((route) => route.method !== 'ALL')
        .map((route) => [`${route.method} ${route.path}`, route] as const)
    ).values(),
  ]
  const probes = routes.flatMap((route) =>
    concretePaths(route.path).map((path) => ({ route, path }))
  )
  return probes.reduce<Promise<readonly Probe[]>>(async (previous, { route, path }) => {
    const done = await previous
    resetRateLimitersForTests()
    const log = captureLog()
    try {
      const response = await hono.request(path, requestInit(route.method, path))
      await response.body?.cancel()
      return [
        ...done,
        {
          route: `${route.method} ${route.path}`,
          request: `${route.method} ${path}`,
          status: response.status,
          reachedData: DATA_LAYER_TRACE.test(log.text()),
        },
      ]
    } finally {
      log.restore()
    }
  }, Promise.resolve([]))
}

interface CensusVerdict {
  /** Probes that got past every gate and are not anonymous by design. */
  readonly unguarded: readonly string[]
  /** Allowlist entries no probe produced — a renamed or removed route. */
  readonly stale: readonly string[]
}

const census = (
  probes: readonly Probe[],
  allowlist: ReadonlyMap<string, string>
): CensusVerdict => ({
  unguarded: probes
    .filter(
      (probe) => (!REFUSALS.has(probe.status) || probe.reachedData) && !allowlist.has(probe.request)
    )
    .map(
      (probe) =>
        `${probe.request} -> ${probe.status}${probe.reachedData ? ', reached the data layer' : ''} (route ${probe.route})`
    ),
  stale: [...allowlist.keys()].filter((key) => !probes.some((probe) => probe.request === key)),
})

/** The representative app; `requestEnv`, when given, is the environment its requests read. */
const composeRepresentativeApp = (requestEnv?: ProcessEnvShape): Hono => {
  const app: App = Schema.decodeUnknownSync(AppSchema)(REPRESENTATIVE_CONFIG)
  const services =
    requestEnv === undefined ? gateServices : Context.add(gateServices, ProcessEnv, requestEnv)
  const base = new Hono().use('*', domainContextMiddleware(services))
  // SCIM mounts only with the server-write runner beside the instance; no probe writes.
  const api = createApiRoutes(app, base, anonymousAuth as never, {
    runAsServerWrite: async (_context, write) => write(),
    env: process.env,
  })
  return setupOauthConsentRoutes(
    setupDesignSystemShareRoutes(
      setupLinkRoutes(
        setupBootstrapRoutes(
          setupOrganizationChangedAssetRoutes(setupFormRuntimeAssetRoutes(api), app),
          app
        ),
        app
      ),
      app
    ),
    app,
    async () => undefined
  ) as Hono
}

/** A mount that extracts the session and, unless `guarded`, refuses nothing. */
const extractOnlyMount = (guarded: boolean): Hono => {
  const hono = new Hono()
  hono.use('/api/automations/*', authMiddleware(anonymousAuth))
  if (guarded) hono.use('/api/automations/*', requireAuth())
  hono.post('/api/automations/:name/form-action', (c) =>
    c.json({ started: c.req.param('name') }, 200)
  )
  return hono
}

describe('route-gate census', () => {
  const savedEnv = Object.fromEntries(
    Object.keys(EMBED_ENV).map((key) => [key, process.env[key]] as const)
  )
  beforeAll(() => {
    Object.assign(process.env, EMBED_ENV)
  })
  afterAll(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test('every route refuses an anonymous caller unless it is anonymous by design', async () => {
    const probes = await probeAll(composeRepresentativeApp())

    // Floor: the walk is blind if the chain stopped composing.
    expect(probes.length).toBeGreaterThan(200)
    expect(census(probes, ANONYMOUS_BY_DESIGN).unguarded).toEqual([])
  })

  test('every anonymous-by-design entry still names a probe that exists', async () => {
    const probes = await probeAll(composeRepresentativeApp())

    expect(census(probes, ANONYMOUS_BY_DESIGN).stale).toEqual([])
  })

  // ── Canaries: the census must see the defect class in both directions ────

  test('canary: an extract-only mount whose handler admits any automation is reported', async () => {
    const verdict = census(await probeAll(extractOnlyMount(false)), new Map())

    expect(verdict.unguarded).toContain(
      `POST /api/automations/${AUTOMATIONS.signedWebhook}/form-action -> 200 (route POST /api/automations/:name/form-action)`
    )
    expect(verdict.unguarded).toHaveLength(Object.values(AUTOMATIONS).length)
  })

  test('canary: the same mount behind a refusing guard is clean', async () => {
    const verdict = census(await probeAll(extractOnlyMount(true)), new Map())

    expect(verdict.unguarded).toEqual([])
  })

  test('canary: the data-layer detector sees an admitted request in the real chain', async () => {
    const probes = await probeAll(composeRepresentativeApp())
    const reached = probes.filter((probe) => probe.reachedData).map((probe) => probe.request)

    // The public form's submission is admitted by design and reaches for the
    // record store the census context lacks. If the log stops naming the missing
    // service, every "refused" verdict above goes blind to a 404 that is not one.
    expect(reached).toContain(`POST /api/forms/${FORMS.public}/submissions`)
  })

  test('canary: a 404 that died on a missing service is reported, not read as a refusal', async () => {
    const hono = new Hono()
    hono.get('/api/tables/:tableId/records', (c) => {
      console.error('Service not found: RecordRepository')
      return c.json({ error: 'Table not found' }, 404)
    })

    expect(census(await probeAll(hono), new Map()).unguarded).toEqual([
      'GET /api/tables/1/records -> 404, reached the data layer (route GET /api/tables/:tableId/records)',
    ])
  })

  test('canary: a reviewed entry whose route disappeared is reported stale', () => {
    const verdict = census([], new Map([['GET /api/gone', 'removed route']]))

    expect(verdict.stale).toEqual(['GET /api/gone'])
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// The no-auth chain: a visitor holds exactly what a table opens with `all`
// ═════════════════════════════════════════════════════════════════════════════

const TEXT_FIELD = [{ id: 1, name: 'title', type: 'single-line-text' }] as const

/** The three postures a table can take on an app with no sign-in, plus a miss. */
const NO_AUTH_TABLES = { closed: '1', readable: '2', creatable: '3', unknown: '999' } as const

const NO_AUTH_CONFIG = {
  name: 'route-census-no-auth',
  tables: [
    { id: 1, name: 'closed', fields: TEXT_FIELD },
    { id: 2, name: 'readable', fields: TEXT_FIELD, permissions: { read: 'all' } },
    { id: 3, name: 'creatable', fields: TEXT_FIELD, permissions: { create: 'all' } },
  ],
}

/** The routes `create: all` opens. Every other non-read route is closed to it. */
const CREATE_ROUTES: ReadonlySet<string> = new Set([
  'POST /api/tables/:tableId/records',
  'POST /api/tables/:tableId/records/batch',
  'POST /api/tables/:tableId/records/import',
  'POST /api/tables/:tableId/records/import/check',
  'POST /api/tables/:tableId/records/import/columns',
])

const isReadMethod = (method: string): boolean => method === 'GET' || method === 'HEAD'

/**
 * Empty: every probe on the no-auth chain holds. Keyed `<table> <METHOD>
 * <route> [<body>]`. Never add an entry to make the census pass.
 */
const NO_AUTH_EXCEPTIONS: ReadonlyMap<string, string> = new Map([])

/** A body that passes each write route's validator, so the probe reaches the gate. */
const validBody = (method: string, pattern: string): unknown => {
  const record = { fields: { title: 'census' } }
  const tail = pattern.replace('/api/tables/:tableId', '')
  if (tail === '/records/upsert') return { records: [record], fieldsToMergeOn: ['title'] }
  if (tail === '/records/batch' && method === 'PATCH') {
    return { records: [{ id: '1', ...record }] }
  }
  if (tail === '/records/batch' && method === 'POST') return { records: [record] }
  if (tail === '/records/import/columns') return { columns: ['title'] }
  if (tail.startsWith('/records/import')) return { records: [record] }
  if (tail.startsWith('/records/batch') || tail.startsWith('/records/bulk-')) return { ids: ['1'] }
  if (tail.includes('/comments')) return { content: 'census' }
  return record
}

type BodyVariant = 'none' | 'empty' | 'valid'

const bodyVariants = (method: string): readonly BodyVariant[] =>
  isReadMethod(method) || method === 'DELETE' ? ['none'] : ['empty', 'valid']

const noAuthInit = (method: string, pattern: string, variant: BodyVariant): RequestInit =>
  variant === 'none'
    ? { method }
    : {
        method,
        body: variant === 'empty' ? '{}' : JSON.stringify(validBody(method, pattern)),
        headers: { 'content-type': 'application/json' },
      }

interface NoAuthProbe {
  readonly key: string
  readonly route: string
  readonly table: keyof typeof NO_AUTH_TABLES
  readonly variant: BodyVariant
  readonly status: number
  /** The body, read only for a 404 — the one status it is compared on. */
  readonly body: string | undefined
  readonly reachedData: boolean
}

const composeNoAuthApp = (): Hono => {
  const app: App = Schema.decodeUnknownSync(AppSchema)(NO_AUTH_CONFIG)
  expect(app.auth).toBeUndefined()
  const base = new Hono().use('*', domainContextMiddleware(gateServices))
  return createApiRoutes(app, base, undefined, { env: process.env }) as unknown as Hono
}

/** The table routes: every pattern addressing one declared table by `:tableId`. */
const tableRoutes = (hono: Hono): readonly { readonly method: string; readonly path: string }[] => [
  ...new Map(
    hono.routes
      .filter((route) => route.method !== 'ALL' && route.path.startsWith('/api/tables/:tableId'))
      .map((route) => [`${route.method} ${route.path}`, route] as const)
  ).values(),
]

/**
 * One probe at a time, so the captured log belongs to exactly one request. The
 * records limiter counts an anonymous caller by address and every probe shares
 * one, so it is reset before each request: a 429 would read as a refusal.
 */
const probeNoAuth = async (hono: Hono): Promise<readonly NoAuthProbe[]> => {
  const routes = tableRoutes(hono)
  const cells = routes.flatMap((route) =>
    bodyVariants(route.method).flatMap((variant) =>
      (Object.keys(NO_AUTH_TABLES) as (keyof typeof NO_AUTH_TABLES)[]).map((table) => ({
        route,
        variant,
        table,
      }))
    )
  )
  return cells.reduce<Promise<readonly NoAuthProbe[]>>(
    async (previous, { route, variant, table }) => {
      const done = await previous
      const path = route.path
        .replace(':tableId', NO_AUTH_TABLES[table])
        .replace(/:[A-Za-z]+(\{[^}]*\})?/g, '1')
      resetRateLimitersForTests()
      const log = captureLog()
      try {
        const response = await hono.request(path, noAuthInit(route.method, route.path, variant))
        const body = response.status === 404 ? await response.text() : undefined
        if (body === undefined) await response.body?.cancel()
        const routeKey = `${route.method} ${route.path}`
        return [
          ...done,
          {
            key: `${table} ${routeKey} [${variant}]`,
            route: routeKey,
            table,
            variant,
            status: response.status,
            body,
            reachedData:
              DATA_LAYER_TRACE.test(log.text()) ||
              (response.status >= 200 && response.status < 300) ||
              response.status >= 500,
          },
        ]
      } finally {
        log.restore()
      }
    },
    Promise.resolve([])
  )
}

const describeProbe = (probe: NoAuthProbe): string =>
  `${probe.key} -> ${probe.status}${probe.reachedData ? ', reached the data layer' : ''}`

/** A refusal that reveals nothing: no data touched, a client-error status. */
const isQuietRefusal = (probe: NoAuthProbe): boolean =>
  !probe.reachedData && (probe.status === 400 || REFUSALS.has(probe.status))

interface NoAuthVerdict {
  /** Probes that break the rule and are not listed. */
  readonly violations: readonly string[]
  /** Listed probes that break nothing: their entry goes. */
  readonly stale: readonly string[]
}

const judgeNoAuth = (
  probes: readonly NoAuthProbe[],
  exceptions: ReadonlyMap<string, string>
): NoAuthVerdict => {
  const unknownOf = new Map(
    probes
      .filter((probe) => probe.table === 'unknown')
      .map((probe) => [`${probe.route} [${probe.variant}]`, probe] as const)
  )
  const broken = probes.filter((probe) => {
    if (probe.table === 'unknown') return probe.reachedData || probe.status !== 404
    if (probe.table === 'closed') {
      const miss = unknownOf.get(`${probe.route} [${probe.variant}]`)
      return probe.reachedData || probe.status !== miss?.status || probe.body !== miss.body
    }
    const method = probe.route.split(' ')[0] ?? ''
    const opened =
      probe.table === 'readable' ? isReadMethod(method) : CREATE_ROUTES.has(probe.route)
    return !opened && !isQuietRefusal(probe)
  })
  return {
    violations: broken.filter((probe) => !exceptions.has(probe.key)).map(describeProbe),
    stale: [...exceptions.keys()].filter((key) => !broken.some((probe) => probe.key === key)),
  }
}

describe('route-gate census — app with no auth block', () => {
  // Probed once for the three tests that read the walk: ~300 sequential requests.
  let walk: Promise<readonly NoAuthProbe[]> | undefined
  const noAuthProbes = (): Promise<readonly NoAuthProbe[]> =>
    (walk ??= probeNoAuth(composeNoAuthApp()))

  test('a closed table or operation answers as an unknown table, and only `all` admits', async () => {
    const probes = await noAuthProbes()

    // Floor: the walk is blind if the table routes stopped composing.
    expect(probes.length).toBeGreaterThan(150)
    expect(judgeNoAuth(probes, NO_AUTH_EXCEPTIONS).violations).toEqual([])
  })

  test('the walk still meets every listed exception', async () => {
    const probes = await noAuthProbes()

    expect(judgeNoAuth(probes, NO_AUTH_EXCEPTIONS).stale).toEqual([])
  })

  test('what `all` opens is admitted (and the data-layer detector sees it)', async () => {
    const probes = await noAuthProbes()
    const find = (key: string): NoAuthProbe | undefined => probes.find((p) => p.key === key)

    expect(find('readable GET /api/tables/:tableId [none]')?.status).toBe(200)
    // Canary for DATA_LAYER_TRACE: an admitted list reaches for the record
    // repository, which the census context lacks. If the log stops naming the
    // missing service, every closed-table verdict above goes blind.
    expect(find('readable GET /api/tables/:tableId/records [none]')?.reachedData).toBe(true)
    expect(find('creatable POST /api/tables/:tableId/records [valid]')?.reachedData).toBe(true)
    expect(find('closed GET /api/tables/:tableId/records [none]')?.reachedData).toBe(false)
  })

  test('the list of tables names only the table a visitor may read', async () => {
    const response = await composeNoAuthApp().request('/api/tables')
    const names = ((await response.json()) as readonly { readonly name: string }[]).map(
      (table) => table.name
    )

    expect(response.status).toBe(200)
    expect(names).toEqual(['readable'])
  })

  // ── Canaries: the judge must see the defect class in both directions ─────

  const probe = (overrides: Partial<NoAuthProbe>): NoAuthProbe => ({
    key: 'k',
    route: 'GET /api/tables/:tableId/records',
    table: 'closed',
    variant: 'none',
    status: 404,
    body: 'unknown',
    reachedData: false,
    ...overrides,
  })
  const unknown = probe({ key: 'unknown', table: 'unknown' })

  test('canary: a closed table answering like an unknown one, untouched, is clean', () => {
    expect(judgeNoAuth([unknown, probe({ key: 'closed' })], new Map()).violations).toEqual([])
  })

  test('canary: a closed table admitted then dying on a missing service is reported', () => {
    const verdict = judgeNoAuth([unknown, probe({ key: 'closed', reachedData: true })], new Map())

    expect(verdict.violations).toEqual(['closed -> 404, reached the data layer'])
  })

  test('canary: a readable table admitting a write is reported', () => {
    const write = probe({
      key: 'write',
      table: 'readable',
      route: 'DELETE /api/tables/:tableId/records/:recordId',
      status: 204,
      reachedData: true,
    })

    expect(judgeNoAuth([write], new Map()).violations).toEqual([
      'write -> 204, reached the data layer',
    ])
  })

  test('canary: a listed exception the walk does not meet is reported stale', () => {
    expect(judgeNoAuth([], new Map([['gone', 'fixed']])).stale).toEqual(['gone'])
  })
})

// ─── Rate ceiling outside `/api/*` ──────────────────────────────────────────
//
// The per-address ceiling (`api-ip-ceiling.ts`) bounds what one address can
// make the server look up. `/api/*` is under it whole; the mounts beside it are
// under it only where `applyApiIpCeiling` names them (the form paths, `/fn/*`),
// where a token route mounts it itself (`/l/:token`, `/s/design-system/:token`)
// or, for a request that carries a credential, through the page routes' `*`
// mount. So the census composes the same chain under a ceiling of ONE request,
// sends every route outside `/api/*` the same credential-less request twice,
// and requires the second to answer 429. A route that does not must be
// uncounted by design, with a reason saying it reads nothing a stranger could
// drive.

/** Uncounted by design: each reads no store, so a stranger's repeats cost nothing. */
const UNCOUNTED_BY_DESIGN: ReadonlyMap<string, string> = new Map([
  [
    'GET /__sovrium/eco/low-data-opt-out',
    'sets the low-data opt-out cookie and redirects; reads nothing',
  ],
  ['GET /agents/embed.js', 'the embed launcher script, built from config; reads nothing'],
  [
    'GET /agents/:name/embed',
    'the widget page of an embedded agent, built from config; its chat turn is under /api/',
  ],
  [`GET ${FORM_RUNTIME_ASSET_PATH}`, 'a built, content-hashed script; reads nothing'],
  [`GET ${ORGANIZATION_CHANGED_ASSET_PATH}`, 'a content-hashed script; reads nothing'],
  [
    'GET /oauth/consent',
    'a credential-less visitor is redirected to sign in before any lookup; a credentialed one is counted by the page mount',
  ],
])

/**
 * Empty: every route outside `/api/*` that reads a store answers 429 on the
 * second request, or is listed above with its reason.
 */
const UNCOUNTED_EXCEPTIONS: ReadonlyMap<string, string> = new Map([])

/** Each route outside `/api/*`, by `METHOD pattern`, and whether every probe of it was counted. */
const probeCeilingOutsideApi = async (
  compose: (requestEnv: ProcessEnvShape) => Hono
): Promise<ReadonlyMap<string, boolean>> => {
  const env = { ...process.env, API_IP_RATE_LIMIT: '1' }
  try {
    const hono = compose(env)
    const routes = [
      ...new Map(
        hono.routes
          .filter((route) => route.method !== 'ALL' && !route.path.startsWith('/api/'))
          .map((route) => [`${route.method} ${route.path}`, route] as const)
      ).values(),
    ]
    const verdicts = await routes.reduce<Promise<ReadonlyMap<string, boolean>>>(
      async (previous, route) => {
        const done = await previous
        const counted = await concretePaths(route.path).reduce<Promise<boolean>>(
          async (soFar, path) => {
            if (!(await soFar)) return false
            resetRateLimitersForTests()
            const log = captureLog()
            try {
              const first = await hono.request(path, requestInit(route.method, path))
              await first.body?.cancel()
              const second = await hono.request(path, requestInit(route.method, path))
              await second.body?.cancel()
              return second.status === 429
            } finally {
              log.restore()
            }
          },
          Promise.resolve(true)
        )
        return new Map([...done, [`${route.method} ${route.path}`, counted]])
      },
      Promise.resolve(new Map())
    )
    return verdicts
  } finally {
    resetRateLimitersForTests()
  }
}

const uncountedOf = (verdicts: ReadonlyMap<string, boolean>): readonly string[] =>
  [...verdicts].filter(([, counted]) => !counted).map(([route]) => route)

describe('rate-ceiling census — routes outside /api/*', () => {
  const savedEnv = Object.fromEntries(
    Object.keys(EMBED_ENV).map((key) => [key, process.env[key]] as const)
  )
  beforeAll(() => {
    Object.assign(process.env, EMBED_ENV)
  })
  afterAll(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test('every route outside /api/* is counted, uncounted by design, or a listed exception', async () => {
    const verdicts = await probeCeilingOutsideApi(composeRepresentativeApp)

    // Floor: the form paths and `/fn/*` alone are over twenty routes.
    expect(verdicts.size).toBeGreaterThan(20)
    expect(
      uncountedOf(verdicts).filter(
        (route) => !UNCOUNTED_BY_DESIGN.has(route) && !UNCOUNTED_EXCEPTIONS.has(route)
      )
    ).toEqual([])
  })

  test('every reviewed row still names an uncounted route', async () => {
    const uncounted = new Set(uncountedOf(await probeCeilingOutsideApi(composeRepresentativeApp)))

    expect(
      [...UNCOUNTED_BY_DESIGN.keys(), ...UNCOUNTED_EXCEPTIONS.keys()].filter(
        (route) => !uncounted.has(route)
      )
    ).toEqual([])
  })

  test('canary: a route mounted beside the ceiling is reported, one behind it is not', async () => {
    // `/forms/*` is under the ceiling; a sibling mount is not.
    const verdicts = await probeCeilingOutsideApi((requestEnv) =>
      composeRepresentativeApp(requestEnv)
        .get('/zz-beside/:token', (c) => c.text('looked up', 200))
        .get('/forms/zz-behind', (c) => c.text('looked up', 200))
    )

    expect(uncountedOf(verdicts)).toContain('GET /zz-beside/:token')
    expect(uncountedOf(verdicts)).not.toContain('GET /forms/zz-behind')
  })
})
