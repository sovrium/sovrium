/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AutomationInputSchema } from '@/domain/models/app/automations/automation'
import automationRetryFailureBody from '@/domain/models/app/automations/automation-retry-failure.docs.md' with { type: 'file' }
import automationRunHistoryBody from '@/domain/models/app/automations/automation-run-history.docs.md' with { type: 'file' }
import automationRunsBody from '@/domain/models/app/automations/automation-runs.docs.md' with { type: 'file' }
import automationTriggersBody from '@/domain/models/app/automations/automation-triggers.docs.md' with { type: 'file' }
import automationsOverviewBody from '@/domain/models/app/automations/automations-overview.docs.md' with { type: 'file' }
import documentTemplateHelpersBody from '@/domain/models/app/automations/document-template-helpers.docs.md' with { type: 'file' }
import { RetryConfigSchema } from '@/domain/models/app/automations/retry'
import templateEscapingBody from '@/domain/models/app/automations/template-escaping.docs.md' with { type: 'file' }
import templateHelpersBody from '@/domain/models/app/automations/template-helpers.docs.md' with { type: 'file' }
import { ConnectionOperationSchema, OAuth2ConnectionSchema } from '@/domain/models/app/connections'
import automationConnectionOperationsBody from '@/domain/models/app/connections/connection-operations.docs.md' with { type: 'file' }
import automationConnectionsBody from '@/domain/models/app/connections/connections.docs.md' with { type: 'file' }
import automationOAuth2ConnectionsBody from '@/domain/models/app/connections/oauth2-connections.docs.md' with { type: 'file' }
import { EnvVarSchema } from '@/domain/models/app/env'
import automationEnvSecretStoresBody from '@/domain/models/app/env/env-secret-stores.docs.md' with { type: 'file' }
import automationEnvVarsBody from '@/domain/models/app/env/env.docs.md' with { type: 'file' }
import { connectionArticles } from './automation-connections'
import { isRegroupedAutomationArticle } from './automation-groups'
import { automationDetailArticles } from './automations-detail'
import { defineArticle, defineSection } from './define'

