/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import upgradeFrom051AccountsBody from '@/docs/guides/upgrade-from-0-51-accounts.md' with { type: 'file' }
import upgradeFrom051AgentsBody from '@/docs/guides/upgrade-from-0-51-agents.md' with { type: 'file' }
import upgradeFrom051AutomationsBody from '@/docs/guides/upgrade-from-0-51-automations.md' with { type: 'file' }
import upgradeFrom051BackupBody from '@/docs/guides/upgrade-from-0-51-backup.md' with { type: 'file' }
import upgradeFrom051FilesBody from '@/docs/guides/upgrade-from-0-51-files.md' with { type: 'file' }
import upgradeFrom051FormAnswersBody from '@/docs/guides/upgrade-from-0-51-form-answers.md' with { type: 'file' }
import upgradeFrom051ModelsBody from '@/docs/guides/upgrade-from-0-51-models.md' with { type: 'file' }
import upgradeFrom051PasskeysBody from '@/docs/guides/upgrade-from-0-51-passkeys.md' with { type: 'file' }
import upgradeFrom051ProjectsBody from '@/docs/guides/upgrade-from-0-51-projects.md' with { type: 'file' }
import upgradeFrom051RequestsBody from '@/docs/guides/upgrade-from-0-51-requests.md' with { type: 'file' }
import upgradeFrom051RunsBody from '@/docs/guides/upgrade-from-0-51-runs.md' with { type: 'file' }
import upgradeFrom051WarningsBody from '@/docs/guides/upgrade-from-0-51-warnings.md' with { type: 'file' }
import upgradeFrom051Body from '@/docs/guides/upgrade-from-0-51.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The upgrade notes from Sovrium 0.51, one request each. Not spread into
 * `guides-ops`: a rail group holds at most twenty articles, so these are filed
 * in a rail group of their own.
 */
export const upgradeFrom051Articles: readonly DocArticle[] = [
  defineArticle({
    slug: 'upgrade-from-0-51',
    title: 'Upgrade from 0.51: what can stop the start',
    description:
      'What Sovrium 0.52.0 refuses at start that 0.51 accepted, how to see it before you restart, and which page says the rest.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'PostgreSQL 15', 'refused', 'loop'],
    order: 10_612,
    sidebarLabel: 'From 0.51: start here',
    body: upgradeFrom051Body,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-automations',
    title: 'Upgrade from 0.51: automations and scripts',
    description:
      'What Sovrium 0.52.0 does differently when an automation runs with the same config: retries, values given to code and commands, calls a script makes, proxies.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'retry', 'ssh', 'code', 'proxy'],
    order: 10_612.1,
    sidebarLabel: 'From 0.51: automations',
    body: upgradeFrom051AutomationsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-runs',
    title: 'Upgrade from 0.51: what a run shows',
    description:
      'What the run history, its emails and its replays show in Sovrium 0.52.0: `***` in place of an account password and of credentials.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'run history', 'password', '***', 'replay'],
    order: 10_612.2,
    sidebarLabel: 'From 0.51: run history',
    body: upgradeFrom051RunsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-agents',
    title: 'Upgrade from 0.51: agents',
    description:
      "What an app's AI agents may do and who approves their calls in Sovrium 0.52.0, with the same config.",
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'agent', 'approval', '403', '503'],
    order: 10_612.3,
    sidebarLabel: 'From 0.51: agents',
    body: upgradeFrom051AgentsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-models',
    title: 'Upgrade from 0.51: AI models',
    description:
      'Which AI model an app calls after the move to Sovrium 0.52.0 when it names none, and what its provider now receives.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.51',
      '0.52',
      'AI_MODEL',
      'max_completion_tokens',
      'openai-compatible',
    ],
    order: 10_612.4,
    sidebarLabel: 'From 0.51: AI models',
    body: upgradeFrom051ModelsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-requests',
    title: 'Upgrade from 0.51: requests that give an access',
    description:
      'The names each request that gives an access, a link or a role takes after Sovrium 0.51, and the ones most often written wrong.',
    keywords: ['sovrium', 'upgrade', '0.51', 'does not take the name', '400', 'rememberMe'],
    order: 10_612.5,
    sidebarLabel: 'From 0.51: access requests',
    body: upgradeFrom051RequestsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-files',
    title: 'Upgrade from 0.51: files, forms and request sizes',
    description:
      'What Sovrium 0.52.0 does with the same config when a file is replaced, when a form is sent with files, and when a request is large.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'files', 'forms', '413', 'delete'],
    order: 10_612.55,
    sidebarLabel: 'From 0.51: files & forms',
    body: upgradeFrom051FilesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-form-answers',
    title: 'Upgrade from 0.51: form answers to look at',
    description:
      'A read-only query that lists the form answers naming a file somebody else stored, to judge once after the move to Sovrium 0.52.0.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'form answers', 'query', 'files'],
    order: 10_612.6,
    sidebarLabel: 'From 0.51: form answers',
    body: upgradeFrom051FormAnswersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-backup',
    title: 'Upgrade from 0.51: backup and restore',
    description:
      'What sovrium backup and sovrium restore refuse, use and leave out in Sovrium 0.52.0, and when to look at an earlier restore.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'backup', 'restore', 'psql', 'PGHOSTADDR'],
    order: 10_612.65,
    sidebarLabel: 'From 0.51: backup & restore',
    body: upgradeFrom051BackupBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-projects',
    title: 'Upgrade from 0.51: init and bundle',
    description:
      'What sovrium init and sovrium bundle leave out, refuse and start in Sovrium 0.52.0.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'sovrium init', 'sovrium bundle', 'git'],
    order: 10_612.7,
    sidebarLabel: 'From 0.51: init & bundle',
    body: upgradeFrom051ProjectsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-accounts',
    title: 'Upgrade from 0.51: accounts and erasure',
    description:
      'What deleting an account removes in Sovrium 0.52.0, what it answers, and what to look at once in earlier deletions.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'erasure', 'delete account', 'personalData'],
    order: 10_612.75,
    sidebarLabel: 'From 0.51: accounts',
    body: upgradeFrom051AccountsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-passkeys',
    title: 'Upgrade from 0.51: passkeys',
    description:
      'Passkeys that could not sign in now do in Sovrium 0.52.0, and what requireForAdmin asks a passkey for.',
    keywords: ['sovrium', 'upgrade', '0.51', '0.52', 'passkey', 'requireForAdmin', '404'],
    order: 10_612.8,
    sidebarLabel: 'From 0.51: passkeys',
    body: upgradeFrom051PasskeysBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'upgrade-from-0-51-warnings',
    title: 'Upgrade from 0.51: warnings refused from 0.54.0',
    description:
      'The weak secret and the date field name Sovrium still starts with a warning, each with its fix.',
    keywords: [
      'sovrium',
      'upgrade',
      '0.51',
      '0.52',
      'warning',
      '0.53',
      '0.54',
      'AUTH_SECRET',
      'organizations',
    ],
    order: 10_612.9,
    sidebarLabel: 'From 0.51: warnings',
    body: upgradeFrom051WarningsBody,
    documents: [],
    stories: [],
  }),
]
