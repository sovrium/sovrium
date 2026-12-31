/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  ReadModelCodeSchema,
  ReadModelQuerySchema,
} from '@/domain/models/app/read-models/read-model'
import readModelApiBody from '@/domain/models/app/read-models/read-model-api.docs.md' with { type: 'file' }
import readModelBindingsBody from '@/domain/models/app/read-models/read-model-bindings.docs.md' with { type: 'file' }
import readModelCodeLimitsBody from '@/domain/models/app/read-models/read-model-code-limits.docs.md' with { type: 'file' }
import readModelCodeBody from '@/domain/models/app/read-models/read-model-code.docs.md' with { type: 'file' }
import readModelLoadingBody from '@/domain/models/app/read-models/read-model-loading.docs.md' with { type: 'file' }
import readModelParamsBody from '@/domain/models/app/read-models/read-model-params.docs.md' with { type: 'file' }
import readModelPermissionsBody from '@/domain/models/app/read-models/read-model-permissions.docs.md' with { type: 'file' }
import readModelsBody from '@/domain/models/app/read-models/read-models.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Records API articles on read models: declaring, reading, binding, params, code and permissions. */
export const recordReadModelArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'read-models',
    title: 'Read Models',
    description:
      'Declare a read across several tables once, under a name, and bind components to it; each reader gets the rows and columns her own permissions allow.',
    keywords: ['sovrium', 'readModels', 'read model', 'cross-table', 'rollup'],
    order: 2426,
    sidebarLabel: 'Read Models',
    body: readModelsBody,
    documents: [ReadModelQuerySchema],
    stories: ['US-PAGES-DATA-LOADING-READ-MODELS-QUERY-READ-MODELS'],
  }),
  defineArticle({
    slug: 'read-model-api',
    title: 'Reading a Read Model over the API',
    description:
      "Fetch a read model's rows from a script: paging, sorting, params as query parameters, the shape of a row and the 404.",
    keywords: ['sovrium', 'read model API', 'api/read-models', 'offset', 'X-Sovrium-Read-Set'],
    order: 2426.1,
    sidebarLabel: 'Read Model API',
    body: readModelApiBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'read-model-bindings',
    title: 'Binding a Component to a Read Model',
    description:
      'Show a read model in a table, a list, a chart or a figure, with params from the page address or the signed-in person.',
    keywords: ['sovrium', 'dataSource', 'readModel', 'kpi', '$param'],
    order: 2426.2,
    sidebarLabel: 'Read Model Bindings',
    body: readModelBindingsBody,
    documents: [],
    stories: ['US-PAGES-DATA-LOADING-READ-MODELS-READ-MODEL-BINDINGS'],
  }),
  defineArticle({
    slug: 'read-model-loading',
    title: 'How a Bound Read Model Loads',
    description:
      'How many rows each component shows from a read model, when it reads, totals over pages, and what a failed read shows.',
    keywords: ['sovrium', 'read model', 'pageSize', 'summary', 'could not load'],
    order: 2426.3,
    sidebarLabel: 'Read Model Loading',
    body: readModelLoadingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'read-model-params',
    title: 'Read Model Params',
    description:
      'Give a read model typed inputs, such as a client or a status, set by the page that shows it or by the API caller.',
    keywords: ['sovrium', 'read model params', '$params', 'required', '400'],
    order: 2426.4,
    sidebarLabel: 'Read Model Params',
    body: readModelParamsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'read-model-code',
    title: 'Code Read Models',
    description:
      'Write a read in TypeScript when a query cannot say it: the code reads records as the reader, returns rows and can never write.',
    keywords: ['sovrium', 'code read model', 'execute', 'TypeScript', 'reads'],
    order: 2426.5,
    sidebarLabel: 'Code Read Models',
    body: readModelCodeBody,
    documents: [ReadModelCodeSchema],
    stories: ['US-PAGES-DATA-LOADING-READ-MODELS-CODE-READ-MODELS'],
  }),
  defineArticle({
    slug: 'read-model-code-limits',
    title: 'Code Read Model Limits',
    description:
      'The time, read and size limits of one code read model run, when a read waits or answers 429 or 503, and what the run history keeps.',
    keywords: ['sovrium', 'code read model', '429', '503', 'Retry-After', 'occurrences'],
    order: 2426.6,
    sidebarLabel: 'Code Read Model Limits',
    body: readModelCodeLimitsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'read-model-permissions',
    title: 'What Each Reader Sees in a Read Model',
    description:
      'A read model runs as its reader: table access, row rules and field permissions remove rows, columns, figures and linked records.',
    keywords: ['sovrium', 'read model', 'permissions', 'field permissions', 'visitor'],
    order: 2426.7,
    sidebarLabel: 'Read Model Permissions',
    body: readModelPermissionsBody,
    documents: [],
    stories: [],
  }),
]
