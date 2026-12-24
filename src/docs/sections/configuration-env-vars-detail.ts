/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import consoleInsecureBody from '@/cli/commands/env-vars-console-and-insecure.docs.md' with { type: 'file' }
import databasePoolBody from '@/cli/commands/env-vars-database-pool.docs.md' with { type: 'file' }
import databaseReplicasBody from '@/cli/commands/env-vars-database-replicas.docs.md' with { type: 'file' }
import databaseStorageBody from '@/cli/commands/env-vars-database-storage.docs.md' with { type: 'file' }
import operatorEmailsBody from '@/cli/commands/env-vars-operator-emails.docs.md' with { type: 'file' }
import outboundBody from '@/cli/commands/env-vars-outbound.docs.md' with { type: 'file' }
import rateLimitsBody from '@/cli/commands/env-vars-rate-limits.docs.md' with { type: 'file' }
import reverseProxyBody from '@/cli/commands/env-vars-reverse-proxy.docs.md' with { type: 'file' }
import timeBody from '@/cli/commands/env-vars-time.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The environment-variable articles split out of the core, database, hosting
 * and services pages, one request each. They stay in the Configuration
 * section, ordered right after the page they came from.
 */
export const envVarsDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'env-vars-reverse-proxy',
    title: 'Environment Variables: Behind a Reverse Proxy',
    description:
      'Tell the app how many proxies sit in front of it so it sees each visitor real address, name the header that carries it, and read countries from a GeoIP file.',
    keywords: [
      'TRUSTED_PROXY_HOPS',
      'TRUSTED_CLIENT_IP_HEADER',
      'GEOIP_DATABASE',
      'reverse proxy',
      'nginx',
      'Cloudflare',
      'X-Forwarded-For header',
    ],
    order: 1210.1,
    sidebarLabel: 'Env Vars: Reverse Proxy',
    body: reverseProxyBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-rate-limits',
    title: 'Environment Variables: Rate Limits and Export Sizes',
    description:
      'How many requests one address or one person may make per window, and how many rows a view feed or how many bytes an emailed export may hold.',
    keywords: [
      'API_IP_RATE_LIMIT',
      'RATE_LIMIT_WINDOW_SECONDS',
      'RATE_LIMIT_WRITES',
      'RATE_LIMIT_READS',
      'SOVRIUM_FEED_MAX_ROWS',
      'SOVRIUM_EMAIL_EXPORT_MAX_BYTES',
      'rate limit',
      '429',
    ],
    order: 1210.15,
    sidebarLabel: 'Env Vars: Rate Limits',
    body: rateLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-outbound',
    title: 'Environment Variables: Outbound Requests',
    description:
      'Which addresses actions, webhooks and connections may call: a service on your own network, an allow-list of hosts, and a proxy every call leaves through.',
    keywords: [
      'SOVRIUM_ALLOW_PRIVATE_OUTBOUND',
      'SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS',
      'SOVRIUM_EGRESS_ALLOW_HOSTS',
      'SOVRIUM_EGRESS_PROXY',
      'egress',
      'proxy',
    ],
    order: 1210.2,
    sidebarLabel: 'Env Vars: Outbound',
    body: outboundBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-console-and-insecure',
    title: 'Environment Variables: Console Access and Insecure Mode',
    description:
      'Remove the operator console or limit it to listed networks, and relax secure cookies and cross-site checks when TLS ends before the app.',
    keywords: [
      'SOVRIUM_ADMIN',
      'SOVRIUM_CONSOLE_ALLOWED_NETWORKS',
      'SOVRIUM_ALLOW_INSECURE',
      'operator console',
      'CSRF',
    ],
    order: 1210.25,
    sidebarLabel: 'Env Vars: Console and Insecure',
    body: consoleInsecureBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-time',
    title: 'Environment Variables: Timezone and Development Clock',
    description:
      'The timezone every schedule and displayed time defaults to, a development clock pinned to one day, and retries that wait their full delay in development.',
    keywords: [
      'SOVRIUM_TIMEZONE',
      'SOVRIUM_DEV_CLOCK',
      'SOVRIUM_DEV_RETRY_DELAY',
      'timezone',
      'today',
    ],
    order: 1210.3,
    sidebarLabel: 'Env Vars: Time',
    body: timeBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-operator-emails',
    title: 'Environment Variables: Operator Emails',
    description:
      'Who hears about failed automations and the weekly summary, when the summary goes out, and when a failing automation pauses itself.',
    keywords: [
      'SOVRIUM_NOTIFY_AUTOMATIONS',
      'SOVRIUM_NOTIFY_TO',
      'SOVRIUM_AUTOMATION_AUTOPAUSE',
      'SOVRIUM_NOTIFY_DIGEST',
      'SOVRIUM_NOTIFY_DIGEST_CRON',
      'alerts',
    ],
    order: 1210.35,
    sidebarLabel: 'Env Vars: Operator Emails',
    body: operatorEmailsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-database-pool',
    title: 'Environment Variables: Database Pool',
    description:
      'How many PostgreSQL connections one instance holds and keeps for itself, and how many reads run at once on SQLite.',
    keywords: [
      'DATABASE_POOL_MAX',
      'DATABASE_POOL_IDLE_TIMEOUT_SECONDS',
      'DATABASE_SQLITE_READERS',
      'max_connections',
      'PgBouncer',
    ],
    order: 1210.55,
    sidebarLabel: 'Env Vars: Database Pool',
    body: databasePoolBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-database-replicas',
    title: 'Environment Variables: Read Replicas',
    description:
      'Send page reads to PostgreSQL read replicas, bound how far behind they may be, and let a person who just saved read the primary.',
    keywords: [
      'DATABASE_READ_REPLICA_URLS',
      'DATABASE_REPLICA_MAX_LAG_SECONDS',
      'DATABASE_READ_YOUR_WRITES_SECONDS',
      'read replica',
      'PostgreSQL',
    ],
    order: 1210.6,
    sidebarLabel: 'Env Vars: Read Replicas',
    body: databaseReplicasBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'env-vars-database-storage',
    title: 'Environment Variables: Table Storage',
    description:
      'The PostgreSQL access method new tables use, the statement timeout on an outside database a table reads, and the upgrade of old timestamp columns.',
    keywords: [
      'DATABASE_TABLE_ACCESS_METHOD',
      'SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS',
      'DATABASE_TIMESTAMPTZ_MIGRATION',
      'DATABASE_TIMESTAMPTZ_MIGRATION_ACK_NON_UTC',
      'timestamptz',
      'OrioleDB',
    ],
    order: 1210.65,
    sidebarLabel: 'Env Vars: Table Storage',
    body: databaseStorageBody,
    documents: [],
    stories: [],
  }),
]
