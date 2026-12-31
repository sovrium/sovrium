/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { printsAnEngineVersion, withoutRepeatedCopies } from './claude-design-canvas-unedited'
import type { PageDesignTreeNode } from '@/domain/models/api/admin/design-system/page-design-tree'

const node = (id: string, children: readonly PageDesignTreeNode[] = []): PageDesignTreeNode => ({
  id,
  type: 'text',
  children,
})

describe('withoutRepeatedCopies', () => {
  test('hands back a tree with no repeated id as it is', () => {
    const nodes = [node('p:/components/0', [node('p:/components/0/children/0')])]
    expect(withoutRepeatedCopies(nodes)).toBe(nodes)
  })

  test('keeps the first copy of a node a repeat draws twice, with its children', () => {
    const copy = node('p:/components/0/children/0', [node('p:/components/0/children/0/x')])
    const tree = [node('p:/components/0', [copy, copy]), node('p:/components/1')]
    expect(withoutRepeatedCopies(tree)).toEqual([
      node('p:/components/0', [copy]),
      node('p:/components/1'),
    ])
  })
})

describe('printsAnEngineVersion', () => {
  const binding = 'Built with Sovrium v$app.engineVersion'

  test('reads the binding drawn with any engine version as drawn', () => {
    expect(printsAnEngineVersion(binding, 'Built with Sovrium v0.1.0')).toBe(true)
    expect(printsAnEngineVersion(binding, 'Built with  Sovrium v1.0.0-rc.2')).toBe(true)
  })

  test('reads any other wording, or a binding printing no version, as drawn text', () => {
    expect(printsAnEngineVersion(binding, 'Built by hand')).toBe(false)
    expect(printsAnEngineVersion(binding, 'Built with Sovrium v')).toBe(false)
    expect(printsAnEngineVersion('$record.title', 'First order')).toBe(false)
    expect(printsAnEngineVersion(undefined, 'Built with Sovrium v0.1.0')).toBe(false)
  })
})
