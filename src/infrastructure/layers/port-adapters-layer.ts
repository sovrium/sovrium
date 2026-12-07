/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import { AgentApprovalStoreLive } from '@/infrastructure/ai/agents/agent-approval-store-live'
import { ChatConfirmationsLive } from '@/infrastructure/ai/agents/chat-confirmations-live'
import { PersonAiRateLimiterLive } from '@/infrastructure/ai/agents/person-ai-rate-limiter-live'
import { KnowledgeIndexLive } from '@/infrastructure/ai/knowledge-index-live'
import { LocalAiProbeLive } from '@/infrastructure/ai/local-ai-probe-live'
import { DesignKitAssetsLive } from '@/infrastructure/assets/design-kit-assets-live'
import { EmbeddedManualLive } from '@/infrastructure/assets/embedded-manual-live'
import { AuthSecretLive } from '@/infrastructure/auth/auth-secret-live'
import { BreachedPasswordListLive } from '@/infrastructure/auth/breached-password-list-live'
import { SigningSessionSealLive } from '@/infrastructure/auth/signing-session-seal-live'
import { FailureAlertHoldBackLive } from '@/infrastructure/automations/failure-alert-hold-back-live'
import { DatabaseMigratorLive } from '@/infrastructure/database/drizzle/database-migrator-live'
import { AuditLogRepositoryLive } from '@/infrastructure/database/repositories/admin/audit-log-repository-live'
import { AutomationUnkeptRunRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-unkept-run-repository-live'
import { ReadModelFailureRepositoryLive } from '@/infrastructure/database/repositories/automations/read-model-failure-repository-live'
import { SubmissionRunsRepositoryLive } from '@/infrastructure/database/repositories/automations/submission-runs-repository-live'
import { RetentionSweepsLive } from '@/infrastructure/database/retention-sweeps-live'
import { EmailSenderLive } from '@/infrastructure/email/email-sender-live'
import { SubmissionRateLimiterLive } from '@/infrastructure/forms/submission-rate-limiter-live'
import { InstanceHealthProbeLive } from '@/infrastructure/process/instance-health-probe-live'
import { LiveConnectionsLive } from '@/infrastructure/realtime/live-connections-live'
import { RealtimeChannelsLive } from '@/infrastructure/realtime/realtime-channels-live'
import { ImageVariantCacheLive } from '@/infrastructure/storage/image-variant-cache-live'
import { UploadLedgerLive } from '@/infrastructure/storage/upload-ledger-live'
import { UploadSpoolsLive } from '@/infrastructure/storage/upload-spools-live'
import { TemplateEngineLive } from '@/infrastructure/templates/template-engine-live'

// The application-layer ports that took over a direct infrastructure import, one
// line each. All of them are `Layer.succeed`, so naming them costs the boot nothing.
// `createAppServicesLayer` (`app-services-layer.ts`) merges this set as one member.
//
//   - `AuditLogRepository` — the one audit funnel (`EmitAuditEvent`), reached by
//     the account-act recorder on Better Auth hooks and by every admin route.
//   - `EmailSender` — operator notices and the weekly digest; reads the SMTP
//     transport lazily, so a mail-less deployment pays nothing.
//   - `DatabaseMigrator` — the schema migration that precedes every boot.
//   - `LocalAiProbe` — the local-model reachability check behind
//     `ECO_AI_PROVIDER_PRECEDENCE=local-only`.
//   - `BreachedPasswordList` — the operator's breach list, probed at boot and
//     read by the password roads outside the auth engine.
//   - `SubmissionRateLimiter` — the public form-submission windows.
//   - `PersonAiRateLimiter` — a person's AI windows: chat, transcription, attachments, search.
//   - `TemplateEngine` — the console's read-only template preview.
//   - `DesignKitAssets` — the fonts the portable design-system bundle copies.
//   - `EmbeddedManual` — the manual an agent's `manual.search` / `manual.read` read;
//     the registry and the bodies are imported on first read, off the boot path.
//   - `AgentApprovalStore` — the agent runtime's paused turns, process state
//     every agent surface shares.
//   - `ChatConfirmations` — the chat's destructive writes awaiting the person's yes.
//   - `FailureAlertHoldBack` — the failure-alert hold-back kept in memory for
//     failures the run history did not record; read by the internal stuck-run
//     sweep and roll-up routes.
//   - `SubmissionRunsRepository` — the automation runs a form submission started.
//   - `InstanceHealthProbe` — the bounded probes behind the console's Instance card.
//   - `RetentionSweeps` / `KnowledgeIndex` — the retention and erasure sweeps and
//     the knowledge re-embed, for the routes that run them on demand.
//   - `AuthSecret` — the instance's signing secret a use-case keys a derived value with.
//   - `SigningSessionSeal` — the seal a signing session's cookie holds, keyed from that secret.
//   - `ImageVariantCache` — the in-memory image variants a write forgets for the object it removes.
//   - `LiveConnections` — the realtime connections a grant change closes.
//   - `UploadLedger` / `UploadSpools` — the uploads in progress and the spools they arrive in.
//   - `RealtimeChannels` — the realtime channels, recent table changes and page presence.
export const PortAdapters = Layer.mergeAll(
  AuthSecretLive,
  SigningSessionSealLive,
  ImageVariantCacheLive,
  LiveConnectionsLive,
  UploadLedgerLive,
  UploadSpoolsLive,
  RealtimeChannelsLive,
  RetentionSweepsLive,
  KnowledgeIndexLive,
  SubmissionRunsRepositoryLive,
  InstanceHealthProbeLive,
  DesignKitAssetsLive,
  EmbeddedManualLive,
  FailureAlertHoldBackLive,
  AgentApprovalStoreLive,
  ChatConfirmationsLive,
  AuditLogRepositoryLive,
  EmailSenderLive,
  DatabaseMigratorLive,
  LocalAiProbeLive,
  BreachedPasswordListLive,
  SubmissionRateLimiterLive,
  PersonAiRateLimiterLive,
  TemplateEngineLive,
  AutomationUnkeptRunRepositoryLive, // the runs the admin catalog and overview count without a row
  ReadModelFailureRepositoryLive // a code read model's failures, kept once per kind and hour
)
