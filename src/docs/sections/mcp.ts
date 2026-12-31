/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import assistBody from '@/cli/commands/assist.docs.md' with { type: 'file' }
import mcpAppsBody from '@/cli/commands/mcp-apps.docs.md' with { type: 'file' }
import mcpConfigWriteBody from '@/cli/commands/mcp-write.docs.md' with { type: 'file' }
import mcpConfigBody from '@/cli/commands/mcp.docs.md' with { type: 'file' }
import automationsFiguresBody from '@/cli/commands/op-automations-figures.docs.md' with { type: 'file' }
import changeRemoveBody from '@/cli/commands/op-change-remove.docs.md' with { type: 'file' }
import editOperationsBody from '@/cli/commands/op.docs.md' with { type: 'file' }
import mcpClientModeBody from '@/presentation/api/mcp/mcp-client-mode.docs.md' with { type: 'file' }
import mcpClientsBody from '@/presentation/api/mcp/mcp-clients.docs.md' with { type: 'file' }
import mcpIntegrationBody from '@/presentation/api/mcp/mcp-integration.docs.md' with { type: 'file' }
import mcpSecurityBody from '@/presentation/api/mcp/mcp-security.docs.md' with { type: 'file' }
import mcpServerBody from '@/presentation/api/mcp/mcp-server.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'
import { mcpDetailArticles } from './mcp-detail'

/**
 * Model Context Protocol — the section manifest.
 *
 * Why one fragment lives under `src/cli/commands/`:
 * `docs/architecture/patterns/docs-section-manifests.md`, § `mcp`.
 * Shape, ordering and the gates that hold a manifest: the same page,
 * "The conventions every manifest follows".
 */
