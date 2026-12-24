/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import commandsOnThisMachineBody from '@/docs/operations/commands-on-this-machine.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The operator's recipe for a command on the machine Sovrium runs on, as an
 * article of the Operations section. Its own module so `operations.ts` stays
 * under its line ceiling; the section spreads it in its published order.
 */
export const commandArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'commands-on-this-machine',
    title: 'Commands on This Machine',
    description:
      'Run a command of your own on the computer Sovrium runs on, through an SSH server on that same machine, for what Computer Actions do not offer.',
    keywords: [
      'sovrium',
      'run a command',
      'shell command',
      'script',
      'own computer',
      'Mac',
      'Remote Login',
      'loopback',
      'ssh/command',
      'localhost:22',
      'SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS',
    ],
    order: 1623,
    sidebarLabel: 'Commands on This Machine',
    body: commandsOnThisMachineBody,
    documents: [],
    // The ssh/command stories are cited by SSH Command Action, which owns
    // the step; this page is the operator's recipe around it.
    stories: [],
  }),
]
