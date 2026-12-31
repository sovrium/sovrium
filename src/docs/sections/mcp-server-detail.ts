/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import mcpAdminReadsConfigBody from '@/presentation/api/mcp/mcp-admin-reads-config.docs.md' with { type: 'file' }
import mcpAdminReadsDataBody from '@/presentation/api/mcp/mcp-admin-reads-data.docs.md' with { type: 'file' }
import mcpAdminReadsDesignBody from '@/presentation/api/mcp/mcp-admin-reads-design.docs.md' with { type: 'file' }
import mcpAdminReadsPeopleBody from '@/presentation/api/mcp/mcp-admin-reads-people.docs.md' with { type: 'file' }
import mcpAdminReadsBody from '@/presentation/api/mcp/mcp-admin-reads.docs.md' with { type: 'file' }
import mcpAuditBody from '@/presentation/api/mcp/mcp-audit.docs.md' with { type: 'file' }
import mcpCallRefusalsBody from '@/presentation/api/mcp/mcp-call-refusals.docs.md' with { type: 'file' }
import mcpClientApiKeyBody from '@/presentation/api/mcp/mcp-client-api-key.docs.md' with { type: 'file' }
import mcpClientConsoleScopeBody from '@/presentation/api/mcp/mcp-client-console-scope.docs.md' with { type: 'file' }
import mcpClientModeCallsBody from '@/presentation/api/mcp/mcp-client-mode-calls.docs.md' with { type: 'file' }
import mcpClientModeStatusBody from '@/presentation/api/mcp/mcp-client-mode-status.docs.md' with { type: 'file' }
import mcpClientOauthBody from '@/presentation/api/mcp/mcp-client-oauth.docs.md' with { type: 'file' }
import mcpClientRegistrationBody from '@/presentation/api/mcp/mcp-client-registration.docs.md' with { type: 'file' }
import mcpInternalsBody from '@/presentation/api/mcp/mcp-internals.docs.md' with { type: 'file' }
import mcpRateLimitsBody from '@/presentation/api/mcp/mcp-rate-limits.docs.md' with { type: 'file' }
import mcpServerAutomationsBody from '@/presentation/api/mcp/mcp-server-automations.docs.md' with { type: 'file' }
import mcpServerConfigToolsBody from '@/presentation/api/mcp/mcp-server-config-tools.docs.md' with { type: 'file' }
import mcpServerTablesBody from '@/presentation/api/mcp/mcp-server-tables.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The MCP server-mode, client and client-mode articles split out of the five
 * MCP pages, one request each: table, automation and configuration tools, the
 * admin read tools by family, each way a client connects, call refusals, the
 * audit trail, rate limits, raw internals, and client-mode status and calls.
 * Their own module so `mcp.ts` stays readable; where they are filed is the
 * section manifest's decision.
 */
