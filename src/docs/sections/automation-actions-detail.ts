/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { StateActionSchema } from '@/domain/models/app/automations/actions'
import actionFamiliesBody from '@/domain/models/app/automations/actions/action-families.docs.md' with { type: 'file' }
import approvalEmailsBody from '@/domain/models/app/automations/actions/approval-emails-approvers.docs.md' with { type: 'file' }
import browserAgentCredentialsBody from '@/domain/models/app/automations/actions/browser-agent-credentials.docs.md' with { type: 'file' }
import browserAgentPageReadingBody from '@/domain/models/app/automations/actions/browser-agent-page-reading.docs.md' with { type: 'file' }
import browserAgentSecretTurnsBody from '@/domain/models/app/automations/actions/browser-agent-secret-turns.docs.md' with { type: 'file' }
import browserSafetyBody from '@/domain/models/app/automations/actions/browser-safety.docs.md' with { type: 'file' }
import browserScreenshotMaskingBody from '@/domain/models/app/automations/actions/browser-screenshot-masking.docs.md' with { type: 'file' }
import browserSecretsBody from '@/domain/models/app/automations/actions/browser-secrets.docs.md' with { type: 'file' }
import browserSelfHealBody from '@/domain/models/app/automations/actions/browser-self-heal.docs.md' with { type: 'file' }
import browserSessionsBody from '@/domain/models/app/automations/actions/browser-sessions-artifacts.docs.md' with { type: 'file' }
import codeActionCallsBody from '@/domain/models/app/automations/actions/code-action-calls.docs.md' with { type: 'file' }
import dateArithmeticBody from '@/domain/models/app/automations/actions/date-arithmetic.docs.md' with { type: 'file' }
import stateActionsBody from '@/domain/models/app/automations/actions/state-actions.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Actions articles split out of the per-family articles, one request
 * each: the family list, state, date arithmetic, approval emails, code calls,
 * browser safety, secrets, sessions and self-healing, and the browser agent's
 * credentials and reading. Their own module so `automation-actions.ts` stays
 * under its line ceiling.
 */