export const automations = defineSection({
  slug: 'automations',
  title: 'Automations',
  order: 5000,
  tab: 'automations',
  articles: [
    defineArticle({
      slug: 'automations-overview',
      title: 'Automations Overview',
      description:
        'Event-driven workflows: a single trigger paired with an ordered list of actions, with data flowing between steps via template variables.',
      keywords: [
        'sovrium',
        'automations',
        'workflows',
        'triggers',
        'actions',
        'event-driven',
        'template variables',
        'concurrency',
        'runs',
      ],
      order: 5000,
      sidebarLabel: 'Automations Overview',
      body: automationsOverviewBody,
      documents: [AutomationInputSchema],
      stories: [
        'US-AUTOMATIONS-AUTOMATION-DEFINITIONS-001',
        'US-AUTOMATIONS-AUTOMATION-DEFINITIONS-002',
        'US-AUTOMATIONS-RUNS-API',
        'US-AUTOMATIONS-STEP-METADATA',
      ],
    }),
    defineArticle({
      slug: 'template-helpers',
      title: 'Template Helpers',
      description:
        'Every helper you can call in a template (text, numbers, dates, lists, logic, encoding, types) with its arguments and an example.',
      keywords: [
        'sovrium',
        'template helpers',
        'handlebars',
        'escapeHtml',
        'safeHtml',
        'pluralize',
        'formatDate',
        'formatCurrency',
        'urlPath',
        'chunk',
        'escaping',
      ],
      order: 5005,
      sidebarLabel: 'Template Helpers',
      body: templateHelpersBody,
      documents: [],
      stories: ['US-AUTOMATIONS-TEMPLATE-HELPERS'],
    }),
    defineArticle({
      slug: 'template-escaping',
      title: 'Template Escaping',
      description:
        'How a value a template inserts is encoded for the place it lands: an HTML body, an SVG or Word file, a URL, a JSON body or plain text.',
      keywords: ['sovrium', 'templates', 'escaping', 'html', 'url', 'json', 'safeHtml'],
      order: 5005.5,
      sidebarLabel: 'Template Escaping',
      body: templateEscapingBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'document-template-helpers',
      title: 'Document Template Helpers',
      description:
        'Helpers only document and email templates have (page breaks, pictures, QR codes, translations), partials and layouts, Word templates and bucket template limits.',
      keywords: [
        'sovrium',
        'document templates',
        'email templates',
        'pageBreak',
        'image',
        'qrcode',
        'translations',
        'partials',
        'layouts',
        'word templates',
        'bucket templates',
      ],
      order: 5006,
      sidebarLabel: 'Document Template Helpers',
      body: documentTemplateHelpersBody,
      documents: [],
      stories: ['US-AUTOMATIONS-TEMPLATING-HELPERS', 'US-AUTOMATIONS-TEMPLATING-TRANSLATIONS'],
    }),
    defineArticle({
      slug: 'automation-triggers',
      title: 'Triggers Overview',
      description:
        'The nine trigger types at a glance: what starts each, the context it exposes, how one automation starts on several, and where each is configured in detail.',
      keywords: [
        'sovrium',
        'automation triggers',
        'trigger types',
        'webhook',
        'cron',
        'record',
        'auth',
        'form',
        'manual',
        'automation-call',
        'automation-failure',
        'comment',
        'trigger context',
        'multiple triggers',
      ],
      order: 5010,
      sidebarLabel: 'Triggers Overview',
      body: automationTriggersBody,
      documents: [],
      stories: ['US-AUTOMATIONS-TRIGGERS-001', 'US-AUTOMATIONS-TRIGGERS-MULTIPLE-TRIGGERS'],
    }),
    defineArticle({
      slug: 'automation-runs',
      title: 'Automation Runs',
      description:
        'Monitor, debug, replay, and cancel automation executions via the runs API, with run and step statuses.',
      keywords: [
        'sovrium',
        'automation runs',
        'run status',
        'step status',
        'replay',
        'cancel',
        'pending',
        'running',
        'completed',
        'failed',
        'skipped',
        'runs API',
      ],
      order: 5020,
      sidebarLabel: 'Runs',
      body: automationRunsBody,
      documents: [],
      stories: ['US-AUTOMATIONS-RETRY-AND-FAILURE-008'],
    }),
    defineArticle({
      slug: 'automation-run-history',
      title: 'Run History & Pausing',
      description:
        'How long runs are kept, how much of each run a trigger keeps, confidential automations, and pausing an automation by hand or after repeated failures.',
      keywords: [
        'sovrium',
        'automation runs',
        'retention',
        'history',
        'confidential',
        'pause',
        'autopause',
      ],
      order: 5025,
      sidebarLabel: 'History & Pausing',
      body: automationRunHistoryBody,
      documents: [],
      stories: ['US-AUTOMATIONS-OPERATIONAL-PAUSE', 'US-AUTOMATIONS-OPERATIONAL-PAUSE-AUTO'],
    }),
    defineArticle({
      slug: 'automation-retry-failure',
      title: 'Retry & Failure Handling',
      description:
        'Retry policies (fixed or exponential), automation and action timeouts, dead-letter exhaustion, idempotent resume, deduplication and partial-failure recovery.',
      keywords: [
        'sovrium',
        'automation retry',
        'maxAttempts',
        'exponential backoff',
        'timeout',
        'dead letter',
        'exhausted',
        'idempotency',
        'deduplication',
        'continueOnError',
        'partial failure',
      ],
      order: 5030,
      sidebarLabel: 'Retry & Failure',
      body: automationRetryFailureBody,
      documents: [RetryConfigSchema],
      stories: [
        'US-AUTOMATIONS-RETRY-AND-FAILURE-001',
        'US-AUTOMATIONS-RETRY-AND-FAILURE-002',
        'US-AUTOMATIONS-RETRY-AND-FAILURE-004',
        'US-AUTOMATIONS-RETRY-AND-FAILURE-005',
        'US-AUTOMATIONS-RETRY-AND-FAILURE-006',
        'US-AUTOMATIONS-RETRY-AND-FAILURE-007',
        'US-AUTOMATIONS-RETRY-AND-FAILURE-009',
        'US-AUTOMATIONS-RETRY-AND-FAILURE-010',
        'US-AUTOMATIONS-SAFETY-INFINITE-LOOP-DETECTION',
      ],
    }),
    defineArticle({
      slug: 'automation-connections',
      title: 'Connections',
      description:
        "Store an external service's credentials once and name them on a step; what a step that names one may call, and a credential not yet set.",
      keywords: [
        'sovrium',
        'connections',
        'oauth2',
        'api key',
        'basic auth',
        'bearer token',
        'token exchange',
        'token refresh',
        'pkce',
        'app scope',
        'per-user tokens',
        '$connection',
      ],
      order: 5040,
      sidebarLabel: 'Connections',
      body: automationConnectionsBody,
      documents: [],
      stories: [
        'US-AUTOMATIONS-CONNECTIONS-ACTION-AUTH',
        'US-AUTOMATIONS-CONNECTIONS-CONFIGURATION',
      ],
    }),
    defineArticle({
      slug: 'automation-oauth2-connections',
      title: 'OAuth2 Connections',
      description:
        'Connect a service through its OAuth2 consent flow once: provider presets, the redirect address, and a token shared by the app or kept per person.',
      keywords: [
        'sovrium',
        'connections',
        'oauth2',
        'token refresh',
        'pkce',
        'client credentials',
        'app scope',
        'per-user tokens',
        'credential requests',
        'reconnect',
      ],
      order: 5042,
      sidebarLabel: 'OAuth2 Connections',
      body: automationOAuth2ConnectionsBody,
      documents: [OAuth2ConnectionSchema],
      stories: [
        'US-AUTOMATIONS-CONNECTIONS-APP-SCOPED-TOKENS',
        'US-AUTOMATIONS-CONNECTIONS-CUSTOM-PARAMS',
        'US-AUTOMATIONS-CONNECTIONS-DEFAULT-REDIRECT-URI',
        'US-AUTOMATIONS-CONNECTIONS-OAUTH2-FLOW',
        'US-AUTOMATIONS-CONNECTIONS-PER-USER-TOKENS',
        'US-AUTOMATIONS-CONNECTIONS-PROVIDER-SHORTHAND',
        'US-AUTOMATIONS-CONNECTIONS-TOKEN-REFRESH',
      ],
    }),
    defineArticle({
      slug: 'automation-connection-operations',
      title: 'Connection Operations',
      description:
        "Declare a connected service's endpoints once (method, path, typed parameters, pagination) and call them by name from any automation step.",
      keywords: [
        'sovrium',
        'connections',
        'operations',
        'baseUrl',
        'connection call',
        'pagination',
        'multipart/related',
        'raw body',
      ],
      order: 5045,
      sidebarLabel: 'Connection Operations',
      body: automationConnectionOperationsBody,
      documents: [ConnectionOperationSchema],
      stories: ['US-AUTOMATIONS-CONNECTIONS-OPERATIONS'],
    }),
    defineArticle({
      slug: 'automation-env-vars',
      title: 'Environment Variables',
      description:
        'Declare environment variables and secrets for automations under app.env, then reference them with $env.VAR, never logged.',
      keywords: [
        'sovrium',
        'environment variables',
        'app.env',
        'secrets',
        '$env',
        'automations',
        'required',
        'default',
        'redaction',
      ],
      order: 5050,
      sidebarLabel: 'Environment Variables',
      body: automationEnvVarsBody,
      documents: [EnvVarSchema],
      stories: [],
    }),
    defineArticle({
      slug: 'automation-env-secret-stores',
      title: 'Environment Variables: Secret Stores',
      description:
        'Read an app variable from HashiCorp Vault or AWS Secrets Manager with fromStore, and the operator variables that point the server at the store.',
      keywords: [
        'sovrium',
        'secret store',
        'fromStore',
        'vault',
        'aws secrets manager',
        'SECRETS_PROVIDER',
        'rotation',
      ],
      order: 5051,
      sidebarLabel: 'Secret Stores',
      body: automationEnvSecretStoresBody,
      documents: [],
      stories: [],
    }),
    ...connectionArticles,
    ...automationDetailArticles.filter((article) => !isRegroupedAutomationArticle(article)),
  ],
})
