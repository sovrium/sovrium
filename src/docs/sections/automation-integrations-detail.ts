/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  AnalyticsTrackActionSchema,
  CalendarExportIcsActionSchema,
  EmailStatsActionSchema,
  EmailSuppressActionSchema,
  EmailUnsuppressActionSchema,
  WebhookActionSchema,
} from '@/domain/models/app/automations/actions'
import aiAgentStepBody from '@/domain/models/app/automations/actions/ai-agent-step.docs.md' with { type: 'file' }
import aiExtractBody from '@/domain/models/app/automations/actions/ai-extract.docs.md' with { type: 'file' }
import aiTranscribeBody from '@/domain/models/app/automations/actions/ai-transcribe.docs.md' with { type: 'file' }
import analyticsTrackBody from '@/domain/models/app/automations/actions/analytics-track.docs.md' with { type: 'file' }
import authAccessGrantsBody from '@/domain/models/app/automations/actions/auth-access-grants.docs.md' with { type: 'file' }
import authOauthClientsBody from '@/domain/models/app/automations/actions/auth-oauth-clients.docs.md' with { type: 'file' }
import authRolesGroupsBody from '@/domain/models/app/automations/actions/auth-roles-groups.docs.md' with { type: 'file' }
import calendarInvitesBody from '@/domain/models/app/automations/actions/calendar-invites.docs.md' with { type: 'file' }
import emailListsBody from '@/domain/models/app/automations/actions/email-lists.docs.md' with { type: 'file' }
import emailSuppressionBody from '@/domain/models/app/automations/actions/email-suppression.docs.md' with { type: 'file' }
import emailTemplatesBody from '@/domain/models/app/automations/actions/email-templates-attachments.docs.md' with { type: 'file' }
import fileCsvBody from '@/domain/models/app/automations/actions/file-csv-spreadsheets.docs.md' with { type: 'file' }
import fileImagesAudioBody from '@/domain/models/app/automations/actions/file-images-audio.docs.md' with { type: 'file' }
import fileMetadataLinksBody from '@/domain/models/app/automations/actions/file-metadata-links.docs.md' with { type: 'file' }
import httpFailuresBody from '@/domain/models/app/automations/actions/http-failures.docs.md' with { type: 'file' }
import recordActingAsBody from '@/domain/models/app/automations/actions/record-acting-as.docs.md' with { type: 'file' }
import recordBatchesBody from '@/domain/models/app/automations/actions/record-batches.docs.md' with { type: 'file' }
import recordListAggregateBody from '@/domain/models/app/automations/actions/record-list-aggregate.docs.md' with { type: 'file' }
import webhookSendResponseBody from '@/domain/models/app/automations/actions/webhook-send-response.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Integrations articles split out of the per-family action articles, one
 * request each: HTTP failures and webhooks, record lists, batches and
 * authority, file metadata, spreadsheets and media, calendar invites, email
 * templates, lists and suppression, analytics events, the AI extraction,
 * transcription and agent steps, and the auth roles, grants and sign-in
 * clients. Their own module so `automation-integrations.ts` stays under its
 * line ceiling.
 */
