/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The name to print for an app: its `displayName` when declared, else its
 * `name` exactly as declared.
 *
 * The fallback is the slug VERBATIM — not title-cased, not de-scoped — because
 * the surfaces that move onto this helper print `name` verbatim today (the
 * default home page heading, its `<title>`), and an app that declares no
 * display name must render byte-for-byte as it did. Title-casing stays the
 * business of `$app.label`, which already did it before this key existed.
 */
export const displayNameOf = (app: {
  readonly name: string
  readonly displayName?: string | undefined
}): string => app.displayName ?? app.name

/**
 * The characters that make a name display as something other than what it is:
 * the C0 and C1 controls, DEL, and the Unicode bidirectional controls (the
 * Arabic letter mark, the left-to-right and right-to-left marks, the
 * embeddings, overrides and isolates).
 */
// eslint-disable-next-line no-control-regex -- the control characters are exactly what this removes
const DISPLAY_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/** `text` without any character that changes how it displays (see {@link DISPLAY_CONTROLS}). */
export const withoutDisplayControls = (text: string): string => text.replace(DISPLAY_CONTROLS, '')

/**
 * The display name an email carries, as its sender name and in its subject:
 * {@link displayNameOf} with every display control removed, so a name never
 * reads as something else in a mailbox.
 */
export const mailDisplayNameOf = (app: {
  readonly name: string
  readonly displayName?: string | undefined
}): string => withoutDisplayControls(displayNameOf(app))

/**
 * {@link mailDisplayNameOf} where the app may be unknown (a bare engine, a
 * caller holding no config): undefined then, so the caller keeps its own fallback.
 */
export const knownMailDisplayNameOf = (
  app: { readonly name?: string; readonly displayName?: string | undefined } | undefined
): string | undefined => {
  const name = app?.displayName ?? app?.name
  return name === undefined ? undefined : withoutDisplayControls(name)
}

/**
 * The monogram that stands for an app with no logo: the first letter of the
 * first and of the last word of its display name, uppercased — one letter for
 * a one-word name. Words split on spaces, `-` and `_`, so a slug fallback
 * (`acme-crm`) reads `AC` as its title-cased label does.
 */
export const monogramOf = (displayName: string): string => {
  const words = displayName.split(/[\s_-]+/).filter((word) => word.length > 0)
  const first = words[0]
  const last = words.length > 1 ? words.at(-1) : undefined
  return [first, last]
    .map((word) => (word === undefined ? '' : (Array.from(word)[0] ?? '')))
    .join('')
    .toUpperCase()
}
