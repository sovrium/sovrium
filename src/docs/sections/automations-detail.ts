/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import automationOrganizationRunsBody from '@/domain/models/app/automations/automation-organization-runs.docs.md' with { type: 'file' }
import automationOrganizationsBody from '@/domain/models/app/automations/automation-organizations.docs.md' with { type: 'file' }
import automationPausingBody from '@/domain/models/app/automations/automation-pausing.docs.md' with { type: 'file' }
import failureAlertEmailsBody from '@/domain/models/app/automations/failure-alert-emails.docs.md' with { type: 'file' }
import formOpeningConfigBody from '@/domain/models/app/automations/form-opening-config-triggers.docs.md' with { type: 'file' }
import runAccessBody from '@/domain/models/app/automations/run-access.docs.md' with { type: 'file' }
import runIdentityConcurrencyBody from '@/domain/models/app/automations/run-identity-concurrency.docs.md' with { type: 'file' }
import runReplayCancelBody from '@/domain/models/app/automations/run-replay-cancel.docs.md' with { type: 'file' }
import runRollbackBody from '@/domain/models/app/automations/run-rollback.docs.md' with { type: 'file' }
import templateDateHelpersBody from '@/domain/models/app/automations/template-date-helpers.docs.md' with { type: 'file' }
import templateListHelpersBody from '@/domain/models/app/automations/template-list-helpers.docs.md' with { type: 'file' }
import templateLogicHelpersBody from '@/domain/models/app/automations/template-logic-helpers.docs.md' with { type: 'file' }
import templateNumberHelpersBody from '@/domain/models/app/automations/template-number-helpers.docs.md' with { type: 'file' }
import templatePartialsBody from '@/domain/models/app/automations/template-partials.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Automations articles split out of the overviews, one request each. Their
 * own module so `automations.ts` stays under its line ceiling.
 */
