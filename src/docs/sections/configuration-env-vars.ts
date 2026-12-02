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
    title: 'Environment Variables: App, Server and Database',
    description:
      'Infrastructure configuration read from the environment: the server it binds, its public address, proxies, rate limits, outbound rules and operator emails.',
    keywords: [
      'sovrium',
      'environment variables',
      'PORT',
      'BASE_URL',
      'DATABASE_URL',
      'SOVRIUM_ENCRYPTION_KEY',
      'AUTH_SECRET',
      'TRUSTED_PROXY_HOPS',
      'SOVRIUM_BIND_HOST',
    ],
    order: 1210,
    sidebarLabel: 'Env Vars: Core',
    body: envVarsBody,
    documents: [],
    stories: ['US-CLI-STARTING-SERVER-BIND-HOST'],
  }),
  defineArticle({
    slug: 'env-vars-database',
    title: 'Environment Variables: Database',
    description:
      'Choose SQLite or PostgreSQL with DATABASE_URL, size the connection pool, add read replicas, and upgrade old timestamp columns.',
    keywords: [
      'DATABASE_URL',
      'DATABASE_POOL_MAX',
      'DATABASE_READ_REPLICA_URLS',
      'read replica',
      'PostgreSQL',
      'SQLite',
      'timestamptz',
    ],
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
    title: 'Environment Variables: Secrets',
    description:
      'The encryption key for stored credentials, the secret that signs sessions, the first administrator, and the OAuth provider credentials.',
    keywords: [
      'SOVRIUM_ENCRYPTION_KEY',
      'AUTH_SECRET',
      'AUTH_ADMIN_EMAIL',
      'AUTH_ADMIN_PASSWORD',
      'GOOGLE_CLIENT_ID',
      'OAuth',
    ],
    order: 1210.7,
    sidebarLabel: 'Env Vars: Secrets',
    body: envVarsSecretsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-project',
    title: 'Environment Variables: Project and Data Directories',
    description:
      'The four path variables a supervisor sets: the project root a config is found in and jailed to, the config file, the EOF stop request and the data directory.',
    keywords: [
      'sovrium',
      'environment variables',
      'SOVRIUM_PROJECT_DIR',
      'SOVRIUM_CONFIG_FILE',
      'SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE',
      'SOVRIUM_INSTALL_METHOD',
      'SOVRIUM_DATA_DIR',
      'SOVRIUM_LOCK_DIR',
    ],
    order: 1212,
    sidebarLabel: 'Env Vars: Directories',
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
      'Running under systemd, a container orchestrator or a socket proxy: a busy port that refuses, a Unix socket, exit when idle, JSON logs and supervisor switches.',
    keywords: [
      'sovrium',
      'environment variables',
      'SOVRIUM_STRICT_PORT',
      'SOVRIUM_LISTEN_UNIX',
      'SOVRIUM_IDLE_EXIT_SECONDS',
      'SOVRIUM_LOG_FORMAT',
      'SOVRIUM_FORMS_AUDIENCE',
      'SOVRIUM_REQUEST_IDLE_TIMEOUT_S',
      'SOVRIUM_HOST_ACTIONS',
      'SOVRIUM_INSTANCES_DIR',
      'SOVRIUM_BUNDLE_PUBLIC_KEYS',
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
    title: 'Environment Variables: Public Access',
    description:
      'Frame the app or its forms from your sites, gate a staging instance behind a token, preview draft languages, allow another origin, redirect a retired host.',
    keywords: [
      'SOVRIUM_FRAME_ANCESTORS',
      'SOVRIUM_PREVIEW_TOKEN',
      'SOVRIUM_CORS_ORIGINS',
      'SOVRIUM_REDIRECT_HOST',
      'CORS',
      'private preview',
    ],
    order: 1214.5,
    sidebarLabel: 'Env Vars: Public Access',
    body: envVarsAccessBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-services',
    title: 'Environment Variables: Storage, Email and Observability',
    description:
      'The service variables, every one of them off, local or frugal by default: storage, email, the MCP server, SMS, search, eco levers and static builds.',
    keywords: [
      'sovrium',
      'STORAGE_PROVIDER',
      'SMTP_HOST',
      'MCP_ENABLED',
      'ECO_MODE',
      'SOVRIUM_GENERATE_SITEMAP',
    ],
    order: 1215,
    sidebarLabel: 'Env Vars: Services',
    body: envVarsServicesBody,
    documents: [],
    // The observability stories moved with their content to `env-vars-observability`.
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-observability',
    title: 'Environment Variables: Observability Export',
    description:
      'Send errors, logs, traces and metrics to your own backends over Sentry and OTLP, open a Prometheus endpoint, and read where a page spends its time.',
    keywords: [
      'SENTRY_DSN',
      'OTEL_EXPORTER_OTLP_ENDPOINT',
      'OTLP',
      'SOVRIUM_METRICS_TOKEN',
      'Server-Timing',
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
    title: 'Environment Variables: AI and Speech',
    description:
      'The AI provider and model, the limits on each chat turn and on the files a chat reads, how long conversations are kept, document retrieval and speech-to-text.',
    keywords: [
      'sovrium',
      'AI_PROVIDER',
      'AI_VISION',
      'AI_CHAT_RATE_LIMIT',
      'AI_CHAT_MAX_FILE_CHARS',
      'AI_MEMORY_MAX_AGE_DAYS',
      'AI_RAG_CHUNK_SIZE',
      'STT_PROVIDER',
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
      'The browser that renders HTML templates to PDFs and images (local Chrome, a Chrome sidecar or Gotenberg), the limits on each render, what a template may load.',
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
      'The browser that automation steps drive, off on a server until switched on: the Chrome it shares with document rendering, its limits and what it may reach.',
    keywords: [
      'sovrium',
      'BROWSER_PROVIDER',
      'BROWSER_BACKEND',
      'BROWSER_CHROME_PATH',
      'BROWSER_CDP_URL',
      'BROWSER_HOLD_MAX_MS',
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
      'How long an automation run may last, how much work and data one run may hold, and how many emails, text messages and transferred bytes it may send.',
    keywords: [
      'sovrium',
      'automations',
      'limits',
      'SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS',
      'SOVRIUM_AUTOMATION_MAX_RUN_STEPS',
      'SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES',
      'SOVRIUM_AUTOMATION_SMS_PER_HOUR',
    ],
    order: 1219,
    sidebarLabel: 'Env Vars: Automation Limits',
    body: envVarsAutomationsBody,
    documents: [],
    // The automation stories are claimed by the articles that document each feature.
    stories: [],
  }),
]
