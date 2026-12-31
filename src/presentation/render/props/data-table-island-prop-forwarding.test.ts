/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A data-table config key reaches the browser only if it is listed by BOTH of
 * two hand-written allow-lists, in two different modules:
 *
 *   1. `TYPE_BUILDERS['table']` (this directory) — component -> elementProps
 *   2. `extractDataTableProps` (../rendering/component-registry) — elementProps
 *      -> the JSON serialized into `data-island-props`
 *
 * Nothing links them. Adding a key to (1) and forgetting (2) produces a prop
 * that is present on the server, absent in the browser, and silent everywhere
 * in between: no type error (`Component` resolves to `any`), no lint error, no
 * unit failure — only a confusing E2E failure in whichever feature needed it.
 *
 * This test closes the loop by driving both allow-lists through their PUBLIC
 * entry points with sentinel values, then asserting that nothing the first one
 * emits is dropped by the second. It deliberately does not enumerate the keys:
 * a hard-coded list would be a THIRD copy of the thing that keeps drifting.
 */

import { describe, expect, test } from 'bun:test'
import { tableFields } from '@/domain/models/app/pages/components/component-types/data/table'
import { islandDataComponents } from '@/presentation/render/registry/island-data-components'
import { buildTypeSpecificElementProps } from './type-specific-props-builder'
import type { TypeSpecificResolvedInputs } from './resolve-type-specific-inputs'
import type { Component } from '@/domain/models/app/pages/components'
import type { ReactElement } from 'react'

/** A value traceable across both hops, unique per source key. */
const sentinel = (key: string) => `__sentinel__${key}`

/** Every authorable data-table key, each carrying its own sentinel. */
const componentWithEverySentinel = () =>
  Object.fromEntries([
    ['type', 'table'],
    ...Object.keys(tableFields)
      .filter((key) => key !== 'type')
      .map((key) => [key, sentinel(key)]),
  ]) as unknown as Component

/** Pre-resolved inputs the builder lifts into elementProps, also sentinelled. */
const RESOLVED = {
  dataTableTableFields: sentinel('dataTableTableFields'),
  dataTableFieldMeta: sentinel('dataTableFieldMeta'),
  dataTablePermissions: sentinel('dataTablePermissions'),
  dataTableGroupBy: sentinel('dataTableGroupBy'),
  kanbanColumnOptions: sentinel('kanbanColumnOptions'),
  kanbanColumnColors: sentinel('kanbanColumnColors'),
} as unknown as TypeSpecificResolvedInputs

const buildElementProps = (): Record<string, unknown> =>
  buildTypeSpecificElementProps('table', {
    // Empty so the only sentinels present are the ones the builder itself put
    // there — base element props would otherwise add untraceable noise.
    baseElementPropsWithType: {},
    component: componentWithEverySentinel(),
    componentProps: undefined,
    resolved: RESOLVED,
  })

/** Run the SSR renderer and read back the JSON it hands the island client. */
const islandPropsFor = (elementProps: Record<string, unknown>): Record<string, unknown> => {
  const renderer = islandDataComponents['table']
  if (!renderer) throw new Error('no data-table renderer registered')
  const element = renderer({
    type: 'table',
    elementProps,
    elementPropsWithSpacing: elementProps,
    content: undefined,
    renderedChildren: [],
    design: undefined,
    languages: undefined,
  }) as ReactElement<Record<string, unknown>>
  return JSON.parse(String(element.props['data-island-props'])) as Record<string, unknown>
}

const sentinelsIn = (record: Record<string, unknown>): readonly string[] =>
  Object.values(record)
    .filter(
      (value): value is string => typeof value === 'string' && value.startsWith('__sentinel__')
    )
    .sort()

describe('data-table island prop forwarding', () => {
  test('the builder emits sentinels at all (guards against a vacuous test)', () => {
    // If the harness ever stops producing sentinels, both assertions below
    // would pass trivially over two empty sets.
    expect(sentinelsIn(buildElementProps()).length).toBeGreaterThan(15)
  })

  test('every value the builder emits survives into the island props', () => {
    const elementProps = buildElementProps()
    const dropped = sentinelsIn(elementProps).filter(
      (value) => !sentinelsIn(islandPropsFor(elementProps)).includes(value)
    )

    // A non-empty list means someone added a key to TYPE_BUILDERS['table']
    // and not to extractDataTableProps. The prop exists server-side and is
    // missing in the browser. Add it to the extractor — do not relax this test.
    expect(dropped).toEqual([])
  })

  test('the island receives no sentinel the builder never emitted', () => {
    const elementProps = buildElementProps()
    const invented = sentinelsIn(islandPropsFor(elementProps)).filter(
      (value) => !sentinelsIn(elementProps).includes(value)
    )
    expect(invented).toEqual([])
  })
})
