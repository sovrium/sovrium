/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import automationSprintRolloverBody from '@/domain/models/app/automations/actions/sprint-rollover-recipe.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * Worked recipes built from record actions, as articles of the Integrations
 * section. Their own module because `automation-integrations.ts` is at its
 * line ceiling; the section spreads them after Record Actions.
 */
export const recordRecipeArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-recipe-sprint-rollover',
    title: 'Recipe: Sprint Rollover',
    description:
      'Move the tasks an ended sprint did not finish into the next sprint, every night, with three record steps and no code.',
    keywords: ['sovrium', 'recipe', 'sprint', 'rollover', 'record update', 'cron'],
    order: 5410.5,
    sidebarLabel: 'Recipe: Sprint Rollover',
    body: automationSprintRolloverBody,
    documents: [],
    stories: [],
  }),
]
