/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { rowsElsewhereStep } from '@/application/use-cases/auth/erase-rows-elsewhere'
import { warnComputerAgents } from '@/infrastructure/computer/computer-agent-warnings'
import { logHourlyMaintenance } from '@/infrastructure/scheduling/hourly-maintenance'
import { registerAccountPurgeScheduler } from '@/infrastructure/scheduling/register-account-purge'
import { registerActivityLogRetentionScheduler } from '@/infrastructure/scheduling/register-activity-log-retention'
import { registerAnalyticsRetentionScheduler } from '@/infrastructure/scheduling/register-analytics-retention'
import { registerApprovalExpiryScheduler } from '@/infrastructure/scheduling/register-approval-expiry'
import { registerApprovalReminderScheduler } from '@/infrastructure/scheduling/register-approval-reminders'
import { registerAuthExpiredRowsSweepScheduler } from '@/infrastructure/scheduling/register-auth-expired-rows-sweep'
import { registerAutomationRunRetentionScheduler } from '@/infrastructure/scheduling/register-automation-run-retention'
import { registerBookingLinkSweepScheduler } from '@/infrastructure/scheduling/register-booking-link-sweep'
import { registerBrowserArtifactSweepScheduler } from '@/infrastructure/scheduling/register-browser-artifact-sweep'
import { registerConfidentialRunSweepScheduler } from '@/infrastructure/scheduling/register-confidential-run-sweep'
import { registerCredentialRequestSweepScheduler } from '@/infrastructure/scheduling/register-credential-request-sweep'
import { registerCronAutomations } from '@/infrastructure/scheduling/register-cron-automations'
import { registerDelayedRunResumeScheduler } from '@/infrastructure/scheduling/register-delayed-run-resume'
import { registerFailureRollupScheduler } from '@/infrastructure/scheduling/register-failure-rollup'
import { registerFolderTriggers } from '@/infrastructure/scheduling/register-folder-triggers'
import { registerFormDraftExpiryScheduler } from '@/infrastructure/scheduling/register-form-draft-expiry'
import { registerFormOpeningSweepScheduler } from '@/infrastructure/scheduling/register-form-opening-sweep'
import { registerGuestAccountSweepScheduler } from '@/infrastructure/scheduling/register-guest-account-sweep'
import { registerHeldCallExpiryScheduler } from '@/infrastructure/scheduling/register-held-call-expiry'
import { registerHeldRunSweepScheduler } from '@/infrastructure/scheduling/register-held-run-sweep'
import { registerInboundEmailSweepScheduler } from '@/infrastructure/scheduling/register-inbound-email-sweep'
import { registerMaterializedViewRefreshScheduler } from '@/infrastructure/scheduling/register-materialized-view-refresh'
import { registerRecordTemplateScheduler } from '@/infrastructure/scheduling/register-record-templates'
import { registerRefinementResume } from '@/infrastructure/scheduling/register-refinement-resume'
import { registerSignatureEvidenceSweepScheduler } from '@/infrastructure/scheduling/register-signature-evidence-sweep'
import { registerSignatureRequestSweepScheduler } from '@/infrastructure/scheduling/register-signature-request-sweep'
import { registerStuckRunSweepScheduler } from '@/infrastructure/scheduling/register-stuck-run-sweep'
import { registerTableRetentionScheduler } from '@/infrastructure/scheduling/register-table-retention'
import { registerWebhookOutboxScheduler } from '@/infrastructure/scheduling/register-webhook-outbox'
import {
  registerWeeklyDigestScheduler,
  runWeeklyDigestCatchUp,
} from '@/infrastructure/scheduling/register-weekly-digest'
import { warnUnqualifiedRunAsAccounts } from '@/infrastructure/scheduling/warn-run-as-accounts'
import { fireAgentSchedule } from '@/infrastructure/server/compose-hono-app'
import { registerAgentSchedules } from '@/infrastructure/server/register-agent-schedules'
import type { App } from '@/domain/models/app'

/**
 * Post-bind arm-ups: cron-triggered automations, scheduled agents, and the GDPR Art. 17
 * erasure sweep (hourly; without it, scheduled account erasures would never complete in
 * production — see register-account-purge.ts). Agent schedules were decoded and echoed back
 * for as long as agents have shipped but never armed; without this line `agent.schedule.cron`
 * is a promise the binary does not keep — see register-agent-schedules.ts.
 *
 * Every registrar arms its jobs on the ONE `CronScheduler` the domain runtime carries.
 * None may `Effect.provide(CronSchedulerLive)` for itself, because the scheduler is scoped:
 * one provide each would be one registry per scope, each closing (and interrupting its
 * jobs) the instant its own registration returned. Providing the resolved domain context
 * instead is one build, one registry, one scope — the server's.
 */
