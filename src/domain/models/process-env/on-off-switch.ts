/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One reader for the instance's on/off switches (`SOVRIUM_API_KEYS`,
 * `SOVRIUM_FORM_FILE_UPLOADS`): unset or empty is `on`, `on` and `off` are
 * read in any letter case, and any other value refuses to start, naming the
 * variable and the value. Pure: the value is a parameter.
 */

/** A switch read: its position, or why the value refuses to start. */
export type OnOffReading =
  { readonly ok: true; readonly on: boolean } | { readonly ok: false; readonly refusal: string }

/** Read the switch `variable` from its raw value. */
export const readOnOffSwitch = (variable: string, raw: string | undefined): OnOffReading => {
  const value = (raw ?? '').trim().toLowerCase()
  if (value === '' || value === 'on') return { ok: true, on: true }
  if (value === 'off') return { ok: true, on: false }
  return {
    ok: false,
    refusal: `${variable}: "${(raw ?? '').trim()}" is not accepted; write on or off, or unset it.`,
  }
}
