/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computerActionArticles } from './automation-actions-computer'
import { actionDetailArticles } from './automation-actions-detail'
import { flowDetailArticles } from './automation-actions-flow'
import { instanceActionArticles } from './automation-actions-instance'
import { integrationDetailArticles } from './automation-integrations-detail'
import { documentActionArticles } from './automation-integrations-documents'
import { triggerDetailArticles } from './automation-triggers-detail'
import { automationDetailArticles } from './automations-detail'
import { defineSection } from './define'
import type { DocArticle, DocSection } from './define'

/**
 * The Automations tab's extra rail groups. A rail group holds at most twenty
 * articles, so the pages split out of the Automations, Triggers, Actions and
 * Integrations articles are filed here, each existing article keeping its
 * group and its address. The parent manifests leave out every slug listed
 * below (`isRegroupedAutomationArticle`).
 */
const pool: readonly DocArticle[] = [
  ...automationDetailArticles,
  ...triggerDetailArticles,
  ...actionDetailArticles,
  ...flowDetailArticles,
  ...computerActionArticles,
  ...instanceActionArticles,
  ...integrationDetailArticles,
  ...documentActionArticles,
]

const take = (slugs: readonly string[]): readonly DocArticle[] =>
  slugs.flatMap((slug) => pool.filter((candidate) => candidate.slug === slug))

const groups = {
  templates: [
    'template-number-helpers',
    'template-date-helpers',
    'template-list-helpers',
    'template-logic-helpers',
    'template-partials',
  ],
  inboundEmail: [
    'trigger-inbound-email-data',
    'trigger-inbound-email-safety',
    'trigger-inbound-email-retention',
  ],
  stepsFlow: [
    'automation-action-families',
    'automation-state-actions',
    'automation-date-arithmetic',
    'automation-loop-actions',
    'automation-flow-goto-stop',
    'automation-approval-emails',
    'automation-code-action-calls',
  ],
  stepsSystems: [
    'automation-instance-lifecycle',
    'automation-instance-health-logs',
    'automation-instance-backup-seed',
    'automation-instance-host-privacy',
    'automation-browser-safety',
    'automation-browser-secrets',
    'automation-browser-screenshot-masking',
    'automation-browser-sessions',
    'automation-browser-self-heal',
    'automation-browser-agent-credentials',
    'automation-browser-agent-secret-turns',
    'automation-browser-agent-page-reading',
    'automation-computer-open-clipboard',
    'automation-computer-folders',
    'automation-computer-search-print',
  ],
  integrationsData: [
    'automation-record-list-aggregate',
    'automation-record-batches',
    'automation-record-acting-as',
    'automation-calendar-invites',
    'automation-file-metadata-links',
    'automation-file-csv-spreadsheets',
    'automation-file-images-audio',
    'automation-document-output',
    'automation-document-images',
    'automation-document-convert',
    'automation-pdf-pages',
    'automation-pdf-marks',
    'automation-pdf-forms',
  ],
  integrationsServices: [
    'automation-http-failures',
    'automation-webhook-send-response',
    'automation-email-templates',
    'automation-email-lists',
    'automation-email-suppression',
    'automation-analytics-track',
    'automation-ai-extract',
    'automation-ai-transcribe',
    'automation-ai-agent-step',
    'automation-auth-roles-groups',
    'automation-auth-access-grants',
    'automation-auth-oauth-clients',
  ],
} as const

const regrouped: ReadonlySet<string> = new Set(Object.values(groups).flat())

/** True for an article filed in one of the groups below, not in its parent's. */
export const isRegroupedAutomationArticle = (article: DocArticle): boolean =>
  regrouped.has(article.slug)

export const automationTemplates: DocSection = defineSection({
  slug: 'automation-templates',
  title: 'Template Helpers by Family',
  order: 5050,
  tab: 'automations',
  articles: take(groups.templates),
})

export const automationInboundEmail: DocSection = defineSection({
  slug: 'automation-inbound-email',
  title: 'Inbound Email',
  order: 5150,
  tab: 'automations',
  articles: take(groups.inboundEmail),
})

export const automationStepsFlow: DocSection = defineSection({
  slug: 'automation-steps-flow',
  title: 'Flow, Data & Approval Steps',
  order: 5250,
  tab: 'automations',
  articles: take(groups.stepsFlow),
})

export const automationStepsSystems: DocSection = defineSection({
  slug: 'automation-steps-systems',
  title: 'Apps, Browser & Computer Steps',
  order: 5300,
  tab: 'automations',
  articles: take(groups.stepsSystems),
})

export const automationIntegrationsData: DocSection = defineSection({
  slug: 'automation-integrations-data',
  title: 'Records, Files & Documents',
  order: 5450,
  tab: 'automations',
  articles: take(groups.integrationsData),
})

export const automationIntegrationsServices: DocSection = defineSection({
  slug: 'automation-integrations-services',
  title: 'Web, Email, AI & Auth',
  order: 5500,
  tab: 'automations',
  articles: take(groups.integrationsServices),
})
