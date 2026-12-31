/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Automation entry-point matrix: every road that starts or acts on a run,
 * crossed with every trigger type and caller role, against ONE reviewed table.
 *
 * An automation can be started from several places — a page button, the direct
 * trigger route, an inbound webhook, the on-demand cron route, an MCP tool, a
 * chat turn — and acted on from two more (replay and cancel). Each road checks
 * the trigger TYPE it serves and the role or operational state that road
 * requires.
 *
 * The expectations below are LITERAL tables, not derived from the code under
 * test: changing who may start what through which road is a decision, and it
 * has to change a table a reviewer reads.
 *
 * HOW ADMISSION IS OBSERVED. Each use-case runs with only the operational
 * pause list provided. A road that refuses fails with one of its refusal tags
 * before needing anything else; a road that admits goes on to resolve the
 * automation's stored id and dies on the missing repository. "Died after the
 * gate" is the admission signal — nothing is ever executed.
 *
 * Not in the matrix: the admin console's run retry (admin-tier middleware,
 * covered by the route-gate census and the admin-plane specs) and MCP action
 * templates (synthesised one-step runs, not bound to a declared trigger; the
 * act gate below pins that their runs are admin-only).
 */

import { describe, expect, test } from 'bun:test'
import { Cause, Context, Effect, Exit, Schema } from 'effect'
import { Hono } from 'hono'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import { AiActivityLogRepository } from '@/application/ports/repositories/ai/ai-activity-log-repository'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AiEmbeddingRepository } from '@/application/ports/repositories/ai/ai-embedding-repository'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { RecordTranslationMemoryRepository } from '@/application/ports/repositories/ai/record-translation-memory-repository'
import { AnalyticsRepository } from '@/application/ports/repositories/analytics/analytics-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { OrganizationTeamRepository } from '@/application/ports/repositories/auth/organization-team-repository'
import { UserAccessRepository } from '@/application/ports/repositories/auth/user-access-repository'
import { UserDirectoryRepository } from '@/application/ports/repositories/auth/user-directory-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationChainWritesRepository } from '@/application/ports/repositories/automations/automation-chain-writes-repository'
import { AutomationDigestRepository } from '@/application/ports/repositories/automations/automation-digest-repository'
import { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import {
  AutomationRunRepository,
  type PersistedRun,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationStateRepository } from '@/application/ports/repositories/automations/automation-state-repository'
import { AutomationUnkeptRunRepository } from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import { BrowserSessionRepository } from '@/application/ports/repositories/automations/browser-session-repository'
import { EmailDeliverabilityRepository } from '@/application/ports/repositories/automations/email-deliverability-repository'
import { NotificationRepository } from '@/application/ports/repositories/automations/notification-repository'
import { CommentRepository } from '@/application/ports/repositories/comment-repository'
import { ConnectionRepository } from '@/application/ports/repositories/connections/connection-repository'
import { ConnectionTokenRepository } from '@/application/ports/repositories/connections/connection-token-repository'
import { LinkRepository } from '@/application/ports/repositories/links/link-repository'
import { SignatureEvidenceRepository } from '@/application/ports/repositories/signatures/signature-evidence-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ConfigAccountProvisioner } from '@/application/ports/services/account-provisioner'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { AgentGuard } from '@/application/ports/services/agent-guard'
import { AiService } from '@/application/ports/services/ai-service'
import { AppSelfDispatch } from '@/application/ports/services/app-self-dispatch'
import { AppSelfSeeder } from '@/application/ports/services/app-self-seeder'
import { AudioTrackExtractor } from '@/application/ports/services/audio-track-extractor'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { BrowserDriver } from '@/application/ports/services/browser-driver'
import { ComputerHost } from '@/application/ports/services/computer-host'
import { DocumentRenderer } from '@/application/ports/services/document-renderer'
import { EmailCssInliner } from '@/application/ports/services/email-css-inliner'
import { EmailLinkTokens } from '@/application/ports/services/email-link-tokens'
import { EmailSender } from '@/application/ports/services/email-sender'
import { EmbeddedManual } from '@/application/ports/services/embedded-manual'
import { FailureAlertHoldBack } from '@/application/ports/services/failure-alert-hold-back'
import { FileTransfer } from '@/application/ports/services/file-transfer'
import { HostResources } from '@/application/ports/services/host-resources'
import { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import { ImageTransformService } from '@/application/ports/services/image-transform-service'
import { InstanceSupervisor } from '@/application/ports/services/instance-supervisor'
import { ConfigInvitationIssuer } from '@/application/ports/services/invitation-issuer'
import { KeyedTurns } from '@/application/ports/services/keyed-turns'
import { LiveConnections } from '@/application/ports/services/live-connections'
import { McpClient } from '@/application/ports/services/mcp-client'
import { OAuthClientRegistrar } from '@/application/ports/services/oauth-client-registrar'
import { OAuthTokenClient } from '@/application/ports/services/oauth-token-client'
import { OfficeConverter } from '@/application/ports/services/office-converter'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { OutboundHttp } from '@/application/ports/services/outbound-http'
import { PdfEditor } from '@/application/ports/services/pdf-editor'
import { PdfToolkit } from '@/application/ports/services/pdf-toolkit'
import { RecordWebhookDispatcher } from '@/application/ports/services/record-webhook-dispatcher'
import { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { SecretStore } from '@/application/ports/services/secret-store'
import { SentinelTokens } from '@/application/ports/services/sentinel-tokens'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { SignatureDocumentIntake } from '@/application/ports/services/signature-document-intake'
import { SignaturePdf } from '@/application/ports/services/signature-pdf'
import { SpeechService } from '@/application/ports/services/speech-service'
import { SshCommand } from '@/application/ports/services/ssh-command'
import { StorageService } from '@/application/ports/services/storage-service'
import { SvgRasterizer } from '@/application/ports/services/svg-rasterizer'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import {
  runWebhookAutomation,
  type ExecuteAutomationRunRequirements,
} from '@/application/use-cases/automations/run-automation'
import { runCronAutomationOnDemand } from '@/application/use-cases/automations/run-cron-automation'
import { runManualAutomation } from '@/application/use-cases/automations/run-manual-automation'
import { runPagePressedAutomationWith } from '@/application/use-cases/automations/run-page-pressed-automation'
import { AppSchema, type App } from '@/domain/models/app'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { domainContextMiddleware, runDomainPromise } from '@/infrastructure/server/request-services'
import { admitChatTrigger } from '@/presentation/api/agents/chat-trigger-gate'
import {
  automationToolIsOffered,
  resolveAutomationTool,
} from '@/presentation/api/mcp/automation-call'
import { runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { admitPageAction } from './page-action-gate'
import { gateActionableRun } from './runs-handlers'
import { sessionWebhookRefuses } from './webhook-caller'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'
import type { McpCaller } from '@/presentation/api/mcp/auth'

// ── The representative app ──────────────────────────────────────────────────

const NOOP_ACTION = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return {} }' },
} as const

/** One automation per trigger shape a road must tell apart. */
const TRIGGERS = {
  webhook: { type: 'webhook', method: 'POST' },
  'webhook-session': { type: 'webhook', method: 'POST', auth: { type: 'session' } },
  'webhook-session-admin': {
    type: 'webhook',
    method: 'POST',
    auth: { type: 'session', requiredRole: 'admin' },
  },
  cron: { type: 'cron', expression: '0 3 * * *' },
  record: { type: 'record', table: 'tasks', events: ['create'] },
  form: { type: 'form', form: 'contact' },
  'manual-default': { type: 'manual' },
  'manual-admin': { type: 'manual', requiredRole: 'admin' },
  'manual-member': { type: 'manual', requiredRole: 'member' },
} as const

type TriggerKey = keyof typeof TRIGGERS
const TRIGGER_KEYS = Object.keys(TRIGGERS) as readonly TriggerKey[]

const ROLES = ['anonymous', 'member', 'admin'] as const
type Role = (typeof ROLES)[number]

/** Every trigger is placed on a public page, so the page road is asked about all of them. */
const button = (name: string) => ({
  type: 'button',
  content: name,
  action: { type: 'automation', name, inputData: {} },
})

/** The automations that say who may start them, each pressed from a public page. */
const DECLARED_STARTERS = [
  'starters-all',
  'starters-authenticated',
  'starters-member',
  'starters-admin',
  'chat-narrowed',
  'chat-widened',
  'chat-viewer-trigger',
] as const

const APP: App = Schema.decodeSync(AppSchema)({
  name: 'entry-matrix',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] }],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      access: { require: 'all' },
      submitTo: { table: 'tasks' },
      fields: [{ kind: 'table-field', column: 'title' }],
    },
  ],
  automations: [
    ...TRIGGER_KEYS.map((key) => ({
      name: key,
      trigger: TRIGGERS[key],
      actions: [NOOP_ACTION],
    })),
    { name: 'members-button', trigger: { type: 'manual' }, actions: [NOOP_ACTION] },
    { name: 'switched-off', enabled: false, trigger: { type: 'manual' }, actions: [NOOP_ACTION] },
    { name: 'paused', trigger: { type: 'manual' }, actions: [NOOP_ACTION] },
    // The page road's visibility rows: a button the page shows admins only,
    // and one it shows signed-in callers only, each on a public page.
    { name: 'admins-see-button', trigger: { type: 'manual' }, actions: [NOOP_ACTION] },
    { name: 'signed-in-see-button', trigger: { type: 'manual' }, actions: [NOOP_ACTION] },
    // The page road's `permissions.trigger` rows, on triggers that ask for no role.
    ...(['all', 'authenticated', ['member'], ['admin']] as const).map((starters) => ({
      name: `starters-${[starters].flat().join('-')}`,
      trigger: { type: 'manual' as const },
      permissions: { trigger: starters },
      actions: [NOOP_ACTION],
    })),
    // The `permissions.trigger` rows of the chat road, pressed from a page too: one
    // that narrows a member trigger to admins, one that names members on a trigger
    // with no role of its own, one that names a viewer the trigger refuses.
    {
      name: 'chat-narrowed',
      trigger: { type: 'manual', requiredRole: 'member' },
      permissions: { trigger: ['admin'] },
      actions: [NOOP_ACTION],
    },
    {
      name: 'chat-widened',
      trigger: { type: 'manual' },
      permissions: { trigger: ['member'] },
      actions: [NOOP_ACTION],
    },
    {
      name: 'chat-viewer-trigger',
      trigger: { type: 'manual', requiredRole: 'member' },
      permissions: { trigger: ['viewer', 'member'] },
      actions: [NOOP_ACTION],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [...TRIGGER_KEYS, 'switched-off', 'paused', ...DECLARED_STARTERS].map(button),
    },
    {
      name: 'members',
      path: '/members',
      access: 'authenticated',
      components: [button('members-button')],
    },
    {
      name: 'gated-buttons',
      path: '/gated',
      components: [
        { ...button('admins-see-button'), visibility: { roles: ['admin'] } },
        {
          type: 'container',
          props: { visibility: { when: 'authenticated' } },
          children: [button('signed-in-see-button')],
        },
      ],
    },
  ],
})

