/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The colour tokens a `design.colorRoles` entry DEFINES.
 *
 * A role carrying a `value` says what its token resolves to, so it fills
 * `--color-<name>` exactly as a `design.colors` entry does, and its `dark` value
 * is that token in dark mode. A role with no `dark` keeps its `value` in both
 * schemes.
 *
 * Two precedences are fixed here, once, for every reader:
 *
 *  - the palette wins in each scheme it declares: on a name in `design.colors`
 *    a role's `value` yields, and its `dark` fills only a `darkColors` gap;
 *  - a role without a value defines no token of its own; it documents a
 *    palette colour, and may give that colour its dark value.
 *
 * A value naming a ramp step (`plum-500`) is resolved to the literal that step
 * holds, following a step that itself names another step; a chain that leads
 * back to itself resolves to nothing, and validation refuses it. Ramp steps
 * never become tokens of their own: a step is reached through a role.
 */

import { COLOR_NAME_PATTERN } from './colors'
import type { DesignColors, DesignDarkColors } from './colors'

/** The slice of `design` this service reads. */
export interface RoleTokenDesign {
  readonly colors?: DesignColors
  readonly darkColors?: DesignDarkColors
  readonly ramps?: Readonly<
    Record<string, Readonly<Record<string, string | undefined>> | undefined>
  >
  readonly colorRoles?: Readonly<
    Record<string, { readonly value?: string; readonly dark?: string } | undefined>
  >
}

/** A ramp step reference such as `neutral-200`: the ramp's name, then the step. */
export const RAMP_REF_PATTERN = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)-(\d{2,3})$/

/** How a reference ends: at a literal, nowhere, or back on a step already visited. */
export type RampChainEnd =
  | { readonly kind: 'literal'; readonly value: string }
  | { readonly kind: 'missing'; readonly reference: string }
  | { readonly kind: 'loop'; readonly steps: readonly string[] }

/**
 * Follow `value` through the ramps to its end. A loop is reported with its
 * steps in order, the revisited one last (`plum-500 → berry-500 → plum-500`).
 */
export const followRampChain = (
  value: string,
  ramps: RoleTokenDesign['ramps'],
  visited: readonly string[] = []
): RampChainEnd => {
  const match = RAMP_REF_PATTERN.exec(value)
  if (match === null) return { kind: 'literal', value }
  if (visited.includes(value)) {
    return { kind: 'loop', steps: [...visited.slice(visited.indexOf(value)), value] }
  }
  const [, ramp = '', step = ''] = match
  const next = ramps?.[ramp]?.[step]
  return next === undefined
    ? { kind: 'missing', reference: value }
    : followRampChain(next, ramps, [...visited, value])
}

/**
 * The literal a role or step value resolves to, or `undefined` when a reference
 * leads nowhere or back to itself (validation refuses both, so it is defensive).
 */
export const resolveRampValue = (
  value: string,
  ramps: RoleTokenDesign['ramps']
): string | undefined => {
  const end = followRampChain(value, ramps)
  return end.kind === 'literal' ? end.value : undefined
}

type RoleValues = { readonly value?: string; readonly dark?: string }

/** A role's own token in `scheme`, on a name the palette does not declare. */
const ownToken = (role: RoleValues, scheme: 'light' | 'dark'): string | undefined =>
  role.value === undefined ? undefined : scheme === 'light' ? role.value : (role.dark ?? role.value)

/** A role's dark value on a palette name, where `darkColors` declares none. */
const paletteDark = (
  design: RoleTokenDesign,
  name: string,
  role: RoleValues,
  scheme: 'light' | 'dark'
): string | undefined =>
  scheme === 'dark' && design.darkColors?.[name] === undefined ? role.dark : undefined

/**
 * The token one role writes into one scheme, or nothing. A name that is not a
 * colour name writes nothing (validation refuses it; this is the second guard,
 * since the name reaches the stylesheet). A palette name takes nothing in light
 * mode, and in dark mode only a role's `dark` where `darkColors` declares none.
 */
const roleToken = (
  design: RoleTokenDesign,
  name: string,
  role: RoleValues,
  scheme: 'light' | 'dark'
): string | undefined => {
  if (!COLOR_NAME_PATTERN.test(name)) return undefined
  const raw =
    design.colors?.[name] === undefined
      ? ownToken(role, scheme)
      : paletteDark(design, name, role, scheme)
  return raw === undefined ? undefined : resolveRampValue(raw, design.ramps)
}

/** One scheme's role tokens: name → literal. */
const roleTokens = (
  design: RoleTokenDesign,
  scheme: 'light' | 'dark'
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(design.colorRoles ?? {}).flatMap(([name, role]) => {
      const literal = role === undefined ? undefined : roleToken(design, name, role, scheme)
      return literal === undefined ? [] : [[name, literal] as const]
    })
  )

/**
 * The palette the app paints from: `design.colors` and `design.darkColors`
 * with every role's tokens filled in beneath them.
 *
 * The palette wins in each scheme it declares: a role's `value` on a palette
 * name yields, and its `dark` paints only where `darkColors` names nothing. A
 * role with a `value` and no `dark` is written into the dark palette with its
 * `value`, so it paints the same in both schemes. Applying it to its own
 * result changes nothing.
 */
export const withRoleColorTokens = <D extends RoleTokenDesign>(design: D): D => {
  const light = roleTokens(design, 'light')
  const dark = roleTokens(design, 'dark')
  if (Object.keys(light).length === 0 && Object.keys(dark).length === 0) return design
  return {
    ...design,
    colors: { ...light, ...design.colors },
    darkColors: { ...dark, ...design.darkColors },
  }
}

/**
 * The app as it paints: its `design` with the role tokens filled in, the app
 * itself when no role adds one. For the readers that PAINT (pages, their
 * stylesheet, the auth doors); what reflects or exports the config keeps the
 * authored one.
 */
export const withPaintedPalette = <A extends { readonly design?: RoleTokenDesign }>(app: A): A => {
  if (app.design === undefined) return app
  const design = withRoleColorTokens(app.design)
  return design === app.design ? app : { ...app, design }
}
