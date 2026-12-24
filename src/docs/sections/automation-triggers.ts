/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  AuthTriggerSchema,
  EmailTriggerSchema,
  ManualTriggerSchema,
  RecordTriggerSchema,
  WebhookTriggerSchema,
} from '@/domain/models/app/automations/trigger'
import triggerAuthFormBody from '@/domain/models/app/automations/trigger/auth-form-triggers.docs.md' with { type: 'file' }
import triggerEmailBody from '@/domain/models/app/automations/trigger/email-triggers.docs.md' with { type: 'file' }
import triggerManualChainedBody from '@/domain/models/app/automations/trigger/manual-chained-triggers.docs.md' with { type: 'file' }
import triggerRecordCommentBody from '@/domain/models/app/automations/trigger/record-comment-triggers.docs.md' with { type: 'file' }
import triggerWebhookAuthBody from '@/domain/models/app/automations/trigger/webhook-authentication.docs.md' with { type: 'file' }
import triggerWebhookCronBody from '@/domain/models/app/automations/trigger/webhook-cron-triggers.docs.md' with { type: 'file' }
import triggerWebhookFunctionBody from '@/domain/models/app/automations/trigger/webhook-function-endpoints.docs.md' with { type: 'file' }
import triggerWebhookTelemetryBody from '@/domain/models/app/automations/trigger/webhook-telemetry-triggers.docs.md' with { type: 'file' }
import { isRegroupedAutomationArticle } from './automation-groups'
import { triggerDetailArticles } from './automation-triggers-detail'
import { folderTriggerArticles } from './automation-triggers-folder'
import { defineArticle, defineSection } from './define'

