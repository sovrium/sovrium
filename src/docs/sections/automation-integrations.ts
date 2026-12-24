/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  AiActionSchema,
  AuthActionSchema,
  CalendarImportIcsActionSchema,
  CommentActionSchema,
  NotificationActionSchema,
  EmailSendActionSchema,
  FileActionSchema,
  HttpActionSchema,
  LinkActionSchema,
  RecordActionSchema,
  SshCommandActionSchema,
  TransferActionSchema,
} from '@/domain/models/app/automations/actions'
import automationAiActionsBody from '@/domain/models/app/automations/actions/ai-actions.docs.md' with { type: 'file' }
import automationAuthActionsBody from '@/domain/models/app/automations/actions/auth-actions.docs.md' with { type: 'file' }
import automationCalendarActionsBody from '@/domain/models/app/automations/actions/calendar-actions.docs.md' with { type: 'file' }
import automationCommentActionsBody from '@/domain/models/app/automations/actions/comment-actions.docs.md' with { type: 'file' }
import automationEmailActionsBody from '@/domain/models/app/automations/actions/email-analytics-actions.docs.md' with { type: 'file' }
import automationFileActionsBody from '@/domain/models/app/automations/actions/file-actions.docs.md' with { type: 'file' }
import automationHttpActionsBody from '@/domain/models/app/automations/actions/http-webhook-actions.docs.md' with { type: 'file' }
import automationLinkActionsBody from '@/domain/models/app/automations/actions/link-actions.docs.md' with { type: 'file' }
import automationNotificationActionsBody from '@/domain/models/app/automations/actions/notification-actions.docs.md' with { type: 'file' }
import automationRecordActionsBody from '@/domain/models/app/automations/actions/record-actions.docs.md' with { type: 'file' }
import automationSshActionsBody from '@/domain/models/app/automations/actions/ssh-actions.docs.md' with { type: 'file' }
import automationTransferActionsBody from '@/domain/models/app/automations/actions/transfer-actions.docs.md' with { type: 'file' }
import { isRegroupedAutomationArticle } from './automation-groups'
import { aiTranslateArticles } from './automation-integrations-ai'
import { documentActionArticles } from './automation-integrations-documents'
import { recordRecipeArticles } from './automation-integrations-recipes'
import { webReadingArticles } from './automation-integrations-web'
import { defineArticle, defineSection } from './define'

