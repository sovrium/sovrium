/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The store failures an admin read can surface and the services it may
 * require, across every area of the admin read registry. The server's domain
 * layer provides all of them; a new area appends its own here.
 */

import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type {
  BootLedgerDatabaseError,
  BootLedgerRepository,
} from '@/application/ports/repositories/admin/boot-ledger-repository'
import type { StorageFootprintRepository } from '@/application/ports/repositories/admin/storage-footprint-repository'
import type {
  AdminSearchDatabaseError,
  AdminSearchRepository,
} from '@/application/ports/repositories/admin-search-repository'
import type {
  AdminAgentConversationsDatabaseError,
  AdminAgentConversationsRepository,
} from '@/application/ports/repositories/agents/admin-agent-conversations-repository'
import type { AnalyticsRepository } from '@/application/ports/repositories/analytics/analytics-repository'
import type {
  AccountDatabaseError,
  AccountRepository,
} from '@/application/ports/repositories/auth/account-repository'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type {
  InvitationTokenDatabaseError,
  InvitationTokenRepository,
} from '@/application/ports/repositories/auth/invitation-token-repository'
import type {
  OAuthConnectionError,
  OAuthConnectionRepository,
} from '@/application/ports/repositories/auth/oauth-connection-repository'
import type { OrganizationMemberDatabaseError } from '@/application/ports/repositories/auth/organization-member-repository'
import type {
  OrganizationDatabaseError,
  OrganizationRepository,
} from '@/application/ports/repositories/auth/organization-repository'
import type { OrganizationTeamRepository } from '@/application/ports/repositories/auth/organization-team-repository'
import type {
  UserAccessDatabaseError,
  UserAccessRepository,
} from '@/application/ports/repositories/auth/user-access-repository'
import type {
  AdminAutomationsDatabaseError,
  AdminAutomationsRepository,
} from '@/application/ports/repositories/automations/admin-automations-repository'
import type {
  AutomationPauseDatabaseError,
  AutomationPauseRepository,
} from '@/application/ports/repositories/automations/automation-pause-repository'
import type {
  AutomationRunDatabaseError,
  AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import type { AutomationUnkeptRunRepository } from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import type {
  SubmissionRunsDatabaseError,
  SubmissionRunsRepository,
} from '@/application/ports/repositories/automations/submission-runs-repository'
import type {
  AdminBucketFilesDatabaseError,
  AdminBucketFilesRepository,
} from '@/application/ports/repositories/buckets/admin-bucket-files-repository'
import type { CommandSearchRepository } from '@/application/ports/repositories/command-search-repository'
import type {
  ConnectionDatabaseError,
  ConnectionRepository,
} from '@/application/ports/repositories/connections/connection-repository'
import type {
  ConnectionTokenDatabaseError,
  ConnectionTokenRepository,
} from '@/application/ports/repositories/connections/connection-token-repository'
import type {
  DesignSystemShareDatabaseError,
  DesignSystemShareRepository,
} from '@/application/ports/repositories/design/design-system-share-repository'
import type {
  AdminFormsDatabaseError,
  AdminFormsRepository,
} from '@/application/ports/repositories/forms/admin-forms-repository'
import type {
  LinkDbError,
  LinkRepository,
} from '@/application/ports/repositories/links/link-repository'
import type { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { DynamicRecordRepository } from '@/application/ports/repositories/tables/dynamic-record-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type {
  TablesOverviewError,
  TablesOverviewRepository,
} from '@/application/ports/repositories/tables/tables-overview-repository'
import type {
  UsersDirectoryDatabaseError,
  UsersDirectoryRepository,
} from '@/application/ports/repositories/tables/users-directory-repository'
import type {
  UsersOverviewDatabaseError,
  UsersOverviewRepository,
} from '@/application/ports/repositories/tables/users-overview-repository'
import type { AdminReadHost } from '@/application/ports/services/admin-read-host'
import type { CSSCompilationError, CSSCompiler } from '@/application/ports/services/css-compiler'
import type {
  DesignKitAssetReadError,
  DesignKitAssets,
} from '@/application/ports/services/design-kit-assets'
import type { EmailCssInliner } from '@/application/ports/services/email-css-inliner'
import type { EngineReleases } from '@/application/ports/services/engine-releases'
import type { InstanceHealthProbe } from '@/application/ports/services/instance-health-probe'
import type { LocalAiProbe } from '@/application/ports/services/local-ai-probe'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { PageRenderer } from '@/application/ports/services/page-renderer'
import type { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { TemplateEngine } from '@/application/ports/services/template-engine'
import type { AdminAttentionServices } from '@/application/use-cases/admin/attention'
import type { AdminOverviewServices } from '@/application/use-cases/admin/overview'
import type { DatabaseError, UncompilableFilterOperatorError } from '@/domain/errors'
import type { Logger } from '@/infrastructure/logging/logger'

/** The store failures an admin read can surface. Extend as areas join. */
export type AdminReadError =
  | AdminAutomationsDatabaseError
  | AutomationPauseDatabaseError
  | AutomationRunDatabaseError
  | SubmissionRunsDatabaseError
  | AuthDatabaseError
  | BootLedgerDatabaseError
  | AdminSearchDatabaseError
  | TablesOverviewError
  | LinkDbError
  | ConnectionDatabaseError
  | ConnectionTokenDatabaseError
  | AdminBucketFilesDatabaseError
  | AdminAgentConversationsDatabaseError
  | AdminFormsDatabaseError
  | UsersOverviewDatabaseError
  | UsersDirectoryDatabaseError
  | InvitationTokenDatabaseError
  | DesignSystemShareDatabaseError
  | AccountDatabaseError
  | UserAccessDatabaseError
  | OAuthConnectionError
  | OrganizationDatabaseError
  | OrganizationMemberDatabaseError
  | CSSCompilationError
  | DesignKitAssetReadError
  | DatabaseError
  | UncompilableFilterOperatorError

/** The services an admin read requires. Extend as areas join. */
export type AdminReadServices =
  | OrganizationBoundary
  | AdminAutomationsRepository
  | AutomationRunRepository
  | RunHistoryJudge
  | AutomationPauseRepository
  | AutomationUnkeptRunRepository
  | SubmissionRunsRepository
  | AuthRepository
  | AuditLogRepository
  | BootLedgerRepository
  | TablesOverviewRepository
  | AdminSearchRepository
  | CommandSearchRepository
  | AdminOverviewServices
  | AdminAttentionServices
  | AdminReadHost
  | InstanceHealthProbe
  | EngineReleases
  | LinkRepository
  | AnalyticsRepository
  | ConnectionRepository
  | ConnectionTokenRepository
  | AdminBucketFilesRepository
  | StorageService
  | StorageFootprintRepository
  | LocalAiProbe
  | TemplateEngine
  | EmailCssInliner
  | Logger
  | AdminAgentConversationsRepository
  | AdminFormsRepository
  | UsersOverviewRepository
  | UsersDirectoryRepository
  | InvitationTokenRepository
  | OrganizationTeamRepository
  | OrganizationRepository
  | DesignSystemShareRepository
  | AccountRepository
  | UserAccessRepository
  | OAuthConnectionRepository
  | TableRepository
  | DataSourceRepository
  | PageRenderer
  | CSSCompiler
  | DesignKitAssets
  | SignatureRequestRepository
  | TableRepository
  | DataSourceRepository
  | DynamicRecordRepository
