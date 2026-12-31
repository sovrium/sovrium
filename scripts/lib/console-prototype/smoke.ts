/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The prototype's two self-checks, over built text:
 *
 * - {@link unresolvedHoles} runs a board's emitted logic class against a stub
 *   `DCLogic` host, in every view and three roles, presses its overlay, sort,
 *   paging and search handlers, and returns every `{{hole}}` in the board's
 *   markup that the class does not answer. The logic is emitted as TEXT
 *   (`logic.ts`), so this is the only thing that executes it before Claude
 *   Design does.
 * - {@link roundTrips} asserts the HTML tree re-emits a board byte for byte,
 *   which is what lets the transform claim it changed only what it meant to.
 */

import { parse, serialize } from './html'
import type { Loose } from './board-parts'

/** Holes bound by a loop (`sc-for … as="row"`) or literal, resolved by the host, not the class. */
const LOOP_ROOTS = new Set(['row', 'a', 'it', 'f', '$index', 'true', 'false'])

/** The roles a board is exercised as. */
const ROLES = ['admin', 'readonly', 'viewer'] as const

/** The script and props a board ships, or `undefined` when it carries no logic. */
const logicOf = (html: string): { code: string; views: readonly string[] } | undefined => {
  const code = /data-dc-script[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1]
  const rawProps = /data-props='([^']*)'/.exec(html)?.[1]
  if (code === undefined || rawProps === undefined) return undefined
  const props = JSON.parse(rawProps.replace(/&#39;/g, "'").replace(/&amp;/g, '&')) as {
    readonly view?: { readonly options?: readonly string[] }
  }
  return { code, views: props.view?.options ?? ['loaded'] }
}

/** Resolve a dotted hole against render values. */
const lookup = (values: unknown, hole: string): unknown =>
  hole
    .split('.')
    .reduce<unknown>(
      (current, part) =>
        current === null || current === undefined
          ? undefined
          : (current as Record<string, unknown>)[part],
      values
    )

/** Every `{{hole}}` of a built board its logic class leaves unresolved, as `<view>/<role>: <hole>`. */
export const unresolvedHoles = (html: string): readonly string[] => {
  const shipped = logicOf(html)
  if (shipped === undefined) return ['the board ships no data-dc-script logic']
  class DCLogic {
    props: Record<string, unknown>
    state: Record<string, unknown> = {}
    constructor(props: Record<string, unknown>) {
      this.props = props ?? {}
    }
    setState(update: unknown): void {
      const patch =
        typeof update === 'function'
          ? (update as (s: Record<string, unknown>) => Record<string, unknown>)(this.state)
          : (update as Record<string, unknown>)
      this.state = { ...this.state, ...patch }
    }
  }
  // The board's own emitted class, run exactly as the host runs it.
  const Component = new Function('DCLogic', `${shipped.code}; return Component`)(DCLogic) as new (
    props: Record<string, unknown>
  ) => { renderVals: () => Record<string, Loose> }
  const markup = html.slice(Math.max(0, html.indexOf('<x-dc>')))
  const holes = [...markup.matchAll(/\{\{\s*([\w.$]+)\s*\}\}/g)]
    .map((match) => match[1] as string)
    .filter((hole) => !LOOP_ROOTS.has(hole.split('.')[0] as string))
  return shipped.views.flatMap((view) =>
    ROLES.flatMap((role) => {
      const instance = new Component({ view, role, theme: 'dark' })
      let values = instance.renderVals()
      for (const key of Object.keys(values['op'] ?? {})) {
        ;(values['op'] as Record<string, () => void>)[key]?.()
        values = instance.renderVals()
      }
      for (const grid of Object.values((values['g'] ?? {}) as Record<string, Loose>)) {
        grid.s0?.go?.()
        grid.next()
        grid.onSearch({ target: { value: 'zz' } })
        values = instance.renderVals()
      }
      const final = values
      return holes
        .filter((hole) => lookup(final, hole) === undefined)
        .map((hole) => `${view}/${role}: ${hole}`)
    })
  )
}

/** Whether the HTML tree re-emits `html` byte for byte. */
export const roundTrips = (html: string): boolean => serialize(parse(html)) === html
