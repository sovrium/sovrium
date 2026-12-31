/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { configurationDetailArticles } from './configuration-detail'
import { envVarsDetailArticles } from './configuration-env-vars-detail'
import { envVarsHostingArticles } from './configuration-env-vars-hosting'
import { envVarsMoreArticles } from './configuration-env-vars-more'
import { defineSection } from './define'
import type { DocArticle, DocSection } from './define'

/**
 * The Configuration tab's environment-variable rail groups. A rail group
 * holds at most twenty articles, so the pages split out of the env-var
 * articles are filed here by request family, each existing article keeping
 * its group and its address.
 */
const pool: readonly DocArticle[] = [
  ...envVarsDetailArticles,
  ...envVarsHostingArticles,
  ...envVarsMoreArticles,
]

const take = (slugs: readonly string[]): readonly DocArticle[] =>
  slugs.flatMap((slug) => pool.filter((candidate) => candidate.slug === `env-vars-${slug}`))

export const configEnvServer: DocSection = defineSection({
  slug: 'config-env-server',
  title: 'Environment: Server & Hosting',
  order: 1210,
  tab: 'platform',
  articles: take([
    'reverse-proxy',
    'rate-limits',
    'outbound',
    'console-and-insecure',
    'time',
    'hosting-startup',
    'hosting-slow-answers',
    'hosting-load',
    'hosting-security',
    'hosting-fleet',
    'access-preview',
    'access-origins',
  ]),
})

export const configEnvData: DocSection = defineSection({
  slug: 'config-env-data',
  title: 'Environment: Data, Secrets & Diagnostics',
  order: 1220,
  tab: 'platform',
  articles: take([
    'database-pool',
    'database-replicas',
    'database-storage',
    'data-dir',
    'diagnostics',
    'metrics-timing',
    'secrets-app-keys',
    'secrets-admin',
    'operator-emails',
    'dev-mode-and-seed',
    'static-build',
    'eco',
  ]),
})

export const configEnvServices: DocSection = defineSection({
  slug: 'config-env-services',
  title: 'Environment: Services & AI',
  order: 1230,
  tab: 'platform',
  articles: take([
    'email',
    'mcp',
    'sms',
    'maps-search-video',
    'ai-chat',
    'ai-files',
    'ai-knowledge',
    'documents-limits',
    'office',
    'browser-limits',
    'automations-sending',
    'automations-machine',
  ]),
})

export const configurationMore: DocSection = defineSection({
  slug: 'configuration-more',
  title: 'Config Types & Refusals',
  order: 1205,
  tab: 'platform',
  articles: configurationDetailArticles,
})