export const automationIntegrations = defineSection({
  slug: 'automation-integrations',
  title: 'Integrations',
  order: 5400,
  tab: 'automations',
  articles: [
    defineArticle({
      slug: 'automation-http-actions',
      title: 'HTTP & Webhook Actions',
      description:
        'Call an external API from a workflow, authenticated by a stored connection, with query parameters and a typed body.',
      keywords: [
        'sovrium',
        'automation http action',
        'http request',
        'get post put patch delete',
        'connection',
        'outgoing webhook',
        'webhook response',
        'status codes',
      ],
      order: 5400,
      sidebarLabel: 'HTTP & Webhooks',
      body: automationHttpActionsBody,
      documents: [HttpActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-HTTP-DELETE',
        'US-AUTOMATIONS-ACTIONS-HTTP-GET',
        'US-AUTOMATIONS-ACTIONS-HTTP-PATCH',
        'US-AUTOMATIONS-ACTIONS-HTTP-POST',
        'US-AUTOMATIONS-ACTIONS-HTTP-PUT',
        'US-AUTOMATIONS-ACTIONS-HTTP-QUERY',
        'US-AUTOMATIONS-ACTIONS-HTTP-REQUEST',
      ],
    }),
    ...webReadingArticles,
    defineArticle({
      slug: 'automation-record-actions',
      title: 'Record Actions',
      description:
        'Create, read, update, upsert and delete table records from a workflow, under the records API rules.',
      keywords: [
        'sovrium',
        'automation record action',
        'create',
        'read',
        'list',
        'update',
        'delete',
        'upsert',
        'batch',
        'matchField',
      ],
      order: 5410,
      sidebarLabel: 'Record Actions',
      body: automationRecordActionsBody,
      documents: [RecordActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-RECORD-CREATE',
        'US-AUTOMATIONS-ACTIONS-RECORD-DELETE',
        'US-AUTOMATIONS-ACTIONS-RECORD-READ',
        'US-AUTOMATIONS-ACTIONS-RECORD-UPDATE',
        'US-AUTOMATIONS-ACTIONS-RECORD-UPSERT',
      ],
    }),
    ...recordRecipeArticles,
    defineArticle({
      slug: 'automation-calendar-actions',
      title: 'Calendar Actions',
      description:
        'Import the events of an iCalendar feed into a table, matched on each event UID and kept current on a schedule.',
      keywords: [
        'sovrium',
        'automation calendar action',
        'importIcs',
        'ics',
        'icalendar',
        'webcal',
        'booking page',
        'calendar sync',
      ],
      order: 5411,
      sidebarLabel: 'Calendar Actions',
      body: automationCalendarActionsBody,
      documents: [CalendarImportIcsActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-CALENDAR-IMPORT-ICS'],
    }),
    defineArticle({
      slug: 'automation-file-actions',
      title: 'File Actions',
      description:
        'Store, fetch, copy, move, list and delete files in the app storage from a workflow, and attach them to records.',
      keywords: [
        'sovrium',
        'automation file action',
        'upload',
        'download',
        'signUrl',
        'generateCsv',
        'parseXlsx',
        'transformImage',
        'extractAudio',
        'compress',
      ],
      order: 5412,
      sidebarLabel: 'File Actions',
      body: automationFileActionsBody,
      documents: [FileActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-FILE-COPY',
        'US-AUTOMATIONS-ACTIONS-FILE-DELETE',
        'US-AUTOMATIONS-ACTIONS-FILE-DOWNLOAD',
        'US-AUTOMATIONS-ACTIONS-FILE-LIST',
        'US-AUTOMATIONS-ACTIONS-FILE-MOVE',
        'US-AUTOMATIONS-ACTIONS-FILE-TEMP-CLEANUP',
        'US-AUTOMATIONS-ACTIONS-FILE-UPLOAD',
      ],
    }),
    ...documentActionArticles.filter((article) => !isRegroupedAutomationArticle(article)),
    defineArticle({
      slug: 'automation-email-actions',
      title: 'Email & Notification Actions',
      description:
        'Send a transactional email from a running automation through the instance SMTP settings, with values shown safely.',
      keywords: [
        'sovrium',
        'automation email action',
        'send email',
        'cc bcc replyTo',
        'analytics track',
        'notifications',
        'transactional email',
        'SMTP',
      ],
      order: 5420,
      sidebarLabel: 'Email & Notifications',
      body: automationEmailActionsBody,
      documents: [EmailSendActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-EMAIL', 'US-AUTOMATIONS-ACTIONS-EMAIL-RENDERING'],
    }),
    defineArticle({
      slug: 'automation-ai-actions',
      title: 'AI Actions',
      description:
        'Generate text or JSON from a prompt, or sort an input into one of your categories, as an automation step.',
      keywords: [
        'sovrium',
        'automation ai action',
        'ai generate',
        'ai classify',
        'ai extract',
        'ai transcribe',
        'ai agent',
        'openai',
        'anthropic',
        'ollama',
        'responseFormat',
        'connection',
      ],
      order: 5430,
      sidebarLabel: 'AI Actions',
      body: automationAiActionsBody,
      documents: [AiActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-AI-CLASSIFY',
        'US-AUTOMATIONS-ACTIONS-AI-ERROR-HANDLING',
        'US-AUTOMATIONS-ACTIONS-AI-GENERATE',
      ],
    }),
    ...aiTranslateArticles,
    defineArticle({
      slug: 'automation-auth-actions',
      title: 'Auth Actions',
      description:
        'Create or invite user accounts from inside a workflow, through the same user store and access control as sign-in.',
      keywords: [
        'sovrium',
        'automation auth action',
        'createUser',
        'inviteUser',
        'assignRole',
        'banUser',
        'unbanUser',
        'addToGroup',
        'removeFromGroup',
        'user management',
        'rbac',
        'roles',
      ],
      order: 5440,
      sidebarLabel: 'Auth Actions',
      body: automationAuthActionsBody,
      documents: [AuthActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-AUTH-CREATE-USER',
        'US-AUTOMATIONS-ACTIONS-AUTH-INVITE-USER',
      ],
    }),
    defineArticle({
      slug: 'automation-link-actions',
      title: 'Link Actions',
      description:
        'Mint, re-point and retire tracked short links from a workflow: the three operators, the address a later step can send, and the refusals that fail the step.',
      keywords: [
        'sovrium',
        'automation link action',
        'short link',
        'link/create',
        'link/update',
        'link/delete',
        'shortUrl',
        'qrUrl',
        'campaign',
        'utm',
      ],
      order: 5450,
      sidebarLabel: 'Link Actions',
      body: automationLinkActionsBody,
      documents: [LinkActionSchema],
      stories: ['US-LINKS-AUTOMATION-LINK-ACTION'],
    }),
    defineArticle({
      slug: 'automation-comment-actions',
      title: 'Comment Actions',
      description:
        "Post, read, edit, moderate and delete the comments of a record's thread from a workflow, as the app or as the person who triggered it.",
      keywords: [
        'sovrium',
        'automation comment action',
        'comment/create',
        'comment/list',
        'comment/delete',
        'record comments',
        'runAs',
        'two-way sync',
      ],
      order: 5455,
      sidebarLabel: 'Comment Actions',
      body: automationCommentActionsBody,
      documents: [CommentActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-COMMENT'],
    }),
    defineArticle({
      slug: 'automation-notification-actions',
      title: 'Notification Actions',
      description:
        'Notify people from a workflow, one notification per recipient of a declared kind, or send a text message through the SMS gateway.',
      keywords: [
        'sovrium',
        'automation notification action',
        'notification/create',
        'mention notification',
        'in-app notification',
        'notification preferences',
      ],
      order: 5457,
      sidebarLabel: 'Notification Actions',
      body: automationNotificationActionsBody,
      documents: [NotificationActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-NOTIFICATION'],
    }),
    defineArticle({
      slug: 'automation-transfer-actions',
      title: 'Transfer Actions',
      description:
        "Move files to and from a partner's SFTP or FTPS server: upload, download, list, rename and delete, the server identified before anything is sent.",
      keywords: [
        'sovrium',
        'automation transfer action',
        'SFTP',
        'FTPS',
        'transfer/upload',
        'transfer/download',
        'host key fingerprint',
      ],
      order: 5458,
      sidebarLabel: 'Transfer Actions',
      body: automationTransferActionsBody,
      documents: [TransferActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-TRANSFER'],
    }),
    defineArticle({
      slug: 'automation-ssh-actions',
      title: 'SSH Command Action',
      description:
        'Run a command fixed in the config on one of your own servers over SSH, the run data passed as quoted arguments or as JSON on its input.',
      keywords: [
        'sovrium',
        'automation ssh action',
        'SSH',
        'ssh/command',
        'remote command',
        'shell script',
        'host key fingerprint',
      ],
      order: 5459,
      sidebarLabel: 'SSH Command Action',
      body: automationSshActionsBody,
      documents: [SshCommandActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-SSH'],
    }),
  ],
})