const PAUSED: ReadonlySet<string> = new Set(['paused'])

const pauseRepository = {
  listPausedNames: Effect.succeed(PAUSED),
  listPauses: Effect.succeed([]),
  pause: () => Effect.die('the matrix never pauses'),
  resume: () => Effect.die('the matrix never resumes'),
}

const roleOf = (role: Role): string | undefined => (role === 'anonymous' ? undefined : role)

// ── Admission observed on the use-case roads ────────────────────────────────

/** Every tag a start road refuses with. Anything else means the gate let it through. */
const REFUSAL_TAGS: ReadonlySet<string> = new Set([
  'AutomationNotFound',
  'AutomationNotManualTriggered',
  'AutomationNotWebhookTriggered',
  'AutomationManualRoleRequired',
])

/**
 * Every service a start road may need once its gate has admitted the run.
 * Touching any of them throws, so an admitted run dies right AFTER the gate —
 * the admission signal — while a refused one never reaches them. The type
 * annotation makes the list exhaustive: a road gaining a requirement fails to
 * compile here instead of passing through a cast.
 */
const PAST_THE_GATE = new Proxy(
  {},
  {
    get: () => {
      throw new Error('admitted: a service past the gate was reached')
    },
  }
) as never

const PAST_THE_GATE_SERVICES: Context.Context<
  Exclude<ExecuteAutomationRunRequirements, AutomationPauseRepository>