export const automationDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-run-identity',
    title: 'Run Identity and Concurrency',
    description:
      "Which account an automation's run acts as, how many runs go at once, and how a burst of starts is held for review.",
    keywords: ['sovrium', 'runAs', 'concurrency', 'floodProtection', 'held runs', 'one at a time'],
    order: 5000.5,
    sidebarLabel: 'Identity & Concurrency',
    body: runIdentityConcurrencyBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'trigger-form-opening-config',
    title: 'Form Opening and Config Triggers',
    description:
      'Start an automation when a form opens (to send invitations), or when a new configuration of the app is applied (to announce a publication).',
    keywords: ['sovrium', 'form opened', 'event: opened', 'config-applied', 'deploy announcement'],
    order: 5010.5,
    sidebarLabel: 'Form Opening & Config',
    body: formOpeningConfigBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'template-number-helpers',
    title: 'Number and Type Helpers',
    description:
      'The template helpers that compute and format numbers and amounts, and convert a value to a number, text or yes/no.',
    keywords: ['sovrium', 'formatCurrency', 'formatNumber', 'round', 'percentage', 'toNumber'],
    order: 5005.1,
    sidebarLabel: 'Number Helpers',
    body: templateNumberHelpersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'template-date-helpers',
    title: 'Date Helpers',
    description:
      'The template helpers that print, read, move and compare dates, with the pattern tokens and the timezone they use.',
    keywords: ['sovrium', 'formatDate', 'addDays', 'dateDiff', 'timezone', 'date pattern'],
    order: 5005.2,
    sidebarLabel: 'Date Helpers',
    body: templateDateHelpersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'template-list-helpers',
    title: 'List and Extraction Helpers',
    description:
      'The template helpers that read lists and objects, cut a list into groups, and pull an email, a URL, a number or a pattern out of a text.',
    keywords: ['sovrium', 'join', 'chunk', 'regex', 'extractEmail', 'matchAll'],
    order: 5005.3,
    sidebarLabel: 'List Helpers',
    body: templateListHelpersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'template-logic-helpers',
    title: 'Logic and Encoding Helpers',
    description:
      'The template helpers that choose between values, compare them, and encode a value for a URL, Base64, a digest or a one-time code.',
    keywords: ['sovrium', 'if', 'default', 'switch', 'urlEncode', 'base64', 'totp'],
    order: 5005.4,
    sidebarLabel: 'Logic Helpers',
    body: templateLogicHelpersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'template-partials',
    title: 'Partials, Word and Bucket Templates',
    description:
      'Share a block between document and email templates with partials and layouts, and what changes in a Word template or a template stored in a bucket.',
    keywords: ['sovrium', 'partials', 'layouts', 'word template', 'docx', 'bucket template'],
    order: 5006.5,
    sidebarLabel: 'Partials & Word',
    body: templatePartialsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-TEMPLATING-PARTIALS-AND-LAYOUTS'],
  }),
  defineArticle({
    slug: 'automation-run-replay',
    title: 'Replaying and Cancelling Runs',
    description:
      'Run a failed automation again from the step that failed, cancel a run still going, and answer the approvals a run waits on.',
    keywords: ['sovrium', 'replay', 'cancel', 'approve', 'triggerData', '409'],
    order: 5020.3,
    sidebarLabel: 'Replay & Cancel',
    body: runReplayCancelBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-run-access',
    title: 'Who May Read a Run',
    description:
      'Who may read, replay and cancel an automation run, what an approver sees of it, and what a run keeps after an account is erased.',
    keywords: ['sovrium', 'run access', 'approver', '404', 'erasure', 'valuesErasedAt'],
    order: 5020.6,
    sidebarLabel: 'Run Access',
    body: runAccessBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-organizations',
    title: 'Automations and Organizations',
    description:
      'Whose records an automation works on in an app serving several customer companies: the one that started it, or every one of them.',
    keywords: [
      'sovrium',
      'organizations: all',
      'trigger.organization',
      'multi-tenant',
      'onFailure',
      '404',
    ],
    order: 5020.8,
    sidebarLabel: 'Organizations',
    body: automationOrganizationsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-INSTANCE-AUTOMATIONS'],
  }),
  defineArticle({
    slug: 'automation-organization-runs',
    title: 'Runs and Approvals per Organization',
    description:
      'Who reads the runs of an automation, and who answers the approvals they ask, in an app serving several customer companies.',
    keywords: ['sovrium', 'organizations', 'approvals', 'runs', 'multi-tenant', '404'],
    order: 5020.9,
    sidebarLabel: 'Runs per Organization',
    body: automationOrganizationRunsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-pausing',
    title: 'Pausing Automations',
    description:
      'Stop an automation from starting new runs without changing the config, by hand from the console or automatically after repeated failures.',
    keywords: [
      'sovrium',
      'pause',
      'resume',
      'SOVRIUM_AUTOMATION_AUTOPAUSE',
      'consecutive failures',
    ],
    order: 5025.5,
    sidebarLabel: 'Pausing',
    body: automationPausingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-failure-alerts',
    title: 'Failure Alert Emails',
    description:
      "The email the instance's operators get when an automation fails for good, who receives it, and how to send it only once failures last.",
    keywords: [
      'sovrium',
      'failure email',
      'SOVRIUM_NOTIFY_TO',
      'afterConsecutiveFailures',
      'alerts',
    ],
    order: 5030.3,
    sidebarLabel: 'Failure Alerts',
    body: failureAlertEmailsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-rollback',
    title: "Undoing a Failed Run's Writes",
    description:
      'Give back the records a failed run created, changed or deleted, up to the last point you marked as kept.',
    keywords: ['sovrium', 'onFailure', 'rollback', 'flow/commit', 'undo'],
    order: 5030.6,
    sidebarLabel: 'Rollback',
    body: runRollbackBody,
    documents: [],
    stories: [],
  }),
]