export const mcp = defineSection({
  slug: 'mcp',
  title: 'Model Context Protocol',
  order: 6400,
  tab: 'agents',
  articles: [
    defineArticle({
      slug: 'mcp-integration',
      title: 'MCP Overview',
      description:
        'Sovrium speaks MCP in both directions: assistants reaching your app, or your agents reaching other servers. Which one the person wants, and the switches.',
      keywords: [
        'sovrium',
        'MCP',
        'Model Context Protocol',
        'MCP_ENABLED',
        'MCP_TRANSPORT',
        'server mode',
        'client mode',
      ],
      order: 6400,
      sidebarLabel: 'MCP Overview',
      body: mcpIntegrationBody,
      documents: [],
      stories: ['US-AI-MCP-CROSS-001', 'US-AI-MCP-SERVER', 'US-AI-MCP-SERVER-TRANSPORT'],
    }),
    defineArticle({
      slug: 'mcp-server',
      title: 'Server Mode',
      description:
        'What becomes a tool once the MCP server runs, how each tool is named and titled, and the risk hints a client reads before asking its user.',
      keywords: [
        'sovrium',
        'MCP tools',
        'tools/list',
        'permissions',
        'manual automations',
        'tool annotations',
        'destructiveHint',
      ],
      order: 6410,
      sidebarLabel: 'Server Mode',
      body: mcpServerBody,
      documents: [],
      stories: [
        'US-AI-MCP-SERVER-ACTIONS',
        'US-AI-MCP-SERVER-ANNOTATIONS',
        'US-AI-MCP-SERVER-TABLES',
      ],
    }),
    defineArticle({
      slug: 'mcp-clients',
      title: 'Connecting a Client',
      description:
        'Point an assistant at a deployed app over HTTP: the block every client shares, the protocol revisions it may speak, and a request that proves it.',
      keywords: [
        'sovrium',
        'mcpServers',
        'x-api-key',
        'dynamic client registration',
        'stdio',
        'tools/list',
      ],
      order: 6420,
      sidebarLabel: 'Connecting a Client',
      body: mcpClientsBody,
      documents: [],
      stories: ['US-AI-MCP-SERVER-DISCOVERY'],
    }),
    defineArticle({
      slug: 'mcp-config',
      title: 'Your Config over MCP',
      description:
        'Run `sovrium mcp` so your AI client reads your config over a pipe, with no server or credentials: the command, the client entry, and which config it reads.',
      keywords: [
        'sovrium mcp',
        'stdio',
        'config tools',
        'config_read',
        'config_validate',
        'config_schema',
        'config_status',
        'prompts',
        'agent skills',
        'mcpServers',
        '--project',
        'SOVRIUM_PROJECT_DIR',
      ],
      order: 6424,
      sidebarLabel: 'Config over MCP',
      body: mcpConfigBody,
      documents: [],
      stories: ['US-CLI-COMMANDS-MCP'],
    }),
    defineArticle({
      slug: 'edit-operations',
      title: 'Changing the App in Business Terms',
      description:
        'The eleven typed operations that change an app from what the person says: add, correct, rename, find or remove what it tracks, or remember a word.',
      keywords: [
        'sovrium op',
        'edit operations',
        'where_is',
        'rename_label',
        'add_field',
        'add_entities',
        'set_access',
        'add_page',
        'MCP_CONFIG_WRITE',
      ],
      order: 6425,
      sidebarLabel: 'Edit Operations',
      body: editOperationsBody,
      documents: [],
      stories: ['US-CLI-COMMANDS-OP', 'US-AI-EDIT-OPERATIONS', 'US-AI-EDIT-OPERATIONS-NUMBERS'],
    }),
    defineArticle({
      slug: 'edit-operations-automations-figures',
      title: 'Automations and Figures in Business Terms',
      description:
        'Have the app email someone or set a detail by itself, or show a figure or a chart of its records on a page, from what the person says.',
      keywords: [
        'sovrium op',
        'add_automation',
        'add_summary',
        'automation',
        'schedule',
        'reminder email',
        'dashboard',
        'chart',
      ],
      order: 6426,
      sidebarLabel: 'Automations and Figures',
      body: automationsFiguresBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'edit-operations-change-remove',
      title: 'Changing and Removing What the App Has',
      description:
        'Correct what was built: one setting of a detail, page, automation or the app, or one part taken out, asking first when records would lose values.',
      keywords: [
        'sovrium op',
        'change',
        'remove',
        'unique',
        'required',
        'add-role',
        'out-of-reach',
      ],
      order: 6429,
      sidebarLabel: 'Change and Remove',
      body: changeRemoveBody,
      documents: [],
      stories: ['US-AI-EDIT-OPERATIONS-COVERAGE'],
    }),
    defineArticle({
      slug: 'mcp-several-apps',
      title: 'One AI Connection for All Your Apps',
      description:
        'One `sovrium mcp --apps` entry reaches every app in "Your apps": how the AI lists them, names one per change, and why it never reaches an app it was not given.',
      keywords: [
        'sovrium mcp --apps',
        'apps.json',
        'sovrium_apps',
        'several apps',
        'MCP_CONFIG_WRITE',
        'ambiguous-name',
      ],
      order: 6428,
      sidebarLabel: 'All Your Apps over MCP',
      body: mcpAppsBody,
      documents: [],
      stories: ['US-CLI-COMMANDS-MCP-SEVERAL-APPS'],
    }),
    defineArticle({
      slug: 'desktop-builder',
      title: "The Desktop App's Builder",
      description:
        'What `sovrium assist` does for a desktop app window: the one AI it asks, the operations it changes the app through, and what only the person may allow.',
      keywords: [
        'sovrium assist',
        'desktop app',
        'builder',
        'local model',
        'Ollama',
        'consent',
        'stop',
        'transcript',
      ],
      order: 6435,
      sidebarLabel: 'The Desktop Builder',
      body: assistBody,
      documents: [],
      stories: ['US-CLI-COMMANDS-ASSIST'],
    }),
    defineArticle({
      slug: 'mcp-config-write',
      title: 'Letting Your AI Edit the Config',
      description:
        'Switch on the three `sovrium mcp` tools that list, read and replace your config files: what turns them on, what each tool answers, and why they may not appear.',
      keywords: [
        'MCP_CONFIG_WRITE',
        'config_list_files',
        'config_read_file',
        'config_write_file',
        'expectedSha',
        'acknowledgeDataLoss',
        'allowDestructive',
      ],
      order: 6427,
      sidebarLabel: 'Editing the Config over MCP',
      body: mcpConfigWriteBody,
      documents: [],
      stories: ['US-CLI-COMMANDS-MCP-CONFIG-WRITE', 'US-CLI-COMMANDS-MCP-CONFIG-WRITE-PLACES'],
    }),
    defineArticle({
      slug: 'mcp-security',
      title: 'Auth, RBAC and Rate Limiting',
      description:
        'An MCP connection is an authenticated user: the two credentials, the four layers every call passes, and why an assistant sees no more than its account.',
      keywords: [
        'sovrium',
        'MCP auth',
        'API key',
        'OAuth',
        'RBAC',
        'rate limit',
        'audit',
        'MCP_EXPOSE_INTERNALS',
      ],
      order: 6430,
      sidebarLabel: 'Auth, RBAC & Limits',
      body: mcpSecurityBody,
      documents: [],
      stories: [
        'US-AI-MCP-SERVER-AUTH-OAUTH',
        'US-AI-MCP-SERVER-AUTH-TOKENS',
        'US-AI-MCP-SERVER-RBAC',
      ],
    }),
    defineArticle({
      slug: 'mcp-client-mode',
      title: 'Client Mode',
      description:
        'Let your agents reach tools on external MCP servers: how the operator declares the servers and credentials, and how an agent picks its own.',
      keywords: [
        'sovrium',
        'MCP client',
        'MCP_CLIENT_SERVERS',
        'allowedTools',
        'mcp.servers',
        'external tools',
        'elicitation',
      ],
      order: 6440,
      sidebarLabel: 'Client Mode',
      body: mcpClientModeBody,
      documents: [],
      stories: ['US-AI-MCP-CLIENT'],
    }),
    ...mcpDetailArticles,
  ],
})