export const integrationDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-http-failures',
    title: 'HTTP Failures & Limits',
    description:
      "What an http step hands the next step when a call fails, its size, address and redirect limits, and how a call to the app's own address behaves.",
    keywords: ['sovrium', 'error.code', 'continueOnError', 'uptime check', 'redirects', 'BASE_URL'],
    order: 5400.3,
    sidebarLabel: 'HTTP Failures & Limits',
    body: httpFailuresBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-HTTP-REQUEST-OPTIONS',
      'US-AUTOMATIONS-ACTIONS-HTTP-RESPONSE-BODY',
    ],
  }),
  defineArticle({
    slug: 'automation-webhook-send-response',
    title: 'Outgoing Webhooks & Responses',
    description:
      "Post a signed outgoing webhook from a workflow, and write the answer an inbound webhook's caller receives.",
    keywords: ['sovrium', 'webhook send', 'webhook response', 'outgoing webhook', 'redirect'],
    order: 5400.6,
    sidebarLabel: 'Outgoing Webhooks',
    body: webhookSendResponseBody,
    documents: [WebhookActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-WEBHOOK-RESPONSE', 'US-AUTOMATIONS-ACTIONS-WEBHOOK-SEND'],
  }),
  defineArticle({
    slug: 'automation-record-list-aggregate',
    title: 'Record Actions: Lists and Figures',
    description:
      'Read a filtered, sorted, paged set of records in a workflow step, or compute counts, sums and percentiles in the database.',
    keywords: ['sovrium', 'record list', 'aggregate', 'filter', 'sort', 'groupBy', 'percentile'],
    order: 5410.1,
    sidebarLabel: 'Lists & Figures',
    body: recordListAggregateBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-RECORD-FILTER-FIELDS', 'US-AUTOMATIONS-ACTIONS-RECORD-LIST'],
  }),
  defineArticle({
    slug: 'automation-record-batches',
    title: 'Record Actions: Batches',
    description:
      'Create, update, upsert or delete many records in one workflow step, from a list of items.',
    keywords: ['sovrium', 'batchCreate', 'batchUpdate', 'batchUpsert', 'batchDelete', 'matchField'],
    order: 5410.2,
    sidebarLabel: 'Batches',
    body: recordBatchesBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-RECORD-BATCH-CREATE',
      'US-AUTOMATIONS-ACTIONS-RECORD-BATCH-DELETE',
      'US-AUTOMATIONS-ACTIONS-RECORD-BATCH-UPDATE',
      'US-AUTOMATIONS-ACTIONS-RECORD-BATCH-UPSERT',
    ],
  }),
  defineArticle({
    slug: 'automation-record-acting-as',
    title: 'Record Actions: Who a Step Acts As',
    description:
      'Whose rights a record step uses: the system in a run nobody started, the person in a run she started by hand.',
    keywords: ['sovrium', 'runAs', 'Resource not found', 'readonly field', 'permissions'],
    order: 5410.3,
    sidebarLabel: 'Who a Step Acts As',
    body: recordActingAsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY'],
  }),
  defineArticle({
    slug: 'automation-calendar-invites',
    title: 'Calendar Invites',
    description:
      'Build an .ics invite for one event, attach it to an email, and later update, repeat or cancel it.',
    keywords: ['sovrium', 'exportIcs', 'ics invite', 'recurrence', 'alarms', 'cancel event'],
    order: 5411.5,
    sidebarLabel: 'Calendar Invites',
    body: calendarInvitesBody,
    documents: [CalendarExportIcsActionSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-file-metadata-links',
    title: 'File Metadata & Signed Links',
    description:
      "Read a stored file's size, type and origin without its bytes, and mint a time-limited download or upload link.",
    keywords: ['sovrium', 'getMetadata', 'signUrl', 'signed link', 'uploadedBy'],
    order: 5412.2,
    sidebarLabel: 'Metadata & Signed Links',
    body: fileMetadataLinksBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-FILE-GETMETADATA', 'US-AUTOMATIONS-ACTIONS-FILE-SIGNURL'],
  }),
  defineArticle({
    slug: 'automation-file-csv-spreadsheets',
    title: 'CSV & Spreadsheet Files',
    description:
      'Write a CSV from records, and read rows out of a CSV file or an Excel worksheet in a workflow.',
    keywords: ['sovrium', 'generateCsv', 'parseCsv', 'parseXlsx', 'excel import', 'csv export'],
    order: 5412.4,
    sidebarLabel: 'CSV & Spreadsheets',
    body: fileCsvBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-FILE-GENERATE-CSV',
      'US-AUTOMATIONS-ACTIONS-FILE-PARSECSV',
      'US-AUTOMATIONS-ACTIONS-FILE-PARSEXLSX',
    ],
  }),
  defineArticle({
    slug: 'automation-file-images-audio',
    title: 'Images, Audio & Archives',
    description:
      "Resize or convert an image, copy a video's audio track out, zip files into an archive, and pull the text out of a document.",
    keywords: ['sovrium', 'transformImage', 'extractAudio', 'compress', 'extractText', 'thumbnail'],
    order: 5412.6,
    sidebarLabel: 'Images, Audio & Archives',
    body: fileImagesAudioBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-FILE-COMPRESS',
      'US-AUTOMATIONS-ACTIONS-FILE-EXTRACTAUDIO',
      'US-AUTOMATIONS-ACTIONS-FILE-EXTRACTTEXT',
      'US-AUTOMATIONS-ACTIONS-FILE-TRANSFORMIMAGE',
    ],
  }),
  defineArticle({
    slug: 'automation-email-templates',
    title: 'Email Templates & Attachments',
    description:
      'Render an email from an HTML template and its data, with a plain-text part and inline styles, and attach files.',
    keywords: ['sovrium', 'email template', 'attachments', 'inlineCss', 'locale', 'safeHtml'],
    order: 5420.2,
    sidebarLabel: 'Templates & Attachments',
    body: emailTemplatesBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-EMAIL-TEMPLATE-ATTACHMENTS'],
  }),
  defineArticle({
    slug: 'automation-email-lists',
    title: 'Email Lists & Unsubscribes',
    description:
      'Send list email with one-click unsubscribe, skip people who left, and count opens and bounces per campaign.',
    keywords: [
      'sovrium',
      'newsletter',
      'List-Unsubscribe',
      'category',
      'trackOpens',
      'email stats',
    ],
    order: 5420.4,
    sidebarLabel: 'Lists & Unsubscribes',
    body: emailListsBody,
    documents: [EmailStatsActionSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-email-suppression',
    title: 'Email Bounces & Suppression',
    description:
      'Record bounces and complaints on the suppression list, and put someone back on a list.',
    keywords: [
      'sovrium',
      'bounce',
      'complaint',
      'email suppress',
      'email unsuppress',
      'deliverability',
    ],
    order: 5420.6,
    sidebarLabel: 'Bounces & Suppression',
    body: emailSuppressionBody,
    documents: [EmailSuppressActionSchema, EmailUnsuppressActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-EMAIL-DELIVERABILITY'],
  }),
  defineArticle({
    slug: 'automation-analytics-track',
    title: 'Analytics Events',
    description:
      'Emit a named event with properties from a running automation, for metrics and digests.',
    keywords: ['sovrium', 'analytics track', 'event', 'metrics', 'digest'],
    order: 5420.8,
    sidebarLabel: 'Analytics Events',
    body: analyticsTrackBody,
    documents: [AnalyticsTrackActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-ANALYTICS'],
  }),
  defineArticle({
    slug: 'automation-ai-extract',
    title: 'AI Extraction',
    description:
      'Pull a structured object matching a JSON Schema out of unstructured text, in one AI step.',
    keywords: ['sovrium', 'ai extract', 'json schema', 'invoice parsing', 'structured data'],
    order: 5430.2,
    sidebarLabel: 'AI Extraction',
    body: aiExtractBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-AI-EXTRACT'],
  }),
  defineArticle({
    slug: 'automation-ai-transcribe',
    title: 'AI Transcription',
    description:
      "Turn a stored audio recording, or a video's audio track, into text and keep the transcript on the record.",
    keywords: ['sovrium', 'ai transcribe', 'speech to text', 'voice note', 'STT_MODEL'],
    order: 5430.4,
    sidebarLabel: 'AI Transcription',
    body: aiTranscribeBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-AI-TRANSCRIBE'],
  }),
  defineArticle({
    slug: 'automation-ai-agent-step',
    title: 'AI Agent Step',
    description:
      "Hand a task to one of the app's agents from inside a workflow, under its allowlist, role, limits and approval rule.",
    keywords: ['sovrium', 'ai agent', 'maxSteps', 'pendingApprovals', 'agent task'],
    order: 5430.6,
    sidebarLabel: 'AI Agent Step',
    body: aiAgentStepBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-AI-AGENT'],
  }),
  defineArticle({
    slug: 'automation-auth-roles-groups',
    title: 'Auth Actions: Roles, Bans and Groups',
    description:
      "Change an account's role, ban or unban it, and manage its group membership from inside a workflow.",
    keywords: ['sovrium', 'assignRole', 'banUser', 'unbanUser', 'addToGroup', 'removeFromGroup'],
    order: 5440.2,
    sidebarLabel: 'Roles, Bans & Groups',
    body: authRolesGroupsBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-AUTH-ADD-TO-GROUP',
      'US-AUTOMATIONS-ACTIONS-AUTH-ASSIGN-ROLE',
      'US-AUTOMATIONS-ACTIONS-AUTH-BAN-USER',
      'US-AUTOMATIONS-ACTIONS-AUTH-REMOVE-FROM-GROUP',
      'US-AUTOMATIONS-ACTIONS-AUTH-UNBAN-USER',
    ],
  }),
  defineArticle({
    slug: 'automation-auth-access-grants',
    title: 'Auth Actions: Record Access Grants',
    description:
      'Give an account one record of a scope table under a role, take it away, or list everyone granted a record.',
    keywords: ['sovrium', 'grantAccess', 'revokeAccess', 'listGrantees', 'scopeTables'],
    order: 5440.4,
    sidebarLabel: 'Record Access Grants',
    body: authAccessGrantsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-auth-oauth-clients',
    title: 'Auth Actions: Sign-in Clients',
    description:
      'Register, rotate and delete OpenID Connect sign-in clients from inside a workflow.',
    keywords: [
      'sovrium',
      'registerOAuthClient',
      'rotateOAuthClientSecret',
      'deleteOAuthClient',
      'sso',
    ],
    order: 5440.6,
    sidebarLabel: 'Sign-in Clients',
    body: authOauthClientsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-AUTH-OAUTH-CLIENT'],
  }),
]
