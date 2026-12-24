/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import agentComputerToolsBody from '@/domain/models/app/agents/agent-computer-tools.docs.md' with { type: 'file' }
import { AgentComputerCapabilitiesSchema } from '@/domain/models/app/agents/tools'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * An agent's computer tools, as an article of the AI section: an unattended
 * agent listing, reading and filing in granted folders, behind guards. Its own
 * module so `agents.ts` stays under its line ceiling.
 */
export const agentComputerToolsArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'agent-computer-tools',
    title: 'Agent Computer Tools',
    description:
      'Let an unattended agent list, read and file documents in the folders the person granted: changes always wait for approval, a read never leaves unguarded.',
    keywords: [
      'sovrium',
      'agent computer tools',
      'computer.read',
      'computer.move',
      'tools.computer.folders',
      'file contracts',
      'granted folders',
      'approval',
    ],
    order: 6206,
    sidebarLabel: 'Computer tools',
    body: agentComputerToolsBody,
    documents: [AgentComputerCapabilitiesSchema],
    stories: ['US-AI-AGENTS-COMPUTER-TOOLS'],
  }),
]
