/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  FlowGotoActionSchema,
  FlowStopActionSchema,
  LoopEachActionSchema,
  LoopRepeatActionSchema,
  PathBranchActionSchema,
} from '@/domain/models/app/automations/actions'
import automationFlowControlBody from '@/domain/models/app/automations/actions/flow-control-actions.docs.md' with { type: 'file' }
import automationFlowGotoStopBody from '@/domain/models/app/automations/actions/flow-goto-stop.docs.md' with { type: 'file' }
import automationLoopActionsBody from '@/domain/models/app/automations/actions/loop-actions.docs.md' with { type: 'file' }
import { ConditionGroupSchema } from '@/domain/models/app/automations/conditions'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The flow control articles of the automation actions section: condition
 * groups and branching, loops, and jumping back or stopping early. Their own
 * module so `automation-actions.ts` stays under its line ceiling; the section
 * lists them.
 */
export const flowControlArticle = defineArticle({
  slug: 'automation-flow-control',
  title: 'Flow Control Actions',
  description:
    'Shape a workflow: condition groups and their comparison operators, and path branching that routes a run into named branches.',
  keywords: [
    'sovrium',
    'automation flow control',
    'condition group',
    'comparison operators',
    'path branch',
    'first-match',
    'all-matching',
    'matches',
    'in notIn',
  ],
  order: 5220,
  sidebarLabel: 'Flow Control',
  body: automationFlowControlBody,
  documents: [ConditionGroupSchema, PathBranchActionSchema],
  stories: ['US-AUTOMATIONS-ACTIONS-PATH'],
})

/** Loops, and jumping back or stopping a run, split out of the flow control article. */
export const flowDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-loop-actions',
    title: 'Loop Actions',
    description:
      'Run steps once per item of a list or a set number of times, with loops inside loops, failed items, and the bounds that keep a run finite.',
    keywords: [
      'sovrium',
      'loop each',
      'loop repeat',
      'maxIterations',
      'maxTimes',
      'loop.item',
      'continueOnItemError',
      'nested loops',
    ],
    order: 5220.4,
    sidebarLabel: 'Loops',
    body: automationLoopActionsBody,
    documents: [LoopEachActionSchema, LoopRepeatActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-LOOP'],
  }),
  defineArticle({
    slug: 'automation-flow-goto-stop',
    title: 'Jump Back & Stop',
    description:
      'Send a run back to an earlier step while a condition holds with flow/goto, or end it early with a status, a message and an output with flow/stop.',
    keywords: ['sovrium', 'flow goto', 'maxJumps', 'flow stop', 'poll until ready', 'end run'],
    order: 5220.6,
    sidebarLabel: 'Jump Back & Stop',
    body: automationFlowGotoStopBody,
    documents: [FlowGotoActionSchema, FlowStopActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-FLOW', 'US-AUTOMATIONS-ACTIONS-FLOW-GOTO'],
  }),
]
