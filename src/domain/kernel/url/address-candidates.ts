/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two readings every pass filling an address attribute shares, on the
 * server (`render/resolve/author-markup-fill.ts`) and in the browser (the
 * record drawer's slot): where an address really begins, and how a candidate
 * list (`srcset`) is held one candidate at a time.
 *
 * A value a visitor or a record BEGINS chooses the address's scheme, so the
 * passes hold it to `toSafeAssetUrl`; "begins" is read the way the URL parser
 * reads it, after the spaces and controls it strips from the front. Feature
 * free: no token grammar, no check of its own; the caller brings both.
 */

/** `value` without what the URL parser strips from its front: spaces and C0 controls. */
export const withoutParserLead = (value: string): string =>
  value !== '' && value.charCodeAt(0) <= 0x20 ? withoutParserLead(value.slice(1)) : value

/**
 * A candidate list (`srcset`): each candidate's address answered by `hold`, its
 * width or density descriptor by `keep`, a candidate `hold` refuses left out.
 * `undefined` when none is left.
 */
export const heldCandidates = (
  value: string,
  hold: (address: string) => string | undefined,
  keep: (descriptor: string) => string
): string | undefined => {
  const candidates = value
    .split(',')
    .map((candidate) => candidate.trim())
    .filter((candidate) => candidate !== '')
    .flatMap((candidate) => {
      const [address = '', ...descriptors] = candidate.split(/\s+/)
      const held = hold(address)
      return held === undefined ? [] : [[held, ...descriptors.map(keep)].join(' ')]
    })
  return candidates.length === 0 ? undefined : candidates.join(', ')
}
