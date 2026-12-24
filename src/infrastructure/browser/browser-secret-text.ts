/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Hide every remembered secret in a text about the page ([internal ref] D6): each
 * place the text shows one reads `***`, and the rest of the text stays as it is.
 *
 * A secret is found as a screenshot's covers find it (`browser-page-covers-runtime.ts`):
 * both sides in Unicode form NFC, every whitespace and zero-width character
 * ignored, the case kept, and never a value shorter than three characters
 * once so flattened. Its address forms are found too, so an address carrying
 * it is hidden as well: percent-encoded (`%20` or `+` for a space), as a
 * browser spells it in a query (`'` as `%27`), and as a form or
 * `URLSearchParams` writes it (`!'()~` encoded too).
 *
 * The same source runs on both sides: the outline page script receives it as
 * its own text, and the engine calls it over what it tells a model about the
 * page. It therefore references NOTHING outside its own body.
 */

/** `text` with each place it shows one of `secrets` read `***`; the same string when it shows none. */
export function hideSecretsIn(text: string, secrets: readonly string[]): string {
  if (text === '' || secrets.length === 0) return text
  // The one list of ignored characters, as the covers and the engine's memory of secrets have it.
  const invisible = /[\s\u200B-\u200D\uFEFF]/
  const flatten = (s: string): string =>
    s.normalize('NFC').replace(new RegExp(invisible.source, 'g'), '')
  /** Each secret as it is sought: flattened, as typed and in its address forms. */
  const sought = new Set(
    secrets
      .flatMap((secret) => {
        const encoded = encodeURIComponent(secret)
        const form = new URLSearchParams([['', secret]]).toString().slice(1)
        return [secret, encoded, encoded.replace(/%20/g, '+'), encoded.replace(/'/g, '%27'), form]
      })
      .map(flatten)
      .filter((flat) => flat.length >= 3)
  )
  const source = text.normalize('NFC')
  const units = source.split('')
  // Where each character of `source` that is not ignored sits in it.
  const at = units.flatMap((char, i) => (invisible.test(char) ? [] : [i]))
  const flatText = at.map((i) => units[i]).join('')
  const hidden = new Uint8Array(source.length)
  /** Mark, in `hidden`, every place `flat` shows in the text. */
  const markAll = (flat: string): void => {
    for (let k = flatText.indexOf(flat); k !== -1; k = flatText.indexOf(flat, k + 1)) {
      hidden.fill(1, at[k] as number, (at[k + flat.length - 1] as number) + 1)
    }
  }
  sought.forEach(markAll)
  if (!hidden.includes(1)) return text
  return units
    .map((char, i) => {
      if (hidden[i] === 0) return char
      return i === 0 || hidden[i - 1] === 0 ? '***' : ''
    })
    .join('')
}
