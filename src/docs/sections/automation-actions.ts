/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ActionTemplateSchema } from '@/domain/models/app/actions'
import reusableActionsBody from '@/domain/models/app/actions/actions.docs.md' with { type: 'file' }
import {
  ActionBaseSchema,
  ActionRefSchema,
  AppActionSchema,
  ApprovalRequestActionSchema,
  AutomationCallActionSchema,
  AutomationReturnActionSchema,
  BrowserAgentActionSchema,
  BrowserRunActionSchema,
  CodeRunTypescriptActionSchema,
  CryptoActionSchema,
  DataActionSchema,
  DateActionSchema,
  DelayActionSchema,
  DigestActionSchema,
  FilterContinueActionSchema,
  StateActionSchema,
} from '@/domain/models/app/automations/actions'
import automationActionsOverviewBody from '@/domain/models/app/automations/actions/actions-overview.docs.md' with { type: 'file' }
import automationAppActionsBody from '@/domain/models/app/automations/actions/app-actions.docs.md' with { type: 'file' }
import automationApprovalDelayBody from '@/domain/models/app/automations/actions/approval-delay-actions.docs.md' with { type: 'file' }
import automationApprovalLocksBody from '@/domain/models/app/automations/actions/approval-locks.docs.md' with { type: 'file' }
import automationBrowserActionsBody from '@/domain/models/app/automations/actions/browser-actions.docs.md' with { type: 'file' }
import automationBrowserAgentBody from '@/domain/models/app/automations/actions/browser-agent.docs.md' with { type: 'file' }
import automationCodeActionsBody from '@/domain/models/app/automations/actions/code-actions.docs.md' with { type: 'file' }
import automationCryptoDigestBody from '@/domain/models/app/automations/actions/crypto-digest-actions.docs.md' with { type: 'file' }
import automationDataActionsBody from '@/domain/models/app/automations/actions/data-state-actions.docs.md' with { type: 'file' }
import automationDataTransformBody from '@/domain/models/app/automations/actions/data-transform-actions.docs.md' with { type: 'file' }
import automationDateActionsBody from '@/domain/models/app/automations/actions/date-actions.docs.md' with { type: 'file' }
import automationSubworkflowsBody from '@/domain/models/app/automations/actions/subworkflow-actions.docs.md' with { type: 'file' }
import { flowControlArticle } from './automation-actions-flow'
import { instanceActionArticles } from './automation-actions-instance'
import { defineArticle, defineSection } from './define'

