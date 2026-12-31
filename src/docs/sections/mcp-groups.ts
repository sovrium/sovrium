/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineSection } from './define'
import { mcpServerDetailArticles } from './mcp-server-detail'
import type { DocArticle, DocSection } from './define'

/**
 * The MCP server's rail groups. A rail group holds at most twenty articles,
 * so the pages split out of the MCP server articles are filed here, each
 * existing article keeping its group and its address.
 */
const take = (slugs: readonly string[]): readonly DocArticle[] =>
  slugs.flatMap((slug) => mcpServerDetailArticles.filter((candidate) => candidate.slug === slug))

export const mcpServerTools: DocSection = defineSection({
  slug: 'mcp-server-tools',
  title: 'MCP Server Tools',
  order: 6410,
  tab: 'agents',
  articles: take([
    'mcp-server-tables',
    'mcp-server-automations',
    'mcp-server-config-tools',
    'mcp-admin-reads',
    'mcp-admin-reads-config',
    'mcp-admin-reads-design',
    'mcp-admin-reads-data',
    'mcp-admin-reads-people',
  ]),
})

export const mcpServerAccess: DocSection = defineSection({
  slug: 'mcp-server-access',
  title: 'MCP Clients, Security & Client Mode',
  order: 6420,
  tab: 'agents',
  articles: take([
    'mcp-client-api-key',
    'mcp-client-oauth',
    'mcp-client-console-scope',
    'mcp-client-registration',
    'mcp-call-refusals',
    'mcp-audit',
    'mcp-rate-limits',
    'mcp-internals',
    'mcp-client-mode-status',
    'mcp-client-mode-calls',
  ]),
})
