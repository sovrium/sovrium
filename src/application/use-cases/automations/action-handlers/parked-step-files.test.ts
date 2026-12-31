/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createParkedStepCell } from './parked-step-files'

const reading = {
  inputs: [
    { label: 'file "contrats/fournisseur-signe.pdf"', key: 'contrats/fournisseur-signe.pdf' },
  ],
  sawOwnApp: true,
}

describe('createParkedStepCell', () => {
  test('peek leaves the reading for the pause to store; take hands it to the resumed step once', () => {
    const cell = createParkedStepCell()
    expect(cell.peek()).toBeUndefined()
    cell.put(reading)
    expect(cell.peek()).toEqual(reading)
    expect(cell.take()).toEqual(reading)
    expect(cell.take()).toBeUndefined()
  })

  test('a cell restored from a paused run starts with its reading', () => {
    expect(createParkedStepCell(reading).take()).toEqual(reading)
  })
})
