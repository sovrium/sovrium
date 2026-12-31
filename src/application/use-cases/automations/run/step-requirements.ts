/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The services an automation run reads from its context: what each step may
 * need, and what the run loop's entry points add around them.
 */

import type { AuthStepRequirements } from '../action-handlers/auth-grants'
import type { BrowserStepRequirements } from '../action-handlers/browser/run-scope'
import type { EmailStepRequirements } from '../action-handlers/email'
import type { MediaStepRequirements } from '../action-handlers/file/extract-audio'
import type { EgressRequirements } from '../action-handlers/http-perform'
import type { SignatureStepRequirements } from '../action-handlers/signature'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { AiEmbeddingRepository } from '@/application/ports/repositories/ai/ai-embedding-repository'
import type { RecordTranslationMemoryRepository } from '@/application/ports/repositories/ai/record-translation-memory-repository'
import type { AnalyticsRepository } from '@/application/ports/repositories/analytics/analytics-repository'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import type { UserDirectoryRepository } from '@/application/ports/repositories/auth/user-directory-repository'
import type { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import type { AutomationChainWritesRepository } from '@/application/ports/repositories/automations/automation-chain-writes-repository'
import type { AutomationDigestRepository } from '@/application/ports/repositories/automations/automation-digest-repository'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import type { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { AutomationStateRepository } from '@/application/ports/repositories/automations/automation-state-repository'
import type { AutomationUnkeptRunRepository } from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import type { NotificationRepository } from '@/application/ports/repositories/automations/notification-repository'
import type { CommentRepository } from '@/application/ports/repositories/comment-repository'
import type { ConnectionRepository } from '@/application/ports/repositories/connections/connection-repository'
import type { ConnectionTokenRepository } from '@/application/ports/repositories/connections/connection-token-repository'
import type { LinkRepository } from '@/application/ports/repositories/links/link-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { ConfigAccountProvisioner } from '@/application/ports/services/account-provisioner'
import type { AiService } from '@/application/ports/services/ai-service'
import type { AppSelfSeeder } from '@/application/ports/services/app-self-seeder'
import type { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import type { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import type { ComputerHost } from '@/application/ports/services/computer-host'
import type { DocumentRenderer } from '@/application/ports/services/document-renderer'
import type { FailureAlertHoldBack } from '@/application/ports/services/failure-alert-hold-back'
import type { FileTransfer } from '@/application/ports/services/file-transfer'
import type { HostResources } from '@/application/ports/services/host-resources'
import type { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import type { InstanceSupervisor } from '@/application/ports/services/instance-supervisor'
import type { KeyedTurns } from '@/application/ports/services/keyed-turns'
import type { OAuthClientRegistrar } from '@/application/ports/services/oauth-client-registrar'
import type { OAuthTokenClient } from '@/application/ports/services/oauth-token-client'
import type { OfficeConverter } from '@/application/ports/services/office-converter'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { PdfEditor } from '@/application/ports/services/pdf-editor'
import type { PdfToolkit } from '@/application/ports/services/pdf-toolkit'
import type { RecordWebhookDispatcher } from '@/application/ports/services/record-webhook-dispatcher'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import type { SecretStore } from '@/application/ports/services/secret-store'
import type { SentinelTokens } from '@/application/ports/services/sentinel-tokens'
import type { ServerOrigin } from '@/application/ports/services/server-origin'
import type { SpeechService } from '@/application/ports/services/speech-service'
import type { SshCommand } from '@/application/ports/services/ssh-command'
import type { SvgRasterizer } from '@/application/ports/services/svg-rasterizer'
import type { TemplateEngine } from '@/application/ports/services/template-engine'
import type { AgentToolRequirements } from '@/application/use-cases/agents/agent-tool-call'
import type { OrganizationStepRequirements } from '@/application/use-cases/automations/action-handlers/auth-organizations'
import type { RecordEvidenceRequirements } from '@/application/use-cases/signatures/forget-record-signatures'

/** Service requirement set shared by the step executor and the retry loop. */
export type StepRequirements =
  | TableRepository
  | RecordWriteUnit // a record update and the moves its date dependencies cause, as one write
  | RecordWebhookDispatcher
  | AutomationPauseRepository
  | OrganizationRepository // the organisation a step of a job serving them all names
  | OrganizationBoundary // whose records the run reaches, said where the run starts
  | DataSourceRepository // the caller gate a hand-started run's record actions run before writing
  | AutomationStateRepository
  | AutomationDigestRepository
  | AutomationApprovalRepository
  | AuthRepository
  | AuthStepRequirements // the `auth` group, access-grant and invitation operators' services
  | OrganizationStepRequirements // `auth/closeOrganization` and `auth/eraseOrganization`
  | CommentRepository // `comment` steps; record automations a write starts hydrate users too
  | UserDirectoryRepository // the people a comment step's mentions resolve to
  | NotificationRepository // the store a `notification` step writes
  | ConnectionRepository
  | ConnectionTokenRepository
  | SentinelTokens
  | EgressRequirements // the guarded egress of the steps; the app's own origin, in process
  | TemplateEngine
  | AnalyticsRepository
  | AiService
  | AiEmbeddingRepository
  | RecordTranslationMemoryRepository // `ai/translate`: the hashes of what it wrote, per record, field and language
  | RecordEvidenceRequirements // the storage, and the evidence a record deleted for good takes
  | MediaStepRequirements // the image transform and the audio remux the `file` steps run
  | DocumentRenderer
  | SvgRasterizer
  | PdfToolkit
  | PdfEditor
  | OfficeConverter
  | SpeechService
  | LinkRepository
  | ServerOrigin
  | AuditLogRepository
  | EmailStepRequirements // the sender, and the CSS inliner a templated body runs
  | AiComputeStatusRepository
  | RefinementPacing // the pace the refinements a record step's write starts reach the provider at
  | AutomationFiberBridge // the sandbox's Promise boundary; the tracked background (AI compute, events)
  | KeyedTurns // the line of a record a step writes: its events start their automations in write order
  | OAuthTokenClient
  | ConfigAccountProvisioner
  | OAuthClientRegistrar
  | InstanceSupervisor
  | HostResources // `instance/hostResources`: one statfs per managed directory, memory and CPUs
  | AppSelfSeeder // `app/seed`: the seeder `sovrium start` installs
  | BrowserStepRequirements
  | ComputerHost // `computer/*`: the desktop app's channel, the OS adapters and the runs' keep-awake holds
  | AgentToolRequirements // an `ai:agent` step's tool calls go through the agent's gates
  | SignatureStepRequirements // `signature/send` and `signature/cancel`: requests, intake
  | HourlySendCounts // the server's counts behind the approval-email and sms hourly ceilings
  | SecretStore // the operator's store, read before a run's first step for its `fromStore` variables
  | FileTransfer // `transfer/*`: one request to an SFTP or FTP-over-TLS server
  | SshCommand // `ssh/command`: one command on a declared SSH host
  | AutomationScheduler // a step in flight stops when its run is cancelled
  | AutomationChainWritesRepository // the records a mail-started chain wrote, kept on its root
  | RunHistoryJudge // what a run hides, judged as its page judges it: its error as it ends, the email of a request

/** Combined service requirement for the run-loop entry points. */
export type RunRequirements =
  | StepRequirements
  | AutomationRepository
  | AutomationRunRepository
  | AutomationUnkeptRunRepository // the runs counted rather than kept, per automation and hour
  | AutomationRunOutcomeRepository // the failure history the post-run alert and auto-pause read
  | FailureAlertHoldBack // the alert's hold-back for a failure the history did not record
  | AutomationScheduler // the per-automation admission cap; the registry a cancel reaches