> = Context.mergeAll(
  Context.make(TableRepository, PAST_THE_GATE),
  Context.make(OrganizationBoundary, NEUTRAL_REACH),
  Context.make(OrganizationRepository, PAST_THE_GATE),
  Context.make(OrganizationLifecycleRepository, PAST_THE_GATE),
  Context.make(LiveConnections, PAST_THE_GATE),
  Context.make(RecordWriteUnit, PAST_THE_GATE),
  Context.make(SignatureRequestRepository, PAST_THE_GATE),
  Context.make(SignatureDocumentIntake, PAST_THE_GATE),
  Context.make(SignaturePdf, PAST_THE_GATE),
  Context.make(OutboundHttp, PAST_THE_GATE),
  Context.make(SecretStore, PAST_THE_GATE),
  Context.make(AppSelfDispatch, PAST_THE_GATE),
  Context.make(BrowserDriver, PAST_THE_GATE),
  Context.make(ComputerHost, PAST_THE_GATE),
  Context.make(BrowserSessionRepository, PAST_THE_GATE),
  Context.make(RecordWebhookDispatcher, PAST_THE_GATE),
  Context.make(DataSourceRepository, PAST_THE_GATE),
  Context.make(SignatureEvidenceRepository, PAST_THE_GATE),
  Context.make(AutomationStateRepository, PAST_THE_GATE),
  Context.make(EmailDeliverabilityRepository, PAST_THE_GATE),
  Context.make(EmailLinkTokens, PAST_THE_GATE),
  Context.make(HourlySendCounts, PAST_THE_GATE),
  Context.make(AutomationDigestRepository, PAST_THE_GATE),
  Context.make(NotificationRepository, PAST_THE_GATE),
  Context.make(AutomationChainWritesRepository, PAST_THE_GATE),
  Context.make(AutomationApprovalRepository, PAST_THE_GATE),
  Context.make(AuthRepository, PAST_THE_GATE),
  Context.make(OrganizationTeamRepository, PAST_THE_GATE),
  Context.make(UserAccessRepository, PAST_THE_GATE),
  Context.make(UserDirectoryRepository, PAST_THE_GATE),
  Context.make(ConnectionRepository, PAST_THE_GATE),
  Context.make(ConnectionTokenRepository, PAST_THE_GATE),
  Context.make(SentinelTokens, PAST_THE_GATE),
  Context.make(TemplateEngine, PAST_THE_GATE),
  Context.make(AnalyticsRepository, PAST_THE_GATE),
  Context.make(AiService, PAST_THE_GATE),
  Context.make(AiEmbeddingRepository, PAST_THE_GATE),
  Context.make(RecordTranslationMemoryRepository, PAST_THE_GATE),
  Context.make(StorageService, PAST_THE_GATE),
  Context.make(ImageTransformService, PAST_THE_GATE),
  Context.make(AudioTrackExtractor, PAST_THE_GATE),
  Context.make(DocumentRenderer, PAST_THE_GATE),
  Context.make(EmailCssInliner, PAST_THE_GATE),
  Context.make(SvgRasterizer, PAST_THE_GATE),
  Context.make(PdfToolkit, PAST_THE_GATE),
  Context.make(PdfEditor, PAST_THE_GATE),
  Context.make(OfficeConverter, PAST_THE_GATE),
  Context.make(FileTransfer, PAST_THE_GATE),
  Context.make(SshCommand, PAST_THE_GATE),
  Context.make(SpeechService, PAST_THE_GATE),
  Context.make(LinkRepository, PAST_THE_GATE),
  Context.make(ServerOrigin, PAST_THE_GATE),
  Context.make(AuditLogRepository, PAST_THE_GATE),
  Context.make(EmailSender, PAST_THE_GATE),
  Context.make(AiComputeStatusRepository, PAST_THE_GATE),
  Context.make(RefinementPacing, PAST_THE_GATE),
  Context.make(RunHistoryJudge, PAST_THE_GATE),
  Context.make(OAuthTokenClient, PAST_THE_GATE),
  Context.make(ConfigAccountProvisioner, PAST_THE_GATE),
  Context.make(ConfigInvitationIssuer, PAST_THE_GATE),
  Context.make(OAuthClientRegistrar, PAST_THE_GATE),
  Context.make(InstanceSupervisor, PAST_THE_GATE),
  Context.make(HostResources, PAST_THE_GATE),
  Context.make(AppSelfSeeder, PAST_THE_GATE),
  Context.make(AutomationRepository, PAST_THE_GATE),
  Context.make(AutomationRunRepository, PAST_THE_GATE),
  Context.make(AutomationUnkeptRunRepository, PAST_THE_GATE),
  Context.make(AutomationRunOutcomeRepository, PAST_THE_GATE),
  Context.make(FailureAlertHoldBack, PAST_THE_GATE),
  Context.make(AutomationScheduler, PAST_THE_GATE),
  Context.make(CommentRepository, PAST_THE_GATE),
  Context.make(AutomationFiberBridge, PAST_THE_GATE),
  Context.make(KeyedTurns, PAST_THE_GATE),
  Context.make(AgentGuard, PAST_THE_GATE),
  Context.make(EmbeddedManual, PAST_THE_GATE),
  Context.make(McpClient, PAST_THE_GATE),
  Context.make(AgentApprovalStore, PAST_THE_GATE),
  Context.make(ApprovalRepository, PAST_THE_GATE),
  Context.make(AiActivityLogRepository, PAST_THE_GATE)
)

