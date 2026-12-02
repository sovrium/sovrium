/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { errorResponseSchema } from '@/domain/models/api/error'
import {
  BATCH_READS_MAX_ENTRIES,
  batchReadsRequestSchema,
  batchReadsResponseSchema,
} from '@/domain/models/api/tables/batch-reads'
import { effectJsonBody, effectJsonResponse } from '@/presentation/api/openapi/route-fragments'
import { type StaticGroupSpec } from '../openapi/route-spec'

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

/** `POST /api/reads`: several record reads in one request. */
export const batchReadsGroup: StaticGroupSpec = {
  tag: 'Batched reads',
  tagDescription: 'Several record reads answered in one request, each as its GET answers it',
  routes: [
    {
      method: 'post',
      pathTemplate: '/api/reads',
      summary: 'Read several answers in one request',
      description: `Answers up to ${String(BATCH_READS_MAX_ENTRIES)} reads: a records list, one record, a table's figures (aggregate) or a view's records. Each answer is the status and body its GET would answer you, in the order sent; any other path answers that read 404. Each distinct read counts against your read budget, and a batch that does not fit in what is left is refused whole.`,
      operationIdBase: 'batchReads',
      request: { body: effectJsonBody(batchReadsRequestSchema) },
      responses: {
        200: effectJsonResponse(batchReadsResponseSchema, 'One answer per read, in order'),
        400: errorResponse('Not 1 to 50 reads with distinct keys'),
        403: errorResponse('Sent by another site'),
        415: errorResponse('The body is not sent as application/json'),
        429: errorResponse('The batch does not fit in what is left of the read budget'),
      },
    },
  ],
}
