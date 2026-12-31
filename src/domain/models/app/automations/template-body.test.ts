/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TEMPLATE_CONTEXT_ANNOTATION, TEMPLATE_CONTEXTS, templateBodySchema } from './template-body'

describe('templateBodySchema', () => {
  test.each([...TEMPLATE_CONTEXTS])(
    'marks a %s body with its escaping mode, as a plain string',
    (context) => {
      const schema = templateBodySchema(context)
      expect(Schema.decodeSync(schema)('Hello {{name}}')).toBe('Hello {{name}}')
      const annotations = schema.ast.annotations as Readonly<Record<string, unknown>> | undefined
      expect(annotations?.[TEMPLATE_CONTEXT_ANNOTATION]).toBe(context)
    }
  )
})