export const automationTriggers = defineSection({
  slug: 'automation-triggers',
  title: 'Triggers',
  order: 5100,
  tab: 'automations',
  articles: [
    defineArticle({
      slug: 'trigger-record-comment',
      title: 'Record & Comment Triggers',
      description:
        'Start an automation when a record of a table is created, changed, deleted or restored, with the fields to watch and the condition the record must meet.',
      keywords: [
        'sovrium',
        'record trigger',
        'watchFields',
        'create update delete',
        'trigger condition',
        'comment trigger',
        'respectReadPermissions',
        'mentionsOnly',
        'topLevelOnly',
        'moderation',
        'mentionedEmails',
        'notify mentioned users',
      ],
      order: 5100,
      sidebarLabel: 'Record & Comment',
      body: triggerRecordCommentBody,
      documents: [RecordTriggerSchema],
      stories: [
        'US-AUTOMATIONS-TRIGGERS-RECORD',
        'US-AUTOMATIONS-TRIGGERS-RECORD-CONDITION-FIELDS',
      ],
    }),
    defineArticle({
      slug: 'trigger-webhook-cron',
      title: 'Webhook & Cron Triggers',
      description:
        "Start an automation when another system calls the app's webhook address: methods, deduplication, rate limits, and what the run reads of the request.",
      keywords: [
        'sovrium',
        'webhook trigger',
        'inbound HTTP',
        'hmac',
        'bearer',
        'apiKey',
        'deduplicationKey',
        'rateLimit',
        'respondImmediately',
        'cron trigger',
        'cron expression',
        'timezone',
      ],
      order: 5110,
      sidebarLabel: 'Webhook & Cron',
      body: triggerWebhookCronBody,
      documents: [WebhookTriggerSchema],
      stories: ['US-AUTOMATIONS-TRIGGERS-WEBHOOK'],
    }),
    defineArticle({
      slug: 'trigger-webhook-auth',
      title: 'Webhook Authentication',
      description:
        "Checking who calls a webhook: a shared secret, a provider's signature, a signed-in session, and a provider's subscription handshake.",
      keywords: [
        'sovrium',
        'webhook auth',
        'hmac',
        'signature',
        'stripe',
        'svix',
        'session',
        'apiKey',
        'verification',
      ],
      order: 5111,
      sidebarLabel: 'Webhook Authentication',
      body: triggerWebhookAuthBody,
      documents: [],
      stories: ['US-AUTOMATIONS-TRIGGERS-WEBHOOK-SESSION'],
    }),
    defineArticle({
      slug: 'trigger-webhook-function',
      title: 'Function Endpoints',
      description:
        'Serve an automation at your own address under /fn/ and answer with what its steps computed: explicit auth, CORS, a 1 MB body and a 30-second run.',
      keywords: [
        'sovrium',
        'function endpoint',
        'serverless function',
        'edge function',
        'path',
        'auth public',
        'cors origins',
        'webhook response',
        'runTypescript',
      ],
      order: 5112,
      sidebarLabel: 'Function Endpoints',
      body: triggerWebhookFunctionBody,
      documents: [],
      stories: ['US-AUTOMATIONS-TRIGGERS-WEBHOOK-FUNCTION'],
    }),
    defineArticle({
      slug: 'trigger-webhook-telemetry',
      title: 'Telemetry Ingest',
      description:
        'Receive errors, transactions and logs from a Sentry-compatible client or OpenTelemetry exporter on a webhook trigger, keyed per sender, with a project budget.',
      keywords: [
        'sovrium',
        'telemetry ingest',
        'protocol',
        'sentry envelope',
        'SENTRY_DSN',
        'OTLP logs',
        'OpenTelemetry',
        'projectKey',
        'error tracking',
        'performance monitoring',
        'rateLimit per project',
      ],
      order: 5115,
      sidebarLabel: 'Telemetry Ingest',
      body: triggerWebhookTelemetryBody,
      documents: [],
      stories: ['US-AUTOMATIONS-TRIGGERS-WEBHOOK-TELEMETRY'],
    }),
    defineArticle({
      slug: 'trigger-email',
      title: 'Email Trigger',
      description:
        'Start an automation from each email your own mail server relays: sanitised HTML, typed attachments, loop protection, and a sender only your server verifies.',
      keywords: [
        'sovrium',
        'email trigger',
        'inbound email',
        'received email',
        'mail relay',
        'message/rfc822',
        'Postfix pipe',
        'auto-reply',
        'bounce',
        'DMARC',
        'Authentication-Results',
        'authservId',
        'attachments',
      ],
      order: 5117,
      sidebarLabel: 'Email',
      body: triggerEmailBody,
      documents: [EmailTriggerSchema],
      stories: ['US-AUTOMATIONS-TRIGGERS-EMAIL'],
    }),
    defineArticle({
      slug: 'trigger-auth-form',
      title: 'Auth & Form Triggers',
      description:
        'Start an automation on a sign-up, a sign-in, a sign-out, a password reset, a verified address or an accepted invitation.',
      keywords: [
        'sovrium',
        'auth trigger',
        'signUp',
        'signIn',
        'signOut',
        'passwordReset',
        'emailVerified',
        'invitationAccepted',
        'form trigger',
        'forms name',
        'form submission',
        'onboarding automation',
      ],
      order: 5120,
      sidebarLabel: 'Auth & Form',
      body: triggerAuthFormBody,
      documents: [AuthTriggerSchema],
      stories: ['US-AUTOMATIONS-TRIGGERS-AUTH'],
    }),
    defineArticle({
      slug: 'trigger-manual-chained',
      title: 'Manual, Sub-Automation & Failure Triggers',
      description:
        'Run an automation on demand: from the chat, the MCP tool or its endpoint, with the input the caller gives and the role it needs.',
      keywords: [
        'sovrium',
        'manual trigger',
        'requiredRole',
        'inputSchema',
        'MCP tool',
        'automation-call trigger',
        'sub-workflow',
        'automation-failure trigger',
        'failure handling',
        'maxDepth',
      ],
      order: 5130,
      sidebarLabel: 'Manual & Chained',
      body: triggerManualChainedBody,
      documents: [ManualTriggerSchema],
      stories: ['US-AUTOMATIONS-TRIGGERS-MANUAL', 'US-SECURITY-AUTOMATION-ENTRY-POINT-GATES'],
    }),
    ...triggerDetailArticles.filter((article) => !isRegroupedAutomationArticle(article)),
    ...folderTriggerArticles,
  ],
})
