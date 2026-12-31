/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import ecoBody from '@/cli/commands/env-vars-eco.docs.md' with { type: 'file' }
import emailBody from '@/cli/commands/env-vars-email.docs.md' with { type: 'file' }
import hostingFleetBody from '@/cli/commands/env-vars-hosting-fleet.docs.md' with { type: 'file' }
import hostingLoadBody from '@/cli/commands/env-vars-hosting-load.docs.md' with { type: 'file' }
import hostingSecurityBody from '@/cli/commands/env-vars-hosting-security.docs.md' with { type: 'file' }
import hostingSlowBody from '@/cli/commands/env-vars-hosting-slow-answers.docs.md' with { type: 'file' }
import hostingStartupBody from '@/cli/commands/env-vars-hosting-startup.docs.md' with { type: 'file' }
import mapsSearchVideoBody from '@/cli/commands/env-vars-maps-search-video.docs.md' with { type: 'file' }
import mcpBody from '@/cli/commands/env-vars-mcp.docs.md' with { type: 'file' }
import smsBody from '@/cli/commands/env-vars-sms.docs.md' with { type: 'file' }
import staticBuildBody from '@/cli/commands/env-vars-static-build.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The hosting and outside-service environment-variable articles split out of
 * the hosting and services pages, one request each. They stay in the
 * Configuration section, ordered right after the page they came from.
 */
