/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  triggerAcceptedResponseSchema,
  triggerResponseSchema,
} from '@/domain/models/api/automations/automations'
import { errorResponseSchema } from '@/domain/models/api/error'
import { signatureValueV2Schema } from '@/domain/models/api/signatures/common'
import { signatureErrorResponseSchema } from '@/domain/models/api/signatures/error'
import { inlineSignRequestFieldsSchema } from '@/domain/models/api/tables/signatures'
import {
  effectJsonResponse,
  effectParameters,
  effectSchema,
} from '@/presentation/api/openapi/route-fragments'
import { type RouteSpec } from '../openapi/route-spec'

/** The record and the `signature` field a signature is given to. */
const signatureFieldParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  field: Schema.String.annotate({ description: 'Name of the signature field' }),
})

/** The record and the button field pressed on it. */
const buttonFieldParamSchema = Schema.Struct({
  recordId: Schema.String.annotate({ description: 'Record identifier' }),
  fieldName: Schema.String.annotate({ description: 'Name of the button field' }),
})

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

/** What is done on one field of a record: its button pressed, its signature given. */
export const recordFieldActionRoutes: readonly RouteSpec[] = [
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/buttons/{fieldName}',
    summary: 'Press a button field',
    description:
      "Runs the automation a button field names (`action: 'automation'`) against the record it is pressed on, under the same write access an update needs. A field that is not an automation button, a record the caller may not write and a button whose `visibleWhen` does not hold all answer 404. A run still queued or running when the request budget runs out is answered 202 with its run id and status, and completes in the background.",
    operationIdBase: 'pressRecordButton',
    parameters: effectParameters(buttonFieldParamSchema, 'path'),
    responses: {
      200: effectJsonResponse(triggerResponseSchema, 'Run result'),
      202: effectJsonResponse(
        triggerAcceptedResponseSchema,
        'Accepted: the run had not ended within the request budget; read it at GET /api/automations/runs/{runId}'
      ),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Record or button not found, or the caller may not press it'),
      409: errorResponse(
        'The button is disabled on this record (`ACTION_DISABLED`), with its reason'
      ),
      500: errorResponse('Internal error'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/{recordId}/signatures/{field}',
    summary: 'Sign a signature field',
    description:
      'Signs a `signature` field of the record from a `signature-pad`. The body is multipart: the text fields below and, for a drawn signature, the PNG of the mark as the `image` part (at most 512 KB and 2000 x 800 pixels). The server reads the named page as the caller reads it, stores the image and writes the signature with the statement that page draws for this record. A field already signed, or owned by a signing flow, cannot be signed here.',
    operationIdBase: 'signRecordField',
    parameters: effectParameters(signatureFieldParamSchema, 'path'),
    request: {
      body: {
        content: {
          'multipart/form-data': {
            schema: effectSchema(
              Schema.Struct({
                ...inlineSignRequestFieldsSchema.fields,
                image: Schema.optional(
                  Schema.String.annotate({
                    description: 'The PNG of the mark, for a drawn signature',
                  })
                ),
              })
            ),
          },
        },
      },
    },
    responses: {
      201: effectJsonResponse(signatureValueV2Schema, 'The signature as stored'),
      400: effectJsonResponse(
        signatureErrorResponseSchema,
        'Consent missing, image invalid, or the field is already signed'
      ),
      404: errorResponse('Record, field or page not found, or the caller may not sign it'),
      409: effectJsonResponse(
        signatureErrorResponseSchema,
        'The statement changed since the page was read, or the page draws no pad for this record'
      ),
    },
  },
]