const admits = async (
  program: Effect.Effect<unknown, unknown, ExecuteAutomationRunRequirements>
): Promise<boolean> => {
  const exit = await Effect.runPromiseExit(
    program.pipe(
      Effect.provideService(AutomationPauseRepository, pauseRepository),
      Effect.provideContext(PAST_THE_GATE_SERVICES)
    )
  )
  if (Exit.isSuccess(exit)) return true
  const failure = Cause.findErrorOption(exit.cause)
  if (failure._tag === 'None') return true
  const tag = (failure.value as { readonly _tag?: string })._tag
  return tag === undefined || !REFUSAL_TAGS.has(tag)
}

type Road = (name: string, role: Role) => Promise<boolean>

/**
 * The inbound webhook as the route judges it: a `session` webhook's caller
 * gate (`sessionWebhookRefuses`, run before any run row exists), then the
 * use-case. Every other webhook ignores the caller here: its own authorisation
 * is the trigger's signature or bearer block, pinned by the webhook specs.
 */
const webhookAdmits = async (name: string, role: Role): Promise<boolean> => {
  const trigger = APP.automations?.find((a) => a.name === name)?.triggers[0]
  const caller = role === 'anonymous' ? undefined : { id: `u-${role}`, role }
  if (trigger?.type === 'webhook' && sessionWebhookRefuses(trigger, APP, caller)) return false
  return admits(runWebhookAutomation({ name, app: APP }))
}

