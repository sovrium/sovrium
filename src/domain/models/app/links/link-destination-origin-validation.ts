/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { LINK_DESTINATION_PATTERN } from './destination'

/** One link destination written as a path that a browser sends to another site. */
export interface LinkDestinationOriginWarning {
  readonly message: string
}

/** Every destination one link declares: its `to`, each target's `to`, and its expired destination. */
const destinationsOf = (link: Readonly<Record<string, unknown>>): readonly unknown[] => {
  const { lifecycle } = link
  return [
    link['to'],
    ...(Array.isArray(link['targets'])
      ? link['targets'].flatMap((target: unknown) => (isRecord(target) ? [target['to']] : []))
      : []),
    ...(isRecord(lifecycle) ? [lifecycle['expiredTo']] : []),
  ]
}

/**
 * Whether a destination is written as a path (it starts with `/`) and yet a
 * browser resolves it to another site, such as `/\example.com`. The same-origin
 * check, `isSafeRedirectPath`, is the one judge; an absolute `https://`
 * destination is a hand-off by design and is not read here. A destination the
 * pattern already refuses (a tab, CR or LF) is refused, not warned about.
 */
const leavesThisSite = (to: unknown): to is string =>
  typeof to === 'string' &&
  to.startsWith('/') &&
  LINK_DESTINATION_PATTERN.test(to) &&
  !isSafeRedirectPath(to)

/**
 * Every link destination written as a path that a browser sends to another
 * site. Such a destination validated before, so it is warned about rather than
 * refused, for one release, by `sovrium validate`, `start` and `build`; the
 * link still answers with what was written. A link may leave the site, but it
 * says so with `https://`.
 */
export const collectLinkDestinationOriginWarnings = (
  config: unknown
): readonly LinkDestinationOriginWarning[] => {
  if (!isRecord(config) || !Array.isArray(config['links'])) return []
  return config['links'].flatMap((link: unknown) => {
    if (!isRecord(link)) return []
    const slug = String(link['slug'] ?? '')
    return destinationsOf(link)
      .filter(leavesThisSite)
      .map((to) => ({
        message: `Link '${slug}': destination '${to}' is written as a path but a browser sends it to another site. Write the address as https://… if a hand-off is intended. It will be refused from the next release.`,
      }))
  })
}
