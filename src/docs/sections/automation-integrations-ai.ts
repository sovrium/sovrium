/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import automationAiTranslateBody from '@/domain/models/app/automations/actions/ai-translate-actions.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The AI translation step, as an article of the Integrations section. Its own
 * module because `automation-integrations.ts` is at its line ceiling; the
 * section spreads it after AI Actions.
 */
export const aiTranslateArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-ai-translate',
    title: 'AI Translation',
    description:
      "Fill a record's other languages from its source language with one AI step, under the app's glossary and tone, without overwriting what a person wrote.",
    keywords: ['sovrium', 'ai translate', 'translation', 'glossary', 'translatable fields'],
    order: 5431,
    sidebarLabel: 'AI Translation',
    body: automationAiTranslateBody,
    documents: [],
    stories: [],
  }),
]
