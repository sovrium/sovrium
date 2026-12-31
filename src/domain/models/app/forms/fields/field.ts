/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { AppointmentFieldSchema } from './appointment'
import { CalculationFieldSchema } from './calculation'
import { QuestionRefFieldSchema } from './question-ref'
import { RepeatFieldSchema } from './repeat'
import { SectionFieldSchema } from './section'
import { SignatureFieldSchema } from './signature'
import { StandaloneFieldSchema } from './standalone'
import { TableBoundFieldSchema } from './table-bound'

/**
 * Form Field — discriminated union of all field kinds.
 *
 * Each kind lives in its own file:
 * - `kind: 'table-field'`   → `./table-bound.ts`
 * - `kind: 'standalone'`    → `./standalone.ts`
 * - `kind: 'calculation'`   → `./calculation.ts`
 * - `kind: 'section'`       → `./section.ts`
 * - `kind: 'signature'`     → `./signature.ts`
 * - `kind: 'repeat'`        → `./repeat.ts`
 * - `kind: 'appointment'`   → `./appointment.ts`
 * - `kind: 'question-ref'`  → `./question-ref.ts` (authored only: expanded into
 *   its home question before the decode, so a decoded form never holds one)
 */
export const FormFieldSchema = Schema.Union([
  TableBoundFieldSchema,
  StandaloneFieldSchema,
  CalculationFieldSchema,
  SectionFieldSchema,
  SignatureFieldSchema,
  RepeatFieldSchema,
  AppointmentFieldSchema,
  QuestionRefFieldSchema,
]).annotate({
  identifier: 'FormField',
  title: 'Form Field',
  description:
    'A single form field. Discriminated by `kind`: table-field, standalone, calculation, section, signature, repeat, appointment, or question-ref.',
})

export type FormField = Schema.Schema.Type<typeof FormFieldSchema>
