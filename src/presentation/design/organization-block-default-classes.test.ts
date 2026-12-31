/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import {
  computeAlertClasses,
  computeAlertDescriptionClasses,
  computeAlertTitleClasses,
} from './alert-default-classes'
import { computeEmptyMediaClasses } from './empty-default-classes'
import {
  BLOCK_EMPTY_ICON,
  BLOCK_REFUSAL,
  BLOCK_REFUSAL_TEXT,
  BLOCK_REFUSAL_TITLE,
} from './organization-block-default-classes'

test('a refusal in a dialog is drawn as the destructive alert is', () => {
  expect(BLOCK_REFUSAL).toBe(computeAlertClasses({ variant: 'destructive' }))
  expect(BLOCK_REFUSAL_TITLE).toBe(computeAlertTitleClasses())
  expect(BLOCK_REFUSAL_TEXT).toBe(computeAlertDescriptionClasses())
})

test('the glyph over an empty list is framed as the empty state frames its own', () => {
  expect(BLOCK_EMPTY_ICON).toBe(computeEmptyMediaClasses('icon'))
})
