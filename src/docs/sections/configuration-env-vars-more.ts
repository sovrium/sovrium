/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import envVarsAccessOriginsBody from '@/cli/commands/env-vars-access-origins.docs.md' with { type: 'file' }
import envVarsAccessPreviewBody from '@/cli/commands/env-vars-access-preview.docs.md' with { type: 'file' }
import envVarsAiChatBody from '@/cli/commands/env-vars-ai-chat.docs.md' with { type: 'file' }
import envVarsAiFilesBody from '@/cli/commands/env-vars-ai-files.docs.md' with { type: 'file' }
import envVarsAiKnowledgeBody from '@/cli/commands/env-vars-ai-knowledge.docs.md' with { type: 'file' }
import envVarsAutomationsMachineBody from '@/cli/commands/env-vars-automations-machine.docs.md' with { type: 'file' }
import envVarsAutomationsSendingBody from '@/cli/commands/env-vars-automations-sending.docs.md' with { type: 'file' }
import envVarsBrowserLimitsBody from '@/cli/commands/env-vars-browser-limits.docs.md' with { type: 'file' }
import envVarsDataDirBody from '@/cli/commands/env-vars-data-dir.docs.md' with { type: 'file' }
import devModeSeedBody from '@/cli/commands/env-vars-dev-mode-and-seed.docs.md' with { type: 'file' }
import envVarsDiagnosticsBody from '@/cli/commands/env-vars-diagnostics.docs.md' with { type: 'file' }
import envVarsDocumentsLimitsBody from '@/cli/commands/env-vars-documents-limits.docs.md' with { type: 'file' }
import envVarsMetricsTimingBody from '@/cli/commands/env-vars-metrics-timing.docs.md' with { type: 'file' }
import envVarsOfficeBody from '@/cli/commands/env-vars-office.docs.md' with { type: 'file' }
import envVarsSecretsAdminBody from '@/cli/commands/env-vars-secrets-admin.docs.md' with { type: 'file' }
import envVarsSecretsAppKeysBody from '@/cli/commands/env-vars-secrets-app-keys.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The environment-variable articles split out of the longer env-var pages, one
 * per request they answer. They stay part of Configuration, ordered between
 * the pages they came from, and `configuration-env-vars.ts` spreads them.
 */
