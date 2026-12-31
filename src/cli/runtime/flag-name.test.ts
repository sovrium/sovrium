/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { flagNameOf } from './flag-name'

describe('flagNameOf', () => {
  it.each([
    ['--tabel', '--tabel'],
    ['--tabel=contacts', '--tabel'],
    ['--tabel:contacts', '--tabel'],
    ['--tabel contacts', '--tabel'],
    ['--api_host-2=contacts', '--api_host-2'],
    ['--clé=contacts', '--clé'],
    ['--=contacts', '--'],
    ['--', '--'],
  ])('names %p, after two dashes, %p', (token, name) => {
    expect(flagNameOf(token)).toBe(name)
  })

  it.each([
    ['-t', '-t'],
    ['-tcontacts', '-t…'],
    ['-t=contacts', '-t…'],
    ['-=contacts', '-…'],
    ['-', '-'],
  ])('names %p, after one dash, %p', (token, name) => {
    expect(flagNameOf(token)).toBe(name)
  })
})
