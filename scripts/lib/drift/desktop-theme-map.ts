/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Rule 6 of `Design Token Drift` (`scripts/drift/check-design-tokens.ts`): the
 * desktop shell's `@theme inline` map (ADR-092 A2) against the engine's colour
 * registrations and the shell's own tokens. Pure; the check reads the files.
 */

/** The shell's tokens, named in a finding when the map points past them. */
const DESKTOP_TOKENS_FILE = 'desktop/src/tokens.generated.css'

/** Repo-relative path of the desktop shell's `@theme inline` map (rule 6). */
export const DESKTOP_THEME_PATH = 'desktop/src/theme.generated.css'

/** Every `--color-<utility>: var(--<target>)` registration, `--sv-*` targets included. Pure. */
export const extractColorRegistrations = (css: string): ReadonlyMap<string, string> => {
  const out = new Map<string, string>()
  for (const match of css.matchAll(/--color-([a-z0-9-]+)\s*:\s*var\(--([a-z0-9-]+)\)\s*;/g)) {
    const [, utility, target] = match
    if (utility && target) out.set(utility, target)
  }
  return out
}

/**
 * Rule 6: the desktop theme map against the engine's registrations and the
 * desktop tokens. Returns the findings and how many registrations agreed. Pure.
 */
export const compareDesktopTheme = (
  engineRegistrations: string,
  desktopTheme: string,
  desktopTokens: string
): { readonly errors: readonly string[]; readonly compared: number } => {
  const errors: string[] = []
  if (!/^@theme inline \{/m.test(desktopTheme)) {
    errors.push(`${DESKTOP_THEME_PATH} carries no \`@theme inline\` block.`)
  }
  const engine = extractColorRegistrations(engineRegistrations)
  const desktop = extractColorRegistrations(desktopTheme)
  const declared = new Set(
    [...desktopTokens.matchAll(/(?:^|[\s;{])--([a-z0-9-]+)\s*:/g)].flatMap(([, name]) =>
      name === undefined ? [] : [name]
    )
  )
  let compared = 0
  for (const [utility, target] of engine) {
    const mine = desktop.get(utility)
    if (mine === undefined) {
      errors.push(`${DESKTOP_THEME_PATH} drops \`--color-${utility}\`, which the engine registers.`)
    } else if (mine !== target) {
      errors.push(
        `${DESKTOP_THEME_PATH} registers \`--color-${utility}\` onto \`var(--${mine})\`; the engine ` +
          `registers it onto \`var(--${target})\`. A shared recipe would paint two colours.`
      )
    } else compared++
  }
  for (const [utility, target] of desktop) {
    if (!engine.has(utility)) {
      errors.push(
        `${DESKTOP_THEME_PATH} registers \`--color-${utility}\`, which the engine does not.`
      )
    }
    if (!declared.has(target)) {
      errors.push(
        `${DESKTOP_THEME_PATH} maps \`--color-${utility}\` onto \`var(--${target})\`, which ` +
          `${DESKTOP_TOKENS_FILE} never declares: the utility would paint nothing.`
      )
    }
  }
  return { errors, compared }
}
