/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { entry } from './console-shell'

type Node = Readonly<Record<string, unknown>> & { readonly children?: readonly Node[] }

/** The block built at its defaults, overlaid by `given`. */
const built = (given: Readonly<Record<string, string>> = {}): Node => {
  const defaults = Object.fromEntries(entry.params.map((p) => [p.name, p.default]))
  return entry.build({ name: 'shell', params: { ...defaults, ...given } } as never) as Node
}

const sidebarOf = (shell: Node): Node => shell.children?.[0] ?? {}
const headerClassOf = (shell: Node): string =>
  String((shell.children?.[1]?.children?.[0]?.props as { className?: string }).className)

describe('block/console-shell showMenuLabel', () => {
  test('left empty, the phone menu button is the icon alone and the header unchanged', () => {
    expect(sidebarOf(built()).drawer).toEqual({ below: 'md', label: 'Menu' })
    expect(headerClassOf(built())).toEndWith(' pr-4 pl-11')
  })

  test('set, the button shows its word and the header leaves the room it takes on a phone', () => {
    const shell = built({ showMenuLabel: 'true' })
    expect(sidebarOf(shell).drawer).toEqual({ below: 'md', label: 'Menu', showLabel: true })
    expect(headerClassOf(shell)).toEndWith(' pl-11 max-md:pl-24')
  })
})