export const automationActions = defineSection({
  slug: 'automation-actions',
  title: 'Actions',
  order: 5200,
  tab: 'automations',
  articles: [
    defineArticle({
      slug: 'automation-actions-overview',
      title: 'Automation Actions Overview',
      description:
        'The action model (type + operator + props), every action family and its operators, and the common base properties every action accepts.',
      keywords: [
        'sovrium',
        'automation actions',
        'action model',
        'operator',
        'props',
        'retry',
        'timeout',
        'continueOnError',
        'action families',
        'date actions',
      ],
      order: 5200,
      sidebarLabel: 'Actions Overview',
      body: automationActionsOverviewBody,
      documents: [ActionBaseSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-001',
        'US-AUTOMATIONS-ACTIONS-002',
        'US-AUTOMATIONS-ACTIONS-SOVRIUM',
      ],
    }),
    defineArticle({
      slug: 'reusable-actions',
      title: 'Reusable Actions',
      description:
        'Define an action template once in app.actions and invoke it from any automation with a ref action, so a shared step has a single source of truth.',
      keywords: [
        'sovrium',
        'reusable actions',
        'action templates',
        '$ref',
        '$vars',
        'variables',
        'ref action',
        'DRY automations',
      ],
      order: 5204,
      sidebarLabel: 'Reusable Actions',
      body: reusableActionsBody,
      documents: [ActionTemplateSchema, ActionRefSchema],
      stories: [],
    }),
    defineArticle({
      slug: 'automation-data-actions',
      title: 'Data & State Actions',
      description:
        'Reshape values in flight with the data family, persist them across runs with state, and gate a workflow on a condition with filter/continue.',
      keywords: [
        'sovrium',
        'automation data action',
        'aggregate',
        'sort',
        'deduplicate',
        'merge',
        'lookup',
        'state',
        'increment',
        'namespace',
        'ttl',
        'filter continue',
      ],
      order: 5210,
      sidebarLabel: 'Data & State',
      body: automationDataActionsBody,
      documents: [DataActionSchema, StateActionSchema, FilterContinueActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-DATA',
        'US-AUTOMATIONS-ACTIONS-FILTER',
        'US-AUTOMATIONS-ACTIONS-POLLING-NEW-ITEMS',
        'US-AUTOMATIONS-ACTIONS-STATE',
      ],
    }),
    defineArticle({
      slug: 'automation-data-transforms',
      title: 'Parsing & Joining Data',
      description:
        'Read XML and CSV into data, write XML, flatten lists, and join two lists on a key, with the limits that keep untrusted input safe.',
      keywords: ['sovrium', 'parseXml', 'buildXml', 'parseCsv', 'splitOut', 'lineItems', 'merge'],
      order: 5211,
      sidebarLabel: 'Parsing & Joining',
      body: automationDataTransformBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'automation-crypto-digest',
      title: 'Crypto & Digest Actions',
      description:
        'Compute hashes and HMAC signatures with the crypto family, and roll many events into one batched notification with digest collect and release.',
      keywords: [
        'sovrium',
        'crypto action',
        'hash',
        'hmac',
        'ed25519',
        'signature',
        'sha256',
        'sha512',
        'md5',
        'encoding hex base64',
        'digest action',
        'collect',
        'release',
        'digestKey',
        'deduplicateBy',
        'batching',
      ],
      order: 5214,
      sidebarLabel: 'Crypto & Digest',
      body: automationCryptoDigestBody,
      documents: [CryptoActionSchema, DigestActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-CRYPTO',
        'US-AUTOMATIONS-ACTIONS-CRYPTO-SIGN-VERIFY',
        'US-AUTOMATIONS-ACTIONS-DIGEST-COLLECT',
        'US-AUTOMATIONS-ACTIONS-DIGEST-RELEASE',
      ],
    }),
    defineArticle({
      slug: 'automation-date-actions',
      title: 'Date Actions',
      description:
        'Timezone- and locale-aware date formatting, parsing, arithmetic and boundaries — the eight date operators over a closed LDML token set.',
      keywords: [
        'sovrium',
        'automation date action',
        'format',
        'parse',
        'add',
        'subtract',
        'diff',
        'startOf',
        'endOf',
        'now',
        'timezone',
        'locale',
        'LDML tokens',
        'DST',
      ],
      order: 5216,
      sidebarLabel: 'Date Actions',
      body: automationDateActionsBody,
      documents: [DateActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-DATE'],
    }),
    flowControlArticle,
    defineArticle({
      slug: 'automation-subworkflows',
      title: 'Sub-Workflow Actions',
      description:
        'Compose automations — call another workflow with automation/call, return a result with automation/return, and control depth and synchrony.',
      keywords: [
        'sovrium',
        'sub-workflow',
        'automation call',
        'automation return',
        'mode sync async',
        'maxDepth',
        'inputData',
        'automation-call trigger',
        'reusable workflow',
      ],
      order: 5224,
      sidebarLabel: 'Sub-Workflows',
      body: automationSubworkflowsBody,
      documents: [AutomationCallActionSchema, AutomationReturnActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-AUTOMATION-CALL',
        'US-AUTOMATIONS-ACTIONS-AUTOMATION-RETURN',
      ],
    }),
    defineArticle({
      slug: 'automation-approval-delay',
      title: 'Approval & Delay Actions',
      description:
        'Pause a workflow for a human decision (approval) or for time/external events (delay — wait, queue, webhook callback).',
      keywords: [
        'sovrium',
        'automation approval',
        'human-in-the-loop',
        'approval request',
        'delay wait',
        'delay queue',
        'delay webhook',
        'callback',
        'rate limiting',
        'onTimeout',
      ],
      order: 5230,
      sidebarLabel: 'Approval & Delay',
      body: automationApprovalDelayBody,
      documents: [ApprovalRequestActionSchema, DelayActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-APPROVAL',
        'US-AUTOMATIONS-ACTIONS-APPROVAL-REGISTER',
        'US-AUTOMATIONS-ACTIONS-DELAY-001',
        'US-AUTOMATIONS-ACTIONS-DELAY-QUEUE',
        'US-AUTOMATIONS-ACTIONS-DELAY-WEBHOOK',
      ],
    }),
    defineArticle({
      slug: 'automation-approval-locks',
      title: 'Approvals on Records & Tables',
      description:
        'Raise an approval request on one record or on whole tables, list it there, and freeze what it covers until someone decides.',
      keywords: [
        'sovrium',
        'approval',
        'record lock',
        'freeze',
        'table approval',
        'approval register',
      ],
      order: 5232,
      sidebarLabel: 'Approvals on Records',
      body: automationApprovalLocksBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'automation-code-actions',
      title: 'Code Actions',
      description:
        'Run custom TypeScript inside an automation with a typed context — call other actions, read inputs and env, and log.',
      keywords: [
        'sovrium',
        'automation code action',
        'runTypescript',
        'code context',
        'execute',
        'sandbox',
        'inputData',
        'ctx.actions',
        'ctx.log',
      ],
      order: 5240,
      sidebarLabel: 'Code Actions',
      body: automationCodeActionsBody,
      documents: [CodeRunTypescriptActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-CODE', 'US-AUTOMATIONS-ACTIONS-CODE-ISOLATION'],
    }),
    ...instanceActionArticles,
    defineArticle({
      slug: 'automation-app-actions',
      title: 'App Actions',
      description:
        "Seed an app's own data from its own seed files, or reset the whole app to them every night — rows, accounts, sessions and uploads — behind a host switch.",
      keywords: ['sovrium', 'app action', 'seed', 'reset', 'demo reset', 'SOVRIUM_SELF_SEED'],
      order: 5246,
      sidebarLabel: 'App Actions',
      body: automationAppActionsBody,
      documents: [AppActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-APP'],
    }),
    defineArticle({
      slug: 'automation-browser-actions',
      title: 'Browser Actions',
      description:
        'Drive a real browser through fixed steps on a site with no API — sign in, fill a form, submit it once, read the result — held to the hosts the action lists.',
      keywords: [
        'sovrium',
        'browser action',
        'browser automation',
        'web form',
        'locator',
        'allowedHosts',
        'one-time code',
        'irreversible',
        'idempotencyKey',
        'selfHeal',
        'BROWSER_PROVIDER',
      ],
      order: 5248,
      sidebarLabel: 'Browser Actions',
      body: automationBrowserActionsBody,
      documents: [BrowserRunActionSchema],
      stories: [
        'US-AUTOMATIONS-ACTIONS-BROWSER-001',
        'US-AUTOMATIONS-ACTIONS-BROWSER-002',
        'US-AUTOMATIONS-ACTIONS-BROWSER-003',
        'US-AUTOMATIONS-ACTIONS-BROWSER-004',
        'US-AUTOMATIONS-ACTIONS-BROWSER-005',
        'US-AUTOMATIONS-ACTIONS-BROWSER-SELF-HEAL',
      ],
    }),
    defineArticle({
      slug: 'automation-browser-agent',
      title: 'Browser Agent',
      description:
        'Let an AI agent drive a browser toward a goal on a site with no API, within listed hosts, typing secrets it never sees, its submissions held for approval.',
      keywords: [
        'sovrium',
        'browser agent',
        'AI agent',
        'browser automation',
        'credentials',
        'approveSubmit',
        'maxSteps',
        'prompt injection',
      ],
      order: 5249,
      sidebarLabel: 'Browser Agent',
      body: automationBrowserAgentBody,
      documents: [BrowserAgentActionSchema],
      stories: ['US-AUTOMATIONS-ACTIONS-BROWSER-AGENT'],
    }),
  ],
})
