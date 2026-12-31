/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'

/**
 * `POST /api/internal/tables/templates-due`: run the repeating templates whose
 * cron names the minute `at`, as the scheduler does once a minute. Gated by the
 * internal scheduler token, like the retention sweep; without it the route
 * answers 404 as if it did not exist.
 */
export const templatesDueRequestSchema = Schema.Struct({
  at: looseIsoDateTime({
    description: 'The minute to run, as an ISO 8601 instant; its seconds are ignored',
  }),
})

/** @public */
export type TemplatesDueRequest = Schema.Schema.Type<typeof templatesDueRequestSchema>

/** The records the run created, keyed `<table>.<template>`. */
export const templatesDueResponseSchema = Schema.Struct({
  created: Schema.Record(Schema.String, Schema.String).annotate({
    description:
      'The id of the record each repeating template created at that minute, keyed <table>.<template>. A template whose run that minute was already made is absent',
  }),
})

/** @public */
export type TemplatesDueResponse = Schema.Schema.Type<typeof templatesDueResponseSchema>