export const mcpServerDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'mcp-server-tables',
    title: 'MCP Table Tools',
    description:
      'Which table tools a credential is offered, what a write tool takes, and what a client hears when it calls a tool it was not offered.',
    keywords: [
      'sovrium',
      'MCP tools',
      'tools/list',
      'Tool not found',
      '-32601',
      'field permissions',
    ],
    order: 6411,
    sidebarLabel: 'Table Tools',
    body: mcpServerTablesBody,
    documents: [],
    stories: ['US-AI-MCP-SERVER-FIELD-PERMISSIONS'],
  }),
  defineArticle({
    slug: 'mcp-server-automations',
    title: 'MCP Automation Tools',
    description:
      'Let an AI client start an automation by name, and what a create, update or delete tool sets off in the app.',
    keywords: ['sovrium', 'MCP', 'manual automation', 'requiredRole', 'runId', 'restrict'],
    order: 6412,
    sidebarLabel: 'Automation Tools',
    body: mcpServerAutomationsBody,
    documents: [],
    stories: ['US-AI-MCP-SERVER-AUTOMATIONS'],
  }),
  defineArticle({
    slug: 'mcp-server-config-tools',
    title: 'MCP Configuration Tools',
    description:
      'The four read-only config tools every running server offers its admins, and the table names refused because their tools would take a reserved name.',
    keywords: [
      'sovrium',
      'config_read',
      'config_validate',
      'tool-name collision',
      'auth_',
      'system_',
    ],
    order: 6413,
    sidebarLabel: 'Configuration Tools',
    body: mcpServerConfigToolsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-admin-reads',
    title: 'MCP Admin Reads',
    description:
      "The admin API's own reads as MCP tools, automation run history first: who is offered them, what they hold back, and how a call is logged.",
    keywords: [
      'sovrium',
      'admin read tools',
      'automation_runs_list',
      'run history',
      'console scope',
    ],
    order: 6414,
    sidebarLabel: 'Admin Reads',
    body: mcpAdminReadsBody,
    documents: [],
    stories: ['US-AI-MCP-SERVER-ADMIN-READS'],
  }),
  defineArticle({
    slug: 'mcp-admin-reads-config',
    title: 'MCP Admin Reads: Releases and Configuration',
    description:
      "The admin read tools over the app's releases, decisions, configuration, templates and overall health, with the endpoint each mirrors.",
    keywords: ['sovrium', 'releases_list', 'env_list', 'attention_read', 'mcp_clients_list'],
    order: 6415,
    sidebarLabel: 'Admin Reads: Configuration',
    body: mcpAdminReadsConfigBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-admin-reads-design',
    title: 'MCP Admin Reads: Design System and Schema',
    description:
      "The admin read tools over the app's design system, its component types and its field types, with the endpoint each mirrors.",
    keywords: ['sovrium', 'design_system_json', 'design tokens', 'component types', 'field types'],
    order: 6416,
    sidebarLabel: 'Admin Reads: Design',
    body: mcpAdminReadsDesignBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-admin-reads-data',
    title: 'MCP Admin Reads: Links, Files, Agents and Forms',
    description:
      'The admin read tools over short links, connections, buckets, agents and their conversations, and forms with their submissions.',
    keywords: [
      'sovrium',
      'form_submissions_list',
      'reveal',
      'bucket_files_list',
      'agent conversations',
    ],
    order: 6417,
    sidebarLabel: 'Admin Reads: Data',
    body: mcpAdminReadsDataBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-admin-reads-people',
    title: 'MCP Admin Reads: People, Audit and Reports',
    description:
      'The admin read tools over users, roles and groups, who may open a record, the audit log, bug reports and signature requests.',
    keywords: ['sovrium', 'users_list', 'record_access_read', 'audit_log_list', 'signatures'],
    order: 6418,
    sidebarLabel: 'Admin Reads: People',
    body: mcpAdminReadsPeopleBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-client-api-key',
    title: 'Connecting with an API Key',
    description:
      'Connect a script, a CI job or an IDE with an API key on x-api-key, and a local editor to your config files over a pipe instead.',
    keywords: ['sovrium', 'x-api-key', 'API key', '401', 'sovrium mcp', 'stdio'],
    order: 6421,
    sidebarLabel: 'API Key',
    body: mcpClientApiKeyBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-client-oauth',
    title: 'Connecting Claude with OAuth',
    description:
      'Connect Claude or any browser sign-in client so it acts as you: what the operator sets first, read-only access, and how a connection ends.',
    keywords: ['sovrium', 'OAuth', 'Claude', 'custom connector', 'connected-apps', 'Disconnect'],
    order: 6422,
    sidebarLabel: 'OAuth',
    body: mcpClientOauthBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-client-console-scope',
    title: 'The Console Scope over OAuth',
    description:
      "Have an OAuth client list the operator console's read-only tools by asking for the console scope.",
    keywords: ['sovrium', 'console scope', 'OAuth scope', 'admin tools', 'tools/list'],
    order: 6422.5,
    sidebarLabel: 'Console Scope',
    body: mcpClientConsoleScopeBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-client-registration',
    title: 'Registering an OAuth Client',
    description:
      'Why sign-in stops with invalid_client, and how to register a client that cannot identify itself by a metadata document.',
    keywords: [
      'sovrium',
      'invalid_client',
      'oauth2/register',
      'SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION',
      'metadata document',
    ],
    order: 6423,
    sidebarLabel: 'Client Registration',
    body: mcpClientRegistrationBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-call-refusals',
    title: 'MCP Call Refusals',
    description:
      'What an AI client hears when a call reaches a table, a row or a field its account may not touch, and what each refusal gives away.',
    keywords: ['sovrium', 'Resource not found', 'readonly field', 'row-level rules', 'MCP refusal'],
    order: 6431,
    sidebarLabel: 'Call Refusals',
    body: mcpCallRefusalsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-audit',
    title: 'MCP Audit Trail',
    description:
      'Every tool call an AI client makes is recorded: what the trail keeps, what it withholds, and when it forgets.',
    keywords: ['sovrium', 'MCP_AUDIT_ENABLED', 'ai_tool_calls', 'audit', 'retention', 'withheld'],
    order: 6432,
    sidebarLabel: 'Audit Trail',
    body: mcpAuditBody,
    documents: [],
    stories: ['US-AI-MCP-SERVER-AUDIT'],
  }),
  defineArticle({
    slug: 'mcp-rate-limits',
    title: 'MCP Rate Limits',
    description:
      'The per-credential ceilings that stop an AI client in a retry loop, how a refused call reads, and which budget a request spends.',
    keywords: [
      'sovrium',
      'MCP_RATE_LIMIT_PER_MINUTE',
      'MCP_RATE_LIMIT_PER_DAY',
      '429',
      'API_IP_RATE_LIMIT',
    ],
    order: 6433,
    sidebarLabel: 'Rate Limits',
    body: mcpRateLimitsBody,
    documents: [],
    stories: ['US-AI-MCP-SERVER-RATE-LIMIT'],
  }),
  defineArticle({
    slug: 'mcp-internals',
    title: 'MCP Admin Internals',
    description:
      "The raw read-only tools an admin's client gets over the auth and system tables: filtering, paging, what they never show, and the switch.",
    keywords: ['sovrium', 'MCP_EXPOSE_INTERNALS', 'system tables', 'where', 'since', 'after'],
    order: 6434,
    sidebarLabel: 'Admin Internals',
    body: mcpInternalsBody,
    documents: [],
    stories: ['US-AI-MCP-SERVER-INTERNALS'],
  }),
  defineArticle({
    slug: 'mcp-client-mode-status',
    title: 'Client Mode Servers and Status',
    description:
      'Why an external MCP server is refused at boot or never dialled, and the two admin routes that show its state and tools.',
    keywords: [
      'sovrium',
      'MCP_CLIENT_SERVERS',
      'mcp/client/status',
      'mcp/client/tools',
      'connected',
    ],
    order: 6441,
    sidebarLabel: 'Client Mode Status',
    body: mcpClientModeStatusBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-client-mode-calls',
    title: 'Client Mode Tool Calls and Questions',
    description:
      "An agent's call to an external tool: which calls wait for approval, how answers and failures reach the model, and how a server's question reaches the person.",
    keywords: [
      'sovrium',
      'readOnlyHint',
      'approval',
      'MCP_CLIENT_TIMEOUT',
      'elicitation',
      'awaiting_input',
    ],
    order: 6442,
    sidebarLabel: 'Client Mode Calls',
    body: mcpClientModeCallsBody,
    documents: [],
    stories: ['US-AI-MCP-CLIENT-ELICITATION'],
  }),
]