const ROADS: Readonly<Record<string, Road>> = {
  'direct trigger (and MCP automation tool execution)': (name, role) =>
    admits(runManualAutomation({ name, app: APP, userRole: roleOf(role) })),
  'inbound webhook': (name, role) => webhookAdmits(name, role),
  'cron on demand': (name, role) =>
    admits(runCronAutomationOnDemand({ name, app: APP, userRole: roleOf(role) })),
}

/**
 * THE TABLE. `true` = the road starts the automation for that caller.
 * The webhook road admits a shared-secret webhook for anyone (its signature or
 * bearer block is the authorisation, pinned by the webhook specs) and a
 * `session` webhook only for a signed-in caller holding its `requiredRole`.
 */
const EXPECTED: Readonly<Record<string, Readonly<Record<TriggerKey, readonly Role[]>>>> = {
  'direct trigger (and MCP automation tool execution)': {
    webhook: [],
    'webhook-session': [],
    'webhook-session-admin': [],
    cron: [],
    record: [],
    form: [],
    // The implicit default is `admin`.
    'manual-default': ['admin'],
    'manual-admin': ['admin'],
    'manual-member': ['member', 'admin'],
  },
  'inbound webhook': {
    webhook: ['anonymous', 'member', 'admin'],
    'webhook-session': ['member', 'admin'],
    'webhook-session-admin': ['admin'],
    cron: [],
    record: [],
    form: [],
    'manual-default': [],
    'manual-admin': [],
    'manual-member': [],
  },
  'cron on demand': {
    webhook: [],
    'webhook-session': [],
    'webhook-session-admin': [],
    cron: ['admin'],
    record: [],
    form: [],
    'manual-default': [],
    'manual-admin': [],
    'manual-member': [],
  },
}

describe('automation entry-point matrix — start roads', () => {
  for (const [road, run] of Object.entries(ROADS)) {
    for (const key of TRIGGER_KEYS) {
      test(`${road} × ${key}`, async () => {
        const admitted = await Promise.all(ROLES.map((role) => run(key, role)))
        const expected = ROLES.map((role) => EXPECTED[road]?.[key].includes(role) ?? false)
        expect(Object.fromEntries(ROLES.map((role, i) => [role, admitted[i]]))).toEqual(
          Object.fromEntries(ROLES.map((role, i) => [role, expected[i]]))
        )
      })
    }

    test(`${road} refuses a switched-off and a paused automation for an admin`, async () => {
      expect(await run('switched-off', 'admin')).toBe(false)
      expect(await run('paused', 'admin')).toBe(false)
    })
  }
})

