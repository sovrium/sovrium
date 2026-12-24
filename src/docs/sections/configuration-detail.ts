/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import configValidationErrorsBody from '@/cli/commands/config-validation-errors.docs.md' with { type: 'file' }
import configurationTypescriptTypesBody from '@/cli/commands/configuration-typescript-types.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Configuration articles split out of the TypeScript and validation
 * pages, one request each. Not spread into `configuration.ts`: that section
 * is at its rail-group ceiling, so these are filed into their own group.
 */
export const configurationDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'configuration-typescript-types',
    title: 'TypeScript Config Types and Imports',
    description:
      'Split a TypeScript config across modules with one type per section, and know which checks the editor makes and which only the validator makes.',
    keywords: [
      'sovrium',
      'TableConfig',
      'AutomationConfig',
      'import type',
      'app.ts',
      'TypeScript or YAML',
    ],
    order: 1205,
    sidebarLabel: 'TypeScript Types & Imports',
    body: configurationTypescriptTypesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'config-validation-errors',
    title: 'What Validation Refuses',
    description:
      'The four classes of error the validator reports, the one place it lets an unknown key through, and checking a config from inside a running app.',
    keywords: [
      'sovrium validate',
      'unknown field type',
      'field not found',
      'props',
      'validateConfig',
      'excess property',
    ],
    order: 1229,
    sidebarLabel: 'What Validation Refuses',
    body: configValidationErrorsBody,
    documents: [],
    stories: [],
  }),
]