export const envVarsHostingArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'env-vars-hosting-startup',
    title: 'Environment Variables: Startup Warnings and Small Hosts',
    description:
      'What the startup banner warns about, a server that starts before its database answers, the hourly maintenance line, and a small memory limit.',
    keywords: [
      'startup banner',
      'degraded',
      'readiness probe',
      'MemoryMax',
      'BUN_JSC_forceRAMSize',
      'ECO_PAGE_CACHE_MAX_MB',
    ],
    order: 1214.1,
    sidebarLabel: 'Env Vars: Startup',
    body: hostingStartupBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-hosting-slow-answers',
    title: 'Environment Variables: Slow Requests',
    description:
      'How long the server waits on a silent request before it answers 503, what happens to work still running, and the deadlines of uploads, pages and charts.',
    keywords: ['SOVRIUM_REQUEST_IDLE_TIMEOUT_S', 'API_TIMEOUT_MS', 'idle guard', '503', 'timeout'],
    order: 1214.15,
    sidebarLabel: 'Env Vars: Slow Requests',
    body: hostingSlowBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-hosting-load',
    title: 'Environment Variables: Requests Under Load',
    description:
      'How many requests the server works on at once and lets wait, which it refuses first when full, live-connection checks, and pages sent in parts.',
    keywords: [
      'SOVRIUM_MAX_ACTIVE_REQUESTS',
      'SOVRIUM_MAX_QUEUED_REQUESTS',
      'SOVRIUM_REALTIME_RECHECK_SECONDS',
      'admission',
      'Retry-After',
    ],
    order: 1214.2,
    sidebarLabel: 'Env Vars: Load',
    body: hostingLoadBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-hosting-security',
    title: 'Environment Variables: Instance Security Switches',
    description:
      'Put every form behind sign-in, refuse breached passwords, turn off file uploads, action kinds or API keys, and send security events to syslog or OTLP.',
    keywords: [
      'SOVRIUM_FORMS_AUDIENCE',
      'SOVRIUM_BREACHED_PASSWORDS_FILE',
      'SOVRIUM_FORM_FILE_UPLOADS',
      'SOVRIUM_AUTOMATION_DISABLED_ACTIONS',
      'SOVRIUM_API_KEYS',
      'SOVRIUM_SECURITY_EVENTS_SYSLOG',
      'SOVRIUM_PLATFORM_SSO_ISSUER',
    ],
    order: 1214.25,
    sidebarLabel: 'Env Vars: Security Switches',
    body: hostingSecurityBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-hosting-fleet',
    title: 'Environment Variables: Supervising Other Apps',
    description:
      'Let a fleet agent app supervise other Sovrium apps through the instance actions, and let an app reset its own data from an automation.',
    keywords: [
      'SOVRIUM_HOST_ACTIONS',
      'SOVRIUM_INSTANCES_DIR',
      'SOVRIUM_BUNDLE_PUBLIC_KEYS',
      'SOVRIUM_ENGINES_DIR',
      'SOVRIUM_SELF_SEED',
      'fleet',
    ],
    order: 1214.3,
    sidebarLabel: 'Env Vars: Fleet',
    body: hostingFleetBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-email',
    title: 'Environment Variables: Email',
    description:
      'Send the app emails over SMTP or through Brevo, Resend or Amazon SES, under the sender address and name you choose.',
    keywords: [
      'SMTP_HOST',
      'SMTP_FROM',
      'EMAIL_PROVIDER',
      'BREVO_API_KEY',
      'RESEND_API_KEY',
      'EMAIL_SES_REGION',
      'email',
    ],
    order: 1215.1,
    sidebarLabel: 'Env Vars: Email',
    body: emailBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-mcp',
    title: 'Environment Variables: MCP Server',
    description:
      'Open the app MCP endpoint for AI assistants, its address, rate limits and audit trail, and the config write tools of the local server.',
    keywords: [
      'MCP_ENABLED',
      'MCP_TRANSPORT',
      'MCP_MOUNT_PATH',
      'MCP_RATE_LIMIT_PER_MINUTE',
      'MCP_CONFIG_WRITE',
      'MCP',
    ],
    order: 1215.15,
    sidebarLabel: 'Env Vars: MCP Server',
    body: mcpBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-sms',
    title: 'Environment Variables: Text Messages',
    description:
      'The SMS gateway text-message steps and phone sign-in send through, the countries that may be texted, and the hourly cap on sign-in texts.',
    keywords: [
      'SMS_GATEWAY_URL',
      'SMS_GATEWAY_FORMAT',
      'SMS_ALLOWED_COUNTRY_CODES',
      'SOVRIUM_AUTH_SMS_PER_HOUR',
      'Twilio',
      'SMS',
    ],
    order: 1215.2,
    sidebarLabel: 'Env Vars: Text Messages',
    body: smsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-maps-search-video',
    title: 'Environment Variables: Maps, Search and Video',
    description:
      'Map tiles, address suggestions from a geocoder, a web search service for automations, and call links on your own video service.',
    keywords: [
      'MAP_TILES_URL',
      'GEOCODER_URL',
      'SOVRIUM_SEARCH_URL',
      'VIDEO_ROOM_URL',
      'Jitsi',
      'SearXNG',
    ],
    order: 1215.25,
    sidebarLabel: 'Env Vars: Maps, Search, Video',
    body: mapsSearchVideoBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-eco',
    title: 'Environment Variables: Ecoconception',
    description:
      'The operator levers that make an instance more frugal: the page cache, the eco grade header, reduced-data pages, local-first AI and form analytics.',
    keywords: [
      'ECO_MODE',
      'ECO_PAGE_CACHE',
      'ECO_LOW_DATA_DEFAULT',
      'ECO_AI_PROVIDER_PRECEDENCE',
      'ecoconception',
    ],
    order: 1215.3,
    sidebarLabel: 'Env Vars: Ecoconception',
    body: ecoBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-static-build',
    title: 'Environment Variables: Static Builds',
    description:
      'Where sovrium build writes a static site, the origin and path its links use, the languages it lists, and whether it writes a sitemap and robots file.',
    keywords: [
      'SOVRIUM_OUTPUT_DIR',
      'SOVRIUM_BASE_URL',
      'SOVRIUM_BASE_PATH',
      'SOVRIUM_GENERATE_SITEMAP',
      'GitHub Pages',
      'static site',
    ],
    order: 1215.35,
    sidebarLabel: 'Env Vars: Static Builds',
    body: staticBuildBody,
    documents: [],
    stories: [],
  }),
]