describe('automation entry-point matrix — an app that requires a passkey of its administrators', () => {
  const app: App = {
    ...APP,
    auth: { ...APP.auth, passkeys: { requireForAdmin: true } } as App['auth'],
  }

  const started = (signInMethod?: string) =>
    admits(runCronAutomationOnDemand({ name: 'cron', app, userRole: 'admin', signInMethod }))

  test('a schedule starts by hand on a session a passkey or the desktop app opened', async () => {
    expect(await started('passkey')).toBe(true)
    expect(await started('desktop')).toBe(true)
    expect(await started()).toBe(false)
  })

  test('a manual trigger keeps the role it asks for', async () => {
    expect(
      await admits(runManualAutomation({ name: 'manual-admin', app, userRole: 'admin' }))
    ).toBe(true)
  })
})

// ── The page road ───────────────────────────────────────────────────────────

/**
 * The page press as the route judges it: `admitPageAction` behind a session
 * resolver, with the stored role served by a stub repository, and no access
 * grant giving another.
 */
const pagePressAdmits = async (name: string, role: Role): Promise<boolean> => {
  const session = role === 'anonymous' ? undefined : { userId: `u-${role}`, role }
  const authRepository = { getUserRole: () => Effect.succeed(role) }
  const grants = { fetchUserAccessRoles: () => Effect.succeed([]) }
  const context = Context.make(AuthRepository, authRepository as never).pipe(
    Context.add(DataSourceRepository, grants as never)
  ) as unknown as DomainContext
  const hono = new Hono()
    .use('*', domainContextMiddleware(context))
    .post('/press/:name', async (c) => {
      const admitted = await runDomainPromise(
        c,
        admitPageAction(c, APP, c.req.param('name'), async () => session)
      )
      return c.json({ admitted: admitted !== undefined })
    })
  const response = await hono.request(`/press/${name}`, { method: 'POST' })
  const body = (await response.json()) as { readonly admitted: boolean }
  return body.admitted
}

/** A button field's press, as its route runs it, of a member automation narrowed to admins. */
const buttonFieldAdmits = (role: Role) =>
  admits(runManualAutomation({ name: 'chat-narrowed', app: APP, userRole: roleOf(role) }))

/** Each role's page-press verdict for `name`. */
const pagePressByRole = async (name: string) =>
  Object.fromEntries(
    await Promise.all(ROLES.map(async (role) => [role, await pagePressAdmits(name, role)]))
  )

/**
 * THE PAGE-ROAD TABLE (decision: a page press admits a page-bound MANUAL
 * automation only, under the page's access rule plus an EXPLICIT
 * `requiredRole` and an EXPLICIT `permissions.trigger`; the implicit `admin`
 * default does not apply on this road).
 */
const EXPECTED_PAGE: Readonly<
  Record<TriggerKey | (typeof DECLARED_STARTERS)[number], readonly Role[]>
> = {
  webhook: [],
  'webhook-session': [],
  'webhook-session-admin': [],
  cron: [],
  record: [],
  form: [],
  'manual-default': ['anonymous', 'member', 'admin'],
  'manual-admin': ['admin'],
  'manual-member': ['member', 'admin'],
  // `permissions.trigger` on a trigger that asks for no role: the list alone decides.
  'starters-all': ['anonymous', 'member', 'admin'],
  'starters-authenticated': ['member', 'admin'],
  'starters-member': ['member', 'admin'],
  'starters-admin': ['admin'],
  'chat-widened': ['member', 'admin'],
  // Beside `requiredRole: member`: both must hold.
  'chat-narrowed': ['admin'],
  'chat-viewer-trigger': ['member', 'admin'],
}