export const envVarsMoreArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'env-vars-secrets-app-keys',
    title: 'Environment Variables: Keys the App Declares',
    description:
      'Keep a key the app declares under env out of git: store, list and remove its value with sovrium secret, read once at start.',
    keywords: ['sovrium secret set', 'sovrium secret list', 'env', 'secrets.json', 'API key'],
    order: 1210.8,
    sidebarLabel: 'Env Vars: App Keys',
    body: envVarsSecretsAppKeysBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-secrets-admin',
    title: 'Environment Variables: First Administrator and OAuth',
    description:
      'Seed the first administrator account at start, and give each sign-in provider (Google, GitHub, Microsoft, Slack, GitLab) its client credentials.',
    keywords: [
      'AUTH_ADMIN_EMAIL',
      'AUTH_ADMIN_PASSWORD',
      'GOOGLE_CLIENT_ID',
      'OAuth',
      'sovrium admin create',
    ],
    order: 1210.9,
    sidebarLabel: 'Env Vars: Admin and OAuth',
    body: envVarsSecretsAdminBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-data-dir',
    title: 'Environment Variables: Data Directory',
    description:
      'Where a running app writes its database, key, lock, uploads, compiled stylesheet and config history, and where the stylesheet compile cache lives.',
    keywords: [
      'SOVRIUM_DATA_DIR',
      'SOVRIUM_LOCK_DIR',
      'SOVRIUM_CSS_FILE',
      'SOVRIUM_CONFIG_HISTORY_LIMIT',
      'SOVRIUM_TAILWIND_CACHE_DIR',
    ],
    order: 1212.3,
    sidebarLabel: 'Env Vars: Data Directory',
    body: envVarsDataDirBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-diagnostics',
    title: 'Environment Variables: Diagnostics and Test Switches',
    description:
      'Read the redacted failure reports a server keeps, make it fail on purpose in development, and answer outbound names and machine actions in tests.',
    keywords: [
      'sovrium report',
      'SOVRIUM_FAULT_INJECTION',
      'SOVRIUM_TEST_RESOLVE_HOST',
      'SOVRIUM_TEST_COMPUTER_HOST',
    ],
    order: 1212.6,
    sidebarLabel: 'Env Vars: Diagnostics',
    body: envVarsDiagnosticsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-access-preview',
    title: 'Environment Variables: Private Preview',
    description:
      'Keep a whole staging instance behind a secret token: every address answers 404 without it, and a browser is admitted by cookie.',
    keywords: ['SOVRIUM_PREVIEW_TOKEN', 'private preview', 'staging', 'noindex'],
    order: 1214.6,
    sidebarLabel: 'Env Vars: Private Preview',
    body: envVarsAccessPreviewBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-access-origins',
    title: 'Environment Variables: Other Origins and Retired Hosts',
    description:
      'Let a front-end on another origin call the API as the signed-in visitor, and redirect every request on a retired hostname.',
    keywords: [
      'SOVRIUM_CORS_ORIGINS',
      'CORS',
      'SOVRIUM_REDIRECT_HOST',
      'SOVRIUM_REDIRECT_HOST_TARGET',
    ],
    order: 1214.7,
    sidebarLabel: 'Env Vars: Other Origins',
    body: envVarsAccessOriginsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-metrics-timing',
    title: 'Environment Variables: Metrics and Timing',
    description:
      'Open a Prometheus endpoint to a scraper holding a token, and read in the browser where a page or an API answer spends its time.',
    keywords: [
      'SOVRIUM_METRICS_TOKEN',
      'SOVRIUM_SERVER_TIMING',
      'SOVRIUM_API_SERVER_TIMING',
      'Server-Timing',
      'Prometheus',
    ],
    order: 1215.7,
    sidebarLabel: 'Env Vars: Metrics and Timing',
    body: envVarsMetricsTimingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-ai-chat',
    title: 'Environment Variables: AI Chat Limits',
    description:
      'Cap how often people may chat, how long a question may be, how long a model call may take and how far the chat goes before it answers.',
    keywords: [
      'AI_CHAT_RATE_LIMIT',
      'AI_ANON_RATE_LIMIT',
      'AI_CHAT_TIMEOUT',
      'AI_CHAT_MAX_TOOL_ITERATIONS',
      'rate limit',
    ],
    order: 1216.2,
    sidebarLabel: 'Env Vars: AI Chat',
    body: envVarsAiChatBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-ai-files',
    title: 'Environment Variables: AI Files, Summaries and Fields',
    description:
      'Cap how much of a chat file the model reads, how much of a view a summary button sends, and how fast AI fields refine records.',
    keywords: [
      'AI_CHAT_MAX_FILE_CHARS',
      'AI_CHAT_MAX_TURN_FILE_CHARS',
      'SOVRIUM_AI_SUMMARY_MAX_ROWS',
      'openAiSummary',
    ],
    order: 1216.4,
    sidebarLabel: 'Env Vars: AI Files',
    body: envVarsAiFilesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-ai-knowledge',
    title: 'Environment Variables: Knowledge Search and Speech',
    description:
      'Where the assistant finds the documents it searches and how it cuts them, and which speech server turns recordings into text.',
    keywords: [
      'AI_KNOWLEDGE_DIR',
      'AI_RAG_CHUNK_SIZE',
      'STT_PROVIDER',
      'whisper.cpp',
      'speech-to-text',
    ],
    order: 1216.6,
    sidebarLabel: 'Env Vars: Knowledge and Speech',
    body: envVarsAiKnowledgeBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-documents-limits',
    title: 'Environment Variables: Render Limits and Sidecar',
    description:
      'How long a render may take, how big a PDF may be, how many run at once, what a template may load, and a Chrome sidecar for rendering.',
    keywords: [
      'RENDERER_TIMEOUT_MS',
      'RENDERER_MAX_PAGES',
      'RENDERER_CONCURRENCY',
      'allowRemoteAssets',
      'pdf/merge',
    ],
    order: 1217.3,
    sidebarLabel: 'Env Vars: Render Limits',
    body: envVarsDocumentsLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-office',
    title: 'Environment Variables: Office Conversion',
    description:
      'Turn Word, Excel or PowerPoint files into PDF with document/convert, through Gotenberg on a server or an installed LibreOffice.',
    keywords: [
      'OFFICE_PROVIDER',
      'OFFICE_URL',
      'OFFICE_SOFFICE_PATH',
      'LibreOffice',
      'document/convert',
    ],
    order: 1217.6,
    sidebarLabel: 'Env Vars: Office Conversion',
    body: envVarsOfficeBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-browser-limits',
    title: 'Environment Variables: Browser Limits and Network',
    description:
      'How long a browser step and run may take, how many run at once, how long screenshots are kept, and which hosts a browser may reach.',
    keywords: [
      'BROWSER_STEP_TIMEOUT_MS',
      'BROWSER_RUN_TIMEOUT_MS',
      'BROWSER_HOLD_MAX_MS',
      'allowedHosts',
      'Chrome sidecar',
    ],
    order: 1218.5,
    sidebarLabel: 'Env Vars: Browser Limits',
    body: envVarsBrowserLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-automations-sending',
    title: 'Environment Variables: Automation Sending Limits',
    description:
      'How many approval emails and text messages one automation sends an hour, how big a transferred file and a received email may be.',
    keywords: [
      'SOVRIUM_AUTOMATION_SMS_PER_HOUR',
      'SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR',
      'SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES',
      'SOVRIUM_EMAIL_INBOUND_MAX_BYTES',
    ],
    order: 1219.3,
    sidebarLabel: 'Env Vars: Automation Sending',
    body: envVarsAutomationsSendingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-automations-machine',
    title: 'Environment Variables: Read Models and This Computer',
    description:
      'How many code read models run at once, and whether automation steps may act on the machine Sovrium runs on.',
    keywords: [
      'SOVRIUM_CODE_READ_MODEL_CONCURRENCY',
      'SOVRIUM_COMPUTER_ACCESS',
      'SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS',
      'computer actions',
    ],
    order: 1219.6,
    sidebarLabel: 'Env Vars: Read Models and Computer',
    body: envVarsAutomationsMachineBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-dev-mode-and-seed',
    title: 'Environment Variables: Development Mode and Seeding',
    description:
      'The development-mode panel showing the demo account on every page, and the password and today the seed command uses.',
    keywords: [
      'SOVRIUM_DEV_MODE',
      'SOVRIUM_DEV_EMAIL',
      'SOVRIUM_SEED_PASSWORD',
      'SOVRIUM_SEED_TODAY',
      'demo',
    ],
    order: 1215.4,
    sidebarLabel: 'Env Vars: Dev Mode and Seed',
    body: devModeSeedBody,
    documents: [],
    stories: [],
  }),
]
