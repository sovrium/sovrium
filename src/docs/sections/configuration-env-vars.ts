/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import envVarsAccessBody from '@/cli/commands/env-vars-access.docs.md' with { type: 'file' }
import envVarsAiBody from '@/cli/commands/env-vars-ai.docs.md' with { type: 'file' }
import envVarsAutomationsBody from '@/cli/commands/env-vars-automations.docs.md' with { type: 'file' }
import envVarsBrowserBody from '@/cli/commands/env-vars-browser.docs.md' with { type: 'file' }
import envVarsDatabaseBody from '@/cli/commands/env-vars-database.docs.md' with { type: 'file' }
import envVarsDocumentsBody from '@/cli/commands/env-vars-documents.docs.md' with { type: 'file' }
import envVarsHostingBody from '@/cli/commands/env-vars-hosting.docs.md' with { type: 'file' }
import envVarsObservabilityBody from '@/cli/commands/env-vars-observability.docs.md' with { type: 'file' }
import envVarsProjectBody from '@/cli/commands/env-vars-project.docs.md' with { type: 'file' }
import envVarsSecretsBody from '@/cli/commands/env-vars-secrets.docs.md' with { type: 'file' }
import envVarsServicesBody from '@/cli/commands/env-vars-services.docs.md' with { type: 'file' }
import envVarsBody from '@/cli/commands/env-vars.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The environment-variable articles of the Configuration section.
 *
 * They live in their own module rather than in `configuration.ts` because
 * that file is at its line ceiling. They stay part of Configuration, in their
 * published order, and the section assembles them by spread.
 */
