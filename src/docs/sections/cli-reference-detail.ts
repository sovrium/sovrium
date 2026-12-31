/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import cliSchemaBody from '@/cli/commands/cli-schema.docs.md' with { type: 'file' }
import cliValidateDataNoticesBody from '@/cli/commands/cli-validate-data-notices.docs.md' with { type: 'file' }
import cliValidateJsonBody from '@/cli/commands/cli-validate-json.docs.md' with { type: 'file' }
import cliValidateWarningsBody from '@/cli/commands/cli-validate-warnings.docs.md' with { type: 'file' }
import clientCallsBody from '@/cli/commands/client-calls.docs.md' with { type: 'file' }
import docsSearchBody from '@/cli/commands/docs-search.docs.md' with { type: 'file' }
import libraryInstallsBody from '@/cli/commands/library-installs.docs.md' with { type: 'file' }
import libraryOperationsBody from '@/cli/commands/library-operations.docs.md' with { type: 'file' }
import reportCrashBody from '@/cli/commands/report-crash.docs.md' with { type: 'file' }
import skillsConfigEditorBody from '@/cli/commands/skills-config-editor.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Developer Tools articles split out of the per-command articles, one
 * request each: the validation report for programs, the config JSON Schema,
 * the data access notices and warnings, the typed client's calls, searching
 * the manual, library installs and API operations, crash reports, and the
 * config editor agent. Their own module so `cli-reference.ts` stays under its
 * line ceiling.
 */
export const cliToolsDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'cli-validate-json',
    title: 'Validation Report for Programs',
    description:
      'Read the verdict of sovrium validate --json as one JSON document, finding by finding, and run the same check from a running app with validateConfig.',
    keywords: [
      'sovrium validate --json',
      'findings',
      'notices',
      'accepted',
      'sourceFile',
      'validateConfig',
    ],
    order: 1480.3,
    sidebarLabel: 'Validation Report (JSON)',
    body: cliValidateJsonBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-schema',
    title: 'The Config JSON Schema',
    description:
      'Print the JSON Schema of every app config with sovrium schema, write one file per top-level key, and pin it so an editor completes the config.',
    keywords: [
      'sovrium schema',
      'JSON Schema',
      'Draft 2020-12',
      'yaml-language-server',
      'autocomplete',
      '--output',
    ],
    order: 1480.6,
    sidebarLabel: 'Config JSON Schema',
    body: cliSchemaBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-validate-data-notices',
    title: 'Data Access Notices',
    description:
      'The notices sovrium validate prints when a lookup, formula, rollup or count reads differently for some readers, and what to change for each.',
    keywords: [
      'notice',
      'lookup',
      'formula',
      'CURRENT_DATE',
      'rollup',
      'row-level read rule',
      'browser-credential-host',
    ],
    order: 1481.3,
    sidebarLabel: 'Data Access Notices',
    body: cliValidateDataNoticesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-validate-warnings',
    title: 'Validation Warnings',
    description:
      'The Warning: lines sovrium validate, start and build print about a config that still runs, and the $currentUser spelling validate refuses.',
    keywords: [
      'warning',
      'deprecated key',
      'navigation-menu',
      'contrast',
      'auth.loginPage',
      '$currentUser',
    ],
    order: 1481.6,
    sidebarLabel: 'Validation Warnings',
    body: cliValidateWarningsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-client-calls',
    title: 'Typed Client Calls',
    description:
      'Sign in, then list, read, create, change and delete records with the file sovrium client writes, and read the error each refused call answers.',
    keywords: ['createClient', 'from', 'list', 'upsert', 'NOT_FOUND', 'TIMEOUT', 'timeoutMs'],
    order: 1423.5,
    sidebarLabel: 'Typed Client Calls',
    body: clientCallsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'docs-search',
    title: 'Searching the Manual',
    description:
      'Find the manual page that answers a request in plain words with sovrium docs search, and point an agent at the manual it should read.',
    keywords: [
      'sovrium docs search',
      'search',
      'Did you mean',
      'AGENTS.md',
      'AI agent',
      'use case',
    ],
    order: 1490.5,
    sidebarLabel: 'Searching the Manual',
    body: docsSearchBody,
    documents: [],
    stories: ['US-CLI-DOCS-INTENT-SEARCH'],
  }),
  defineArticle({
    slug: 'cli-library-installs',
    title: 'Library Installs and Refusals',
    description:
      'What sovrium library add installs beside an entry, when it refuses or leaves the config alone, and how --update replaces an installed entry.',
    keywords: ['sovrium library add', '--as', '--update', '--set', 'env', 'second account'],
    order: 1500.3,
    sidebarLabel: 'Library Installs',
    body: libraryInstallsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-library-operations',
    title: 'Library API Operations',
    description:
      'Declare one API operation of a provider, a group of them or all of them with sovrium library add <provider>/<operation>.',
    keywords: ['sovrium library add', 'operations', '--tag', '--all', 'lemlist', 'API endpoint'],
    order: 1500.6,
    sidebarLabel: 'Library API Operations',
    body: libraryOperationsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-report-crash',
    title: 'Reporting a Crash',
    description:
      'Report an unexpected failure by its signature, print the last one again with --last-error, a server error by its request id, or from the console.',
    keywords: [
      'sovrium report --last-error',
      '--request-id',
      'signature',
      'crash',
      'regression',
      'request id',
    ],
    order: 1498.5,
    sidebarLabel: 'Reporting a Crash',
    body: reportCrashBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-skills-config-editor',
    title: 'The Config Editor Agent',
    description:
      'The Claude Code subagent sovrium skills writes to change the config and prove it in the running app, and the skills served as MCP prompts.',
    keywords: ['sovrium-config-editor', 'subagent', 'model: inherit', 'Claude Code', 'MCP prompts'],
    order: 1495.5,
    sidebarLabel: 'Config Editor Agent',
    body: skillsConfigEditorBody,
    documents: [],
    stories: [],
  }),
]