describe('automation entry-point matrix — page press', () => {
  for (const key of [...TRIGGER_KEYS, ...DECLARED_STARTERS]) {
    test(`page press × ${key}`, async () => {
      const admitted = await Promise.all(ROLES.map((role) => pagePressAdmits(key, role)))
      expect(Object.fromEntries(ROLES.map((role, i) => [role, admitted[i]]))).toEqual(
        Object.fromEntries(ROLES.map((role) => [role, EXPECTED_PAGE[key].includes(role)]))
      )
    })
  }

  test('a table’s button field holds a declared `permissions.trigger` beside the role rule', async () => {
    expect(await Promise.all(ROLES.map(buttonFieldAdmits))).toEqual([false, false, true])
  })

  test('a button the page hides from the caller is no binding for that caller', async () => {
    expect(await pagePressByRole('admins-see-button')).toEqual({
      anonymous: false,
      member: false,
      admin: true,
    })
    // Hidden by an ancestor's `when`, read under `props`.
    expect(await pagePressByRole('signed-in-see-button')).toEqual({
      anonymous: false,
      member: true,
      admin: true,
    })
  })

  test('a page press is judged under the binding page’s access rule', async () => {
    expect(await pagePressAdmits('members-button', 'anonymous')).toBe(false)
    expect(await pagePressAdmits('members-button', 'member')).toBe(true)
  })

  test('the page-press use-case refuses a switched-off or paused automation', async () => {
    const dispatched: string[] = []
    // The dispatcher answers "no result" (`undefined`) — the stub records the press and nothing more.
    const run = runPagePressedAutomationWith((input) =>
      Effect.sync(() => {
        dispatched.push(input.automation.name)
        return undefined
      })
    )
    for (const name of ['switched-off', 'paused']) {
      const automation = APP.automations?.find((a) => a.name === name)
      if (automation === undefined) throw new Error(`fixture lost ${name}`)
      const exit = await Effect.runPromiseExit(
        run({ automation, app: APP, triggerData: {}, userId: 'u-admin' }).pipe(
          Effect.provideService(AutomationPauseRepository, pauseRepository)
        )
      )
      expect(Exit.isFailure(exit)).toBe(true)
    }
    expect(dispatched).toEqual([])
  })
})

// ── The chat road ───────────────────────────────────────────────────────────

const CHAT_ROLES = ['viewer', 'member', 'admin'] as const
type ChatRole = (typeof CHAT_ROLES)[number]

const chatAdmits = (name: string, role: ChatRole): boolean => {
  const automation = APP.automations?.find((a) => a.name === name)
  if (automation === undefined) throw new Error(`fixture lost ${name}`)
  return admitChatTrigger(automation, APP, role) === 'admitted'
}

/**
 * THE CHAT-ROAD TABLE (decision: the chat obeys the direct trigger's role rule
 * for the CALLER — `requiredRole`, admin when undeclared — and a declared
 * `permissions.trigger` narrows who may ask but never widens past that role).
 */
const EXPECTED_CHAT: Readonly<Record<string, readonly ChatRole[]>> = {
  webhook: [],
  'webhook-session': [],
  'webhook-session-admin': [],
  cron: [],
  record: [],
  form: [],
  'manual-default': ['admin'],
  'manual-admin': ['admin'],
  'manual-member': ['member', 'admin'],
  // `permissions.trigger: [admin]` on a member trigger: narrowed to admins.
  'chat-narrowed': ['admin'],
  // `permissions.trigger: [member]` on an admin trigger: never widened.
  'chat-widened': ['admin'],
  // `permissions.trigger` naming the viewer cannot lift her past `requiredRole: member`.
  'chat-viewer-trigger': ['member', 'admin'],
}

describe('automation entry-point matrix — chat', () => {
  for (const [name, roles] of Object.entries(EXPECTED_CHAT)) {
    test(`chat × ${name}`, () => {
      expect(Object.fromEntries(CHAT_ROLES.map((role) => [role, chatAdmits(name, role)]))).toEqual(
        Object.fromEntries(CHAT_ROLES.map((role) => [role, roles.includes(role)]))
      )
    })
  }

  test('one asking for a role inside the organisation admits who holds it there', () => {
    const owners = {
      name: 'close-project',
      triggers: [{ type: 'manual', requiredRole: 'organization:owner' }],
      actions: [],
    } as unknown as NonNullable<App['automations']>[number]
    expect(admitChatTrigger(owners, APP, 'member', ['organization:owner'])).toBe('admitted')
    expect(admitChatTrigger(owners, APP, 'member', ['organization:member'])).toBe('forbidden')
  })

  test('a non-manual automation is answered as not triggerable, not forbidden', () => {
    const cron = APP.automations?.find((a) => a.name === 'cron')
    if (cron === undefined) throw new Error('fixture lost cron')
    expect(admitChatTrigger(cron, APP, 'admin')).toBe('not-triggerable')
  })
})

// ── The MCP tool road ───────────────────────────────────────────────────────

const mcpCaller = (role: 'member' | 'admin'): McpCaller => ({
  role,
  userId: `u-${role}`,
  accountRole: role,
})

const toolName = (automation: string): string => `${APP.name}_automation_${automation}`

const offered = (key: TriggerKey, role: 'member' | 'admin'): boolean =>
  automationToolIsOffered(APP, toolName(key), mcpCaller(role), { pausedNames: PAUSED })

