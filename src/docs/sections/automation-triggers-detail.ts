/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  AutomationCallTriggerSchema,
  AutomationFailureTriggerSchema,
  CommentTriggerFilterSchema,
  CommentTriggerSchema,
  CronTriggerSchema,
  FormTriggerSchema,
} from '@/domain/models/app/automations/trigger'
import automationButtonsBody from '@/domain/models/app/automations/trigger/automation-buttons.docs.md' with { type: 'file' }
import calledFailureBody from '@/domain/models/app/automations/trigger/called-failure-triggers.docs.md' with { type: 'file' }
import commentTriggerBody from '@/domain/models/app/automations/trigger/comment-trigger.docs.md' with { type: 'file' }
import cronTriggerBody from '@/domain/models/app/automations/trigger/cron-trigger.docs.md' with { type: 'file' }
import formTriggerBody from '@/domain/models/app/automations/trigger/form-trigger.docs.md' with { type: 'file' }
import inboundEmailDataBody from '@/domain/models/app/automations/trigger/inbound-email-data.docs.md' with { type: 'file' }
import inboundEmailRetentionBody from '@/domain/models/app/automations/trigger/inbound-email-retention.docs.md' with { type: 'file' }
import inboundEmailSafetyBody from '@/domain/models/app/automations/trigger/inbound-email-safety.docs.md' with { type: 'file' }
import recordTransitionsBody from '@/domain/models/app/automations/trigger/record-transitions.docs.md' with { type: 'file' }
import recordLoopsBody from '@/domain/models/app/automations/trigger/record-trigger-loops.docs.md' with { type: 'file' }
import telemetryRunDataBody from '@/domain/models/app/automations/trigger/telemetry-run-data.docs.md' with { type: 'file' }
import webhookResponseBody from '@/domain/models/app/automations/trigger/webhook-response.docs.md' with { type: 'file' }
import webhookSignaturesBody from '@/domain/models/app/automations/trigger/webhook-signatures.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Triggers articles split out of the per-trigger articles, one request
 * each: transitions, loops, comments, schedules, answers, signatures,
 * telemetry data, forms, buttons, sub-workflows and inbound mail. Their own
 * module so `automation-triggers.ts` stays under its line ceiling.
 */
