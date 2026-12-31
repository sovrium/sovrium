/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import assistGoingBackBody from '@/cli/commands/assist-going-back.docs.md' with { type: 'file' }
import mcpConfigToolsBody from '@/cli/commands/mcp-config-tools.docs.md' with { type: 'file' }
import mcpPromptsBody from '@/cli/commands/mcp-prompts.docs.md' with { type: 'file' }
import mcpWriteRefusalsBody from '@/cli/commands/mcp-write-refusals.docs.md' with { type: 'file' }
import opAnswersBody from '@/cli/commands/op-answers.docs.md' with { type: 'file' }
import opRulesBody from '@/cli/commands/op-rules.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The MCP articles split out of the `sovrium mcp`, config-write and edit
 * operation pages, one request each. Their own module so `mcp.ts` stays
 * under its line ceiling; each is ordered right after the page it came from.
 */
export const mcpDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'mcp-config-tools',
    title: 'Config Tools over MCP',
    description:
      'The four read tools `sovrium mcp` serves: the config as booted, its findings, its schema and the run state, each answer within 4,096 bytes.',
    keywords: [
      'config_read',
      'config_validate',
      'config_schema',
      'config_status',
      'partial',
      'readOnlyHint',
    ],
    order: 6424.2,
    sidebarLabel: 'Config Tools',
    body: mcpConfigToolsBody,
    documents: [],
    stories: ['US-AI-MCP-SERVER-CONFIG-TOOLS'],
  }),
  defineArticle({
    slug: 'mcp-prompts',
    title: 'Skills as MCP Prompts',
    description:
      'The Sovrium agent skills, and the project brief, offered by `sovrium mcp` as prompts the person picks in their AI client.',
    keywords: [
      'MCP prompts',
      'agent skills',
      'project-brief',
      'AGENTS.md',
      'CLAUDE.md',
      'PROMPT.md',
    ],
    order: 6424.4,
    sidebarLabel: 'Skills as Prompts',
    body: mcpPromptsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'edit-operation-answers',
    title: 'Edit Operation Answers',
    description:
      'What an edit operation answers: done, found, refused or needs-consent, the reason words, and what to tell the person next.',
    keywords: ['sovrium op', 'needs-consent', 'refused', 'would-break-app', 'openToAnyone', 'live'],
    order: 6425.2,
    sidebarLabel: 'Operation Answers',
    body: opAnswersBody,
    documents: [],
    stories: ['US-AI-EDIT-OPERATIONS-CONSENT'],
  }),
  defineArticle({
    slug: 'edit-operation-rules',
    title: 'Edit Operation Rules',
    description:
      'The rules the edit operations apply to names, details, pages, passwords and sign-in, and the fix for each refusal they cause.',
    keywords: ['add_entities', 'rename_label', 'remember', 'writeOnly', 'password', 'glossary'],
    order: 6425.4,
    sidebarLabel: 'Operation Rules',
    body: opRulesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'mcp-config-write-refusals',
    title: 'Config Write Refusals',
    description:
      'Every reason a config write from your AI is refused, and what to do about each: nothing is written, and the refusal names what it refused.',
    keywords: [
      'config_write_file',
      'expectedSha',
      'acknowledgeDataLoss',
      'allowDestructive',
      'protected location',
      'renumber',
    ],
    order: 6427.2,
    sidebarLabel: 'Write Refusals',
    body: mcpWriteRefusalsBody,
    documents: [],
    stories: ['US-AI-EDIT-OPERATIONS-CARD'],
  }),
  defineArticle({
    slug: 'going-back',
    title: 'Going Back on a Change',
    description:
      'Put an app back as it was before a change, from History in the desktop app: what returns, what stays, what is asked first and what is refused.',
    keywords: ['undo', 'go back', 'history', 'revert a change', 'data loss', '100,000'],
    order: 6435.2,
    sidebarLabel: 'Going Back on a Change',
    body: assistGoingBackBody,
    documents: [],
    stories: [],
  }),
]
