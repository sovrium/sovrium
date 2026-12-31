/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import apiEndpointsBody from '@/presentation/api/openapi/api-endpoints.docs.md' with { type: 'file' }
import apiReferenceBody from '@/presentation/api/openapi/api-reference.docs.md' with { type: 'file' }
import apiStatusCodesBody from '@/presentation/api/openapi/api-status-codes.docs.md' with { type: 'file' }
import authEndpointsBody from '@/presentation/api/openapi/auth-endpoints.docs.md' with { type: 'file' }
import openapiBody from '@/presentation/api/openapi/openapi.docs.md' with { type: 'file' }
import recordEndpointsBody from '@/presentation/api/openapi/record-endpoints.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'

export const platformApis = defineSection({
  slug: 'platform-apis',
  title: 'Platform APIs',
  order: 9200,
  tab: 'platform',
  articles: [
    defineArticle({
      slug: 'api-reference',
      title: 'REST API Overview',
      description:
        'The contract every endpoint obeys: the two credentials that authenticate, the one error envelope every failure uses, and what a missing record answers.',
      keywords: [
        'sovrium',
        'REST API',
        'error envelope',
        'error codes',
        'x-api-key',
        'anti-enumeration',
        'VALIDATION_ERROR',
      ],
      order: 9200,
      sidebarLabel: 'REST API Overview',
      body: apiReferenceBody,
      documents: [],
      stories: ['US-API-ERROR-RESPONSE-CONTRACT'],
    }),
    defineArticle({
      slug: 'api-endpoints',
      title: 'Endpoint Reference',
      description:
        'The paths the REST API serves for health, tables, views, database functions, activity and analytics.',
      keywords: [
        'sovrium',
        'endpoints',
        'API paths',
        'health check',
        'records routes',
        'views routes',
        'analytics routes',
      ],
      order: 9204,
      sidebarLabel: 'Endpoint Reference',
      body: apiEndpointsBody,
      documents: [],
      stories: ['US-API-HEALTH-CHECK'],
    }),
    defineArticle({
      slug: 'api-status-codes',
      title: 'API Status Codes',
      description:
        'Every status and code the REST API answers, what each means, and the codes whose repair differs from the nearest general one.',
      keywords: ['sovrium', 'status codes', 'error codes', 'Retry-After', 'CONFLICT'],
      order: 9202,
      sidebarLabel: 'Status Codes',
      body: apiStatusCodesBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'record-endpoints',
      title: 'Record Endpoints',
      description:
        'Every path that reads or writes records: create, read, update and delete, buttons and approvals, batches, trash and history, comments and live feeds.',
      keywords: ['sovrium', 'records routes', 'batch', 'trash', 'comments'],
      order: 9205,
      sidebarLabel: 'Record Endpoints',
      body: recordEndpointsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'auth-endpoints',
      title: 'Authentication Endpoints',
      description:
        'The sign-in, session, role, API key and connected AI client routes, and which of them a signed-in user or an admin may call.',
      keywords: ['sovrium', 'api-key', 'role change', 'two-factor unlock', 'connected apps'],
      order: 9206,
      sidebarLabel: 'Auth Endpoints',
      body: authEndpointsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'openapi',
      title: 'OpenAPI',
      description:
        'The machine-readable description of the HTTP API: two documents and one explorer, all admin-only, generated from the schemas that validate live traffic.',
      keywords: [
        'sovrium',
        'OpenAPI',
        'openapi.json',
        'Scalar',
        'admin-only',
        'API client generation',
      ],
      order: 9210,
      sidebarLabel: 'OpenAPI',
      body: openapiBody,
      documents: [],
      stories: ['US-API-OPENAPI-DOCUMENTATION'],
    }),
  ],
})
