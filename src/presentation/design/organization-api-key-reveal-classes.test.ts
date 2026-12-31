/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import {
  computeInputGroupActionClasses,
  computeInputGroupAddonClasses,
  computeInputGroupClasses,
  computeInputGroupFieldClasses,
} from './input-group-default-classes'
import {
  REVEAL_ADDON,
  REVEAL_COPY,
  REVEAL_FIELD,
  REVEAL_GROUP,
} from './organization-api-key-reveal-classes'

test('the new key and its button are joined as an input group joins its own', () => {
  expect(REVEAL_GROUP).toBe(computeInputGroupClasses())
  expect(REVEAL_FIELD).toBe(computeInputGroupFieldClasses())
  expect(REVEAL_ADDON).toBe(computeInputGroupAddonClasses({ align: 'inline-end' }))
  expect(REVEAL_COPY).toBe(computeInputGroupActionClasses())
})