export const actionDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-action-families',
    title: 'Action Families',
    description:
      'Every action family that reaches outside the run (records, files, documents, email, AI, accounts, services, the machine), with its operators and its article.',
    keywords: ['sovrium', 'action families', 'operators', 'record', 'file', 'email', 'auth'],
    order: 5200.5,
    sidebarLabel: 'Action Families',
    body: actionFamiliesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-state-actions',
    title: 'State Actions',
    description:
      'Keep counters, cursors and markers between runs, and poll an API with no webhook for only the items that appeared since the last run.',
    keywords: [
      'sovrium',
      'state',
      'increment',
      'namespace',
      'ttl',
      'filterNew',
      'polling',
      'cursor',
    ],
    order: 5210.5,
    sidebarLabel: 'State',
    body: stateActionsBody,
    documents: [StateActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-POLLING-NEW-ITEMS', 'US-AUTOMATIONS-ACTIONS-STATE'],
  }),
  defineArticle({
    slug: 'automation-date-arithmetic',
    title: 'Date Arithmetic',
    description:
      'Shift a date by a duration, measure between two dates, or snap one to a calendar boundary, across daylight-saving changes.',
    keywords: ['sovrium', 'date add', 'subtract', 'diff', 'startOf', 'endOf', 'DST', 'duration'],
    order: 5216.5,
    sidebarLabel: 'Date Arithmetic',
    body: dateArithmeticBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-approval-emails',
    title: 'Approval Emails & Approvers',
    description:
      'Let approvers decide from the email, remind those who have not answered, and say who may resolve a request and how many must agree.',
    keywords: ['sovrium', 'approval email', 'decideByEmail', 'reminders', 'require', 'quorum'],
    order: 5231,
    sidebarLabel: 'Approval Emails',
    body: approvalEmailsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-APPROVAL-EMAIL'],
  }),
  defineArticle({
    slug: 'automation-code-action-calls',
    title: 'Calling Actions from Code',
    description:
      'From a code step, update records, call HTTP or another automation through context.actions, with the same props and checks as a configured step.',
    keywords: ['sovrium', 'context.actions', 'record.update', 'http error', 'retry-after'],
    order: 5240.5,
    sidebarLabel: 'Calling Actions from Code',
    body: codeActionCallsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-browser-safety',
    title: 'Browser Safety',
    description:
      "Hold a browser run to the hosts it lists, and make the click that commits something happen at most once, with a person's go when asked.",
    keywords: [
      'sovrium',
      'allowedHosts',
      'irreversible',
      'idempotencyKey',
      'confirm',
      'outcome_unknown',
    ],
    order: 5248.2,
    sidebarLabel: 'Browser Safety',
    body: browserSafetyBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-BROWSER-003'],
  }),
  defineArticle({
    slug: 'automation-browser-secrets',
    title: 'Browser Secrets',
    description:
      'Type a password or a one-time code into a site without writing it anywhere: where $env may appear, and what the trace and the address mask.',
    keywords: ['sovrium', 'browser secret', '$env', 'totp', 'sensitive', 'one-time code'],
    order: 5248.4,
    sidebarLabel: 'Browser Secrets',
    body: browserSecretsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-browser-screenshot-masking',
    title: 'Browser Screenshot Masking',
    description:
      "What a browser run's screenshots, and the page a model reads, cover once a secret is typed, and the pages where the cover cannot be drawn.",
    keywords: ['sovrium', 'screenshot', 'mask', 'painted over', 'card number', 'secret'],
    order: 5248.5,
    sidebarLabel: 'Screenshot Masking',
    body: browserScreenshotMaskingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-browser-sessions',
    title: 'Browser Sessions & Screenshots',
    description:
      'Keep a browser run signed in between runs, keep screenshots of what it saw, and the limits a browser run is held to.',
    keywords: [
      'sovrium',
      'browser session',
      'cookies',
      'artifacts',
      'screenshots',
      'upload',
      'captcha',
    ],
    order: 5248.6,
    sidebarLabel: 'Sessions & Screenshots',
    body: browserSessionsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-BROWSER-002', 'US-AUTOMATIONS-ACTIONS-BROWSER-004'],
  }),
  defineArticle({
    slug: 'automation-browser-self-heal',
    title: 'Browser Self-Healing',
    description:
      'When a site renames a button or a field, let a model suggest the new locator, retry once with it, and report the suggestion to paste.',
    keywords: ['sovrium', 'selfHeal', 'heal', 'locator', 'healed', 'renamed field'],
    order: 5248.8,
    sidebarLabel: 'Self-Healing',
    body: browserSelfHealBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-BROWSER-SELF-HEAL'],
  }),
  defineArticle({
    slug: 'automation-browser-agent-credentials',
    title: 'Browser Agent Credentials',
    description:
      "Which host each secret a browser agent types belongs to, which fields take it, and how far the goal's own words can steer the agent.",
    keywords: ['sovrium', 'browser agent', 'credentials', 'hosts', 'credential_refused', 'goal'],
    order: 5249.2,
    sidebarLabel: 'Agent Credentials',
    body: browserAgentCredentialsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-browser-agent-secret-turns',
    title: 'Browser Agent Secret Turns',
    description:
      'How a browser agent types a secret without the model seeing it: what one turn may hold, what ends the run with agent_wrote_secret, and the limits of hiding.',
    keywords: ['sovrium', 'browser agent', 'agent_wrote_secret', 'turn', 'secret', 'sign-in'],
    order: 5249.4,
    sidebarLabel: 'Agent Secret Turns',
    body: browserAgentSecretTurnsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-BROWSER-AGENT-SECRETS'],
  }),
  defineArticle({
    slug: 'automation-browser-agent-page-reading',
    title: 'What a Browser Agent Reads',
    description:
      'The part of a page a browser agent reads, how it points at elements, and the guarantees that hold against a hostile page without relying on the model.',
    keywords: [
      'sovrium',
      'browser agent',
      'prompt injection',
      'accessibility tree',
      'hidden content',
    ],
    order: 5249.6,
    sidebarLabel: 'What the Agent Reads',
    body: browserAgentPageReadingBody,
    documents: [],
    stories: [],
  }),
]