export const triggerDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'trigger-record-transitions',
    title: 'Record Transitions and Views',
    description:
      "Start an automation once when a record changes to a value, or when a write brings a record into a view's filter.",
    keywords: ['sovrium', 'previousRecord', 'transition', 'enter', 'view trigger', 'only once'],
    order: 5100.2,
    sidebarLabel: 'Transitions & Views',
    body: recordTransitionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'trigger-record-loops',
    title: 'Record Trigger Loops and Hidden Fields',
    description:
      "When an automation's own writes start other automations, which loops are refused or stopped, and which fields a record trigger never hands a run.",
    keywords: ['sovrium', 'automation loop', 'chain', '409', 'hidden field', 'record trigger'],
    order: 5100.4,
    sidebarLabel: 'Loops & Hidden Fields',
    body: recordLoopsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-TRIGGERS-RECORD-DATA-PERMISSIONS'],
  }),
  defineArticle({
    slug: 'trigger-comment',
    title: 'Comment Trigger',
    description:
      'Start an automation when someone comments on a record, with filters for mentions, replies and moderation, and the addresses of the people mentioned.',
    keywords: [
      'sovrium',
      'comment trigger',
      'mentionsOnly',
      'topLevelOnly',
      'respectReadPermissions',
      'mentionedEmails',
      'moderation',
    ],
    order: 5100.6,
    sidebarLabel: 'Comment',
    body: commentTriggerBody,
    documents: [CommentTriggerSchema, CommentTriggerFilterSchema],
    stories: [
      'US-AUTOMATIONS-TRIGGERS-COMMENT-EVENT-TOP-ROLE-READ-GATE',
      'US-AUTOMATIONS-TRIGGERS-COMMENT-POSTED',
    ],
  }),
  defineArticle({
    slug: 'trigger-cron',
    title: 'Scheduled Automations',
    description:
      "Run an automation on a schedule, written as a cron expression or in plain English, in the business's timezone.",
    keywords: ['sovrium', 'cron trigger', 'schedule', 'every weekday', 'timezone', 'recurring'],
    order: 5110.2,
    sidebarLabel: 'Schedule',
    body: cronTriggerBody,
    documents: [CronTriggerSchema],
    stories: ['US-AUTOMATIONS-TRIGGERS-SCHEDULE'],
  }),
  defineArticle({
    slug: 'trigger-webhook-response',
    title: 'Webhook Answers',
    description:
      "What a webhook's caller gets back: waiting for the run, answering at once, or answering with data the steps computed.",
    keywords: [
      'sovrium',
      'webhook response',
      'respondImmediately',
      '202',
      'ETag',
      'revealWriteOnly',
    ],
    order: 5110.4,
    sidebarLabel: 'Webhook Answers',
    body: webhookResponseBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'trigger-webhook-signatures',
    title: 'Webhook Signatures',
    description:
      "Check a provider's signed webhook (Stripe, Slack, Svix, Shopify, Calendly, Paddle or your own layout) and answer Meta's subscription handshake.",
    keywords: ['sovrium', 'hmac', 'signature', 'stripe', 'svix', 'hmac-timestamp', 'verification'],
    order: 5111.5,
    sidebarLabel: 'Webhook Signatures',
    body: webhookSignaturesBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-TRIGGERS-WEBHOOK-SIGNATURES',
      'US-AUTOMATIONS-TRIGGERS-WEBHOOK-VERIFICATION',
    ],
  }),
  defineArticle({
    slug: 'trigger-telemetry-data',
    title: 'Telemetry Run Data',
    description:
      "What a telemetry automation's run reads: one Sentry event or transaction, or every OTLP log record of a request, and the sender's row.",
    keywords: ['sovrium', 'sentry event', 'transaction', 'OTLP logs', 'trigger.project'],
    order: 5115.5,
    sidebarLabel: 'Telemetry Data',
    body: telemetryRunDataBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'trigger-inbound-email-data',
    title: 'Inbound Email Data',
    description:
      'Which relayed emails start no run and why, what a run reads of a message, and which attachments are stored.',
    keywords: ['sovrium', 'inbound email', 'skip reason', 'auto-reply', 'attachments', 'threadId'],
    order: 5117.2,
    sidebarLabel: 'Email Data',
    body: inboundEmailDataBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'trigger-inbound-email-safety',
    title: 'Inbound Email Safety',
    description:
      'A relayed sender is a claim until your mail server verifies it, an agent acting on mail waits for a person, and a message never picks where the app sends.',
    keywords: ['sovrium', 'DMARC', 'sender.verified', 'agentAllow', 'prompt injection'],
    order: 5117.4,
    sidebarLabel: 'Email Safety',
    body: inboundEmailSafetyBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'trigger-inbound-email-retention',
    title: 'Inbound Email Retention',
    description:
      'How long relayed emails and their runs are kept, and how an administrator exports or erases the mail of one address.',
    keywords: ['sovrium', 'retentionDays', 'GDPR', 'export', 'erase', 'inbound mail'],
    order: 5117.6,
    sidebarLabel: 'Email Retention',
    body: inboundEmailRetentionBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'trigger-form',
    title: 'Form Submission Trigger',
    description:
      'Start an automation each time a declared form is submitted, on whichever page it appears, with the values and the submitter.',
    keywords: ['sovrium', 'form trigger', 'form submission', 'contact form'],
    order: 5120.5,
    sidebarLabel: 'Form',
    body: formTriggerBody,
    documents: [FormTriggerSchema],
    stories: ['US-AUTOMATIONS-TRIGGERS-FORM'],
  }),
  defineArticle({
    slug: 'trigger-automation-buttons',
    title: 'Automation Buttons on Pages',
    description:
      'Put a button on a page that runs a manual automation, waits for it, and shows how it ended.',
    keywords: ['sovrium', 'button', 'action automation', 'await', 'toast'],
    order: 5130.2,
    sidebarLabel: 'Buttons',
    body: automationButtonsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'trigger-called-failure',
    title: 'Called and Failure Triggers',
    description:
      'An automation other automations call as a sub-workflow, and one that runs after a watched automation fails.',
    keywords: ['sovrium', 'automation-call', 'automation-failure', 'sub-workflow', 'maxDepth'],
    order: 5130.4,
    sidebarLabel: 'Called & Failure',
    body: calledFailureBody,
    documents: [AutomationCallTriggerSchema, AutomationFailureTriggerSchema],
    stories: [
      'US-AUTOMATIONS-TRIGGERS-AUTOMATION-CALL',
      'US-AUTOMATIONS-TRIGGERS-AUTOMATION-FAILURE',
    ],
  }),
]
