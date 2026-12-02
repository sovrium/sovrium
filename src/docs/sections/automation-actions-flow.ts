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
import { ConditionGroupSchema } from '@/domain/models/app/automations/conditions'
import { defineArticle } from './define'

/**
 * The flow control article of the automation actions section: condition
 * groups, branching, loops, jumping back and stopping early. Its own module so
 * `automation-actions.ts` stays under its line ceiling; the section lists it.
 */
export const flowControlArticle = defineArticle({
  slug: 'automation-flow-control',
  title: 'Flow Control Actions',
  description:
    'Shape a workflow: condition groups, path branching, loops that walk a list or repeat, jumping back with flow/goto, and stopping a run early with flow/stop.',
  keywords: [
    'sovrium',
    'automation flow control',
    'condition group',
    'comparison operators',
    'path branch',
    'first-match',
    'loop each',
    'maxIterations',
    'loop repeat',
    'flow goto',
    'maxJumps',
    'flow stop',
    'loop.item',
  ],
  order: 5220,
  sidebarLabel: 'Flow Control',
  body: automationFlowControlBody,
  documents: [
    ConditionGroupSchema,
    PathBranchActionSchema,
    LoopEachActionSchema,
    LoopRepeatActionSchema,
    FlowGotoActionSchema,
    FlowStopActionSchema,
  ],
  stories: [
    'US-AUTOMATIONS-ACTIONS-FLOW',
    'US-AUTOMATIONS-ACTIONS-FLOW-GOTO',
    'US-AUTOMATIONS-ACTIONS-LOOP',
    'US-AUTOMATIONS-ACTIONS-PATH',
  ],
})