export const envVarsArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'env-vars',
    title: 'Environment Variables: Server Address and Config Source',
    description:
      'Put the app on a server: the port and interface it binds, its public address, which config file it runs, and what NODE_ENV=production changes.',
    keywords: [
      'sovrium',
      'environment variables',
      'PORT',
      'BASE_URL',
      'NODE_ENV',
      'APP_SCHEMA',
      'APP_SCHEMA_FILE',
      'SOVRIUM_BIND_HOST',
    ],
    order: 1210,
    sidebarLabel: 'Env Vars: Server',
    body: envVarsBody,
    documents: [],
    stories: ['US-CLI-STARTING-SERVER-BIND-HOST'],
  }),
  defineArticle({
    slug: 'env-vars-database',
    title: 'Environment Variables: Database',
    description:
      'Choose SQLite or PostgreSQL with DATABASE_URL, and bound how long a request statement may run, on PostgreSQL and on SQLite.',
    keywords: ['DATABASE_URL', 'DATABASE_STATEMENT_TIMEOUT_MS', 'PostgreSQL', 'SQLite', '504'],
    order: 1210.5,
    sidebarLabel: 'Env Vars: Database',
    body: envVarsDatabaseBody,
    documents: [],
    stories: [
      'US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-001',
      'US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-002',
      'US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-003',
      'US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-004',
    ],
  }),
  defineArticle({
    slug: 'env-vars-secrets',
    title: 'Environment Variables: Encryption Key and Session Secret',
    description:
      'The encryption key for stored credentials and the secret that signs sessions: provisioned on their own, and when to set the key yourself.',
    keywords: [
      'SOVRIUM_ENCRYPTION_KEY',
      'AUTH_SECRET',
      'sovrium secret generate',
      'sovrium secret adopt',
    ],
    order: 1210.7,
    sidebarLabel: 'Env Vars: Secrets',
    body: envVarsSecretsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-project',
    title: 'Environment Variables: Project Folder and Supervisor',
    description:
      'What a supervisor sets: the project root a config is found in and jailed to, the config file, the stop on end-of-file and the install method.',
    keywords: [
      'sovrium',
      'environment variables',
      'SOVRIUM_PROJECT_DIR',
      'SOVRIUM_CONFIG_FILE',
      'SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE',
      'SOVRIUM_INSTALL_METHOD',
    ],
    order: 1212,
    sidebarLabel: 'Env Vars: Project',
    body: envVarsProjectBody,
    documents: [],
    // No `stories:`. Every story this article's content is about is already
    // cited exactly once elsewhere — the CLI commands start requirement and
    // The CLI server management requirement under `cli-api`
    // under `operations` — and the coverage gate treats a second claim on one
    // id as an error, not as better coverage.
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-hosting',
    title: 'Environment Variables: Hosting Under a Supervisor',
    description:
      'Running under systemd, a container orchestrator or a socket proxy: a busy port that refuses, a Unix socket, exit when idle, and JSON logs.',
    keywords: [
      'sovrium',
      'environment variables',
      'SOVRIUM_STRICT_PORT',
      'SOVRIUM_LISTEN_UNIX',
      'SOVRIUM_IDLE_EXIT_SECONDS',
      'SOVRIUM_LOG_FORMAT',
      'systemd',
      'socket activation',
    ],
    order: 1214,
    sidebarLabel: 'Env Vars: Hosting',
    body: envVarsHostingBody,
    documents: [],
    stories: [
      'US-CLI-STARTING-SERVER-STRICT-PORT',
      'US-CLI-STARTING-SERVER-UNIX-SOCKET-AND-IDLE-EXIT',
      'US-CLI-SERVER-LOGGING-JSON-FORMAT',
    ],
  }),
  defineArticle({
    slug: 'env-vars-access',
    title: 'Environment Variables: Framing, Public Dev and Draft Languages',
    description:
      'Let your own sites frame the app or its forms, say a dev instance is public on purpose, and review draft languages before publishing.',
    keywords: [
      'SOVRIUM_FRAME_ANCESTORS',
      'SOVRIUM_FORM_EMBED_ORIGINS',
      'SOVRIUM_DEV_PUBLIC',
      'PAGES_PREVIEW_DRAFT_LANGUAGES',
      'embed',
    ],
    order: 1214.5,
    sidebarLabel: 'Env Vars: Public Access',
    body: envVarsAccessBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-services',
    title: 'Environment Variables: File Storage and Uploads',
    description:
      'Store uploaded files on local disk, in PostgreSQL or in S3-compatible object storage, and cap upload sizes; the other services have their own pages.',
    keywords: [
      'sovrium',
      'STORAGE_PROVIDER',
      'STORAGE_S3_ENDPOINT',
      'STORAGE_S3_BUCKET',
      'STORAGE_MAX_FILE_SIZE',
      'S3',
      'MinIO',
    ],
    order: 1215,
    sidebarLabel: 'Env Vars: Storage',
    body: envVarsServicesBody,
    documents: [],
    // The observability stories moved with their content to `env-vars-observability`.
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-observability',
    title: 'Environment Variables: Observability Export',
    description:
      'Send errors, logs, traces and metrics to your own backends over the Sentry and OTLP protocols, one variable per signal, and set the log level.',
    keywords: [
      'SENTRY_DSN',
      'OTEL_EXPORTER_OTLP_ENDPOINT',
      'OTLP',
      'OTEL_TRACES_SAMPLER',
      'LOG_LEVEL',
    ],
    order: 1215.5,
    sidebarLabel: 'Env Vars: Observability',
    body: envVarsObservabilityBody,
    documents: [],
    stories: [
      'US-INFRASTRUCTURE-OBSERVABILITY-BANNER',
      'US-INFRASTRUCTURE-OBSERVABILITY-DEFAULT-OFF',
      'US-INFRASTRUCTURE-OBSERVABILITY-ERROR-REPORTING',
      'US-INFRASTRUCTURE-OBSERVABILITY-LOG-EXPORT',
      'US-INFRASTRUCTURE-OBSERVABILITY-METRICS',
      'US-INFRASTRUCTURE-OBSERVABILITY-PERFORMANCE',
      'US-INFRASTRUCTURE-OBSERVABILITY-TRACING',
    ],
  }),
  defineArticle({
    slug: 'env-vars-ai',
    title: 'Environment Variables: AI Provider and Conversations',
    description:
      'Turn AI on with a provider and a model, let it read pictures, keep or delete conversations, and let your sites embed an agent.',
    keywords: [
      'sovrium',
      'AI_PROVIDER',
      'AI_API_KEY',
      'AI_MODEL',
      'AI_VISION',
      'AI_MEMORY_MAX_AGE_DAYS',
      'SOVRIUM_AGENT_EMBED_ORIGINS',
    ],
    order: 1216,
    sidebarLabel: 'Env Vars: AI',
    body: envVarsAiBody,
    documents: [],
    // No `stories:`: the AI stories are claimed by the articles that document
    // the chat, memory and retrieval themselves.
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-documents',
    title: 'Environment Variables: Document Rendering',
    description:
      'The browser that renders HTML templates to PDFs and images: a local Chrome, a Chrome sidecar or Gotenberg, and what to do when Chrome will not start.',
    keywords: [
      'sovrium',
      'RENDERER_PROVIDER',
      'RENDERER_CHROME_PATH',
      'RENDERER_CDP_URL',
      'RENDERER_TIMEOUT_MS',
      'PDF',
      'Chrome',
      'Gotenberg',
    ],
    order: 1217,
    sidebarLabel: 'Env Vars: Documents',
    body: envVarsDocumentsBody,
    documents: [],
    // No `stories:` yet: the document-action stories are claimed by the
    // articles that document the actions themselves.
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-browser',
    title: 'Environment Variables: Browser Automation',
    description:
      'The browser that automation steps drive, off on a server until switched on, and the Chrome it shares with document rendering.',
    keywords: [
      'sovrium',
      'BROWSER_PROVIDER',
      'BROWSER_BACKEND',
      'BROWSER_CHROME_PATH',
      'BROWSER_CDP_URL',
      'BROWSER_NO_SANDBOX',
      'browser automation',
      'Chrome',
    ],
    order: 1218,
    sidebarLabel: 'Env Vars: Browser',
    body: envVarsBrowserBody,
    documents: [],
    // The browser stories are claimed by the article that documents the action.
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-automations',
    title: 'Environment Variables: Automation Limits',
    description:
      'How long an automation run may last, how much work and data one run may hold, and how long ended runs are kept.',
    keywords: [
      'sovrium',
      'automations',
      'limits',
      'SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS',
      'SOVRIUM_AUTOMATION_MAX_RUN_STEPS',
      'SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES',
      'SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS',
    ],
    order: 1219,
    sidebarLabel: 'Env Vars: Automation Limits',
    body: envVarsAutomationsBody,
    documents: [],
    // The automation stories are claimed by the articles that document each feature.
    stories: [],
  }),
]
