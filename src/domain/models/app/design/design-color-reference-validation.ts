/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { locatedObjectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/** The release from which a reference to a colour the design does not declare is refused. */
const REFUSED_FROM = '0.52.0'

/**
 * A design colour reference as a page fills it: `$design.colors.<name>`, the
 * name spelled as the renderer reads it (lower-case letters, digits, dashes).
 */
const COLOR_REFERENCE = /\$design\.colors\.([a-z0-9-]+)/g

/** One string a page or a template holds, and where it sits. */
interface LocatedString {
  readonly path: string
  readonly text: string
}

/** The strings an object node holds directly: its own values, and the strings of its lists. */
const ownStrings = (
  node: Readonly<Record<string, unknown>>,
  path: string
): readonly LocatedString[] =>
  Object.entries(node).flatMap(([key, value]) => {
    const at = path === '' ? key : `${path}.${key}`
    if (typeof value === 'string') return [{ path: at, text: value }]
    if (!Array.isArray(value)) return []
    return value.flatMap((item, index) =>
      typeof item === 'string' ? [{ path: `${at}[${index}]`, text: item }] : []
    )
  })

/** Every string under `pages` and `components`, where a page fills its references. */
const referenceCarriers = (config: Readonly<Record<string, unknown>>): readonly LocatedString[] =>
  (['pages', 'components'] as const).flatMap((root) =>
    locatedObjectNodes(config[root], root).flatMap(({ node, path }) => ownStrings(node, path))
  )

/** The colour names `design.colors` declares. */
const declaredColors = (config: Readonly<Record<string, unknown>>): ReadonlySet<string> => {
  const { design } = config
  const colors = isRecord(design) ? design['colors'] : undefined
  return new Set(isRecord(colors) ? Object.keys(colors) : [])
}

/**
 * One warning per `$design.colors.<name>` a page or a template writes whose
 * colour `design.colors` does not declare. Such a reference is drawn as written,
 * so the page shows the reference's own text where a colour was meant. Still
 * accepted in this release, refused from {@link REFUSED_FROM}. Read on the RAW
 * config, like the other deprecation warnings `sovrium validate`, `start` and
 * `build` print.
 */
export const collectUndeclaredDesignColorWarnings = (
  config: unknown
): ReadonlyArray<{ readonly message: string }> => {
  if (!isRecord(config)) return []
  const declared = declaredColors(config)
  return referenceCarriers(config).flatMap(({ path, text }) =>
    [...text.matchAll(COLOR_REFERENCE)]
      .map((match) => match[1] ?? '')
      .filter((name) => name !== '' && !declared.has(name))
      .map((name) => ({
        message:
          `${path} reads $design.colors.${name}, a colour design.colors does not declare, so ` +
          `it is drawn as written. Declare "${name}" under design.colors, or name a colour it ` +
          `declares; it is refused from ${REFUSED_FROM}.`,
      }))
  )
}