describe('automation entry-point matrix — MCP tool', () => {
  test('only a manual automation resolves to an automation tool', () => {
    const resolved = TRIGGER_KEYS.filter(
      (key) => resolveAutomationTool(APP, toolName(key)) !== undefined
    )
    expect(resolved).toEqual(['manual-default', 'manual-admin', 'manual-member'])
  })

  test('a manual tool is offered to the roles the direct trigger admits', () => {
    expect(offered('manual-default', 'member')).toBe(false)
    expect(offered('manual-default', 'admin')).toBe(true)
    expect(offered('manual-admin', 'member')).toBe(false)
    expect(offered('manual-member', 'member')).toBe(true)
  })
})

// ── Acting on a run: replay and cancel ──────────────────────────────────────

const runOf = (automationName: string, overrides: Partial<PersistedRun> = {}): PersistedRun => ({
  id: 'run-1',
  automationId: 'a-1',
  automationName,
  status: 'completed',
  triggerName: null,
  triggerData: {},
  startedAt: null,
  completedAt: null,
  durationMs: null,
  error: null,
  triggeredByUserId: 'u-starter',
  startedByHand: true,
  startedAsGuest: false,
  relay: null,
  valuesErasedAt: null,
  resumeAt: null,
  filesLedger: null,
  ...overrides,
})

/**
 * `gateActionableRun` for `callerId` holding `callerRole` over `run`, which the
 * organisation she works in reads or not.
 */
const mayAct = async (
  run: PersistedRun,
  callerId: string,
  callerRole: string,
  inHerReach = true
) => {
  const services = Context.make(AuthRepository, {
    getUserRole: () => Effect.succeed(callerRole),
  } as never).pipe(
    Context.add(AutomationRunRepository, {
      findById: () => Effect.succeed(run),
      findReadable: () => Effect.succeed(inHerReach ? run : undefined),
    } as never),
    Context.add(AutomationApprovalRepository, {
      listRunApprovers: () => Effect.succeed([]),
    } as never)
  ) as unknown as DomainContext
  const hono = new Hono()
    .use('*', domainContextMiddleware(services))
    .use('*', async (c, next) => {
      c.set('session' as never, { userId: callerId } as never)
      await next()
    })
    .post('/act', (c) =>
      runHandlerEffect(
        c,
        Effect.map(gateActionableRun(c, APP, run.id), (gate) =>
          gate.ok ? c.json({ acted: true }) : gate.response
        )
      )
    )
  return (await hono.request('/act', { method: 'POST' })).status === 200
}

describe('automation entry-point matrix — replay and cancel', () => {
  test('an admin acts on any run', async () => {
    expect(await mayAct(runOf('manual-admin'), 'u-admin', 'admin')).toBe(true)
  })

  test('the hand-starter acts while she still holds the trigger’s role', async () => {
    expect(await mayAct(runOf('manual-member'), 'u-starter', 'member')).toBe(true)
  })

  test('a demoted hand-starter does not act', async () => {
    expect(await mayAct(runOf('manual-admin'), 'u-starter', 'member')).toBe(false)
  })

  test('a hand-starter the automation no longer names among its starters does not act', async () => {
    expect(await mayAct(runOf('chat-narrowed'), 'u-starter', 'member')).toBe(false)
    expect(await mayAct(runOf('chat-viewer-trigger'), 'u-starter', 'member')).toBe(true)
  })

  test('the implicit admin default binds the act gate even for a page-pressed run', async () => {
    expect(await mayAct(runOf('manual-default'), 'u-starter', 'member')).toBe(false)
  })

  test('a run nobody started by hand is admin-only', async () => {
    const systemRun = runOf('manual-member', { startedByHand: false, triggeredByUserId: null })
    expect(await mayAct(systemRun, 'u-starter', 'member')).toBe(false)
  })

  test('a run of another organisation is a run nobody has, for an administrator too', async () => {
    const run = runOf('manual-member')
    for (const [caller, role] of [
      ['u-admin', 'admin'],
      ['u-starter', 'member'],
    ] as const) {
      expect(await mayAct(run, caller, role)).toBe(true)
      expect(await mayAct(run, caller, role, false)).toBe(false)
    }
  })

  test('a synthesised MCP action-template run is admin-only', async () => {
    expect(await mayAct(runOf('mcp-action:send-report'), 'u-starter', 'member')).toBe(false)
  })
})