export const registerPostBindSchedulers = (app: App) =>
  Effect.all([
    registerCronAutomations(app),
    // Folder triggers: each folder looked at once now (awaited, so a file written after
    // the banner is never taken for one already there), then on its own clock.
    registerFolderTriggers(app),
    // What the agents' computer tools cannot do on this engine, said once.
    warnComputerAgents(app),
    registerAgentSchedules(app, fireAgentSchedule),
    // Outside rows go before their account, so the sweep asks first whether the account may go.
    Effect.flatMap(rowsElsewhereStep(app), (step) => registerAccountPurgeScheduler(app, step)),
    // Guest accounts unused for `deleteAfter`, erased: at boot (awaited), then hourly.
    registerGuestAccountSweepScheduler(app),
    registerActivityLogRetentionScheduler,
    // Analytics events past `analytics.retentionDays`: daily at 03:20, never on a request.
    registerAnalyticsRetentionScheduler(app),
    registerTableRetentionScheduler(app),
    // Repeating record templates: every minute, each template at the minutes its cron names.
    registerRecordTemplateScheduler(app),
    // Materialized views recomputed on their `refresh.schedule` (PostgreSQL only).
    registerMaterializedViewRefreshScheduler(app),
    // Old runs deleted daily; those naming an erased person emptied, at boot and daily.
    registerAutomationRunRetentionScheduler(app),
    registerAuthExpiredRowsSweepScheduler,
    registerFailureRollupScheduler(app),
    registerStuckRunSweepScheduler(app),
    registerWebhookOutboxScheduler(app),
    // Approval timeouts: a boot sweep for the requests that expired while
    // the server was stopped — forked on the scheduler's scope, since a
    // resumed run's tail can take minutes and must not hold the banner —
    // then one every minute. Post-bind, because an `onTimeout: approve`
    // resumes its run through this runtime.
    registerApprovalExpiryScheduler(app),
    // Calls agents hold past their deadline, and what closed ones still kept: at boot, then every minute.
    registerHeldCallExpiryScheduler(app),
    registerApprovalReminderScheduler(app), // reminders of pending approvals, every minute
    warnUnqualifiedRunAsAccounts(app), // a warning per `runAs` address no usable account holds
    // AI-field refinements a stopped server left owed: at boot, in the background.
    registerRefinementResume(app),
    // Runs parked on a long wait: at boot for those due, then every minute.
    registerDelayedRunResumeScheduler(app),
    registerSignatureRequestSweepScheduler(app), // overdue or unfinished signing requests
    registerSignatureEvidenceSweepScheduler(app), // signing evidence past its `evidence.keep`
    // Browser screenshots past BROWSER_ARTIFACT_RETENTION_DAYS: at boot, then daily.
    registerBrowserArtifactSweepScheduler(app),
    // Saved form drafts past their resume link's life: at boot, then hourly.
    registerFormDraftExpiryScheduler(app),
    // Forms an `event: opened` trigger watches, and opening runs still queued: at boot, then every 15 s.
    registerFormOpeningSweepScheduler(app),
    registerBookingLinkSweepScheduler(app), // links of bookings that started: at boot, then daily
    // Ended confidential runs still holding a value (a failed withhold): at boot, then hourly.
    registerConfidentialRunSweepScheduler(app),
    // Runs flood protection held past SOVRIUM_AUTOMATION_HELD_RUN_DAYS: at boot, then hourly.
    registerHeldRunSweepScheduler(app),
    // Connection credential requests past their expiry: at boot, then hourly.
    registerCredentialRequestSweepScheduler(app),
    // Received email past its trigger's retention, with its files and runs: at boot, then hourly.
    registerInboundEmailSweepScheduler(app),
    // One line: the minute of the hour the hourly jobs above share, naming
    // those that apply to this app; none when no hourly job applies.
    logHourlyMaintenance(app),
    registerWeeklyDigestScheduler(app),
    // The weekly summary's boot catch-up: one summary for a week missed
    // while the server was down. Post-bind, because it reads every domain
    // the summary covers — the app's own tables included — through this
    // runtime; awaited (the list runs in sequence), so a summary it sends
    // has gone out by the time the banner says the boot is complete. It
    // cannot fail the boot.
    runWeeklyDigestCatchUp(app),
  ])
