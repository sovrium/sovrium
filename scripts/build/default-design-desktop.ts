/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The desktop shell's `@theme inline` map ([internal ref] A2), the sixth derivation of
 * `generate-default-design.ts`, which renders the lines and writes the file.
 *
 * `inline` because the shell's values are literals already
 * (`desktop/src/tokens.generated.css`) and nothing at run time re-points them:
 * a utility that inlines `var(--primary)` is the whole chain. The registrations
 * are the engine's own, from the same source, so `bg-primary` in a recipe the
 * shell compiles from `src/presentation/design/` paints what it paints in the
 * engine. `desktop/src/engine-ui.css` imports the file after the tokens.
 */

export interface DesktopThemeInput {
  /** Where the design source lives, for the banner. */
  readonly sourcePath: string
  /** The engine's `--color-*` registrations, one declaration per line. */
  readonly colourLines: readonly string[]
  /** The engine's non-colour `@theme` scales, one declaration per line. */
  readonly scaleLines: readonly string[]
}

/** The file's text, before formatting. Pure. */
export const desktopThemeCss = ({
  sourcePath,
  colourLines,
  scaleLines,
}: DesktopThemeInput): string => `/*
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 *
 * The desktop shell's Tailwind theme map — token to utility.
 *
 * AUTO-GENERATED from \`${sourcePath}\` — DO NOT EDIT.
 * Regenerate: \`bun run build:default-design\`
 *
 * The same registrations the engine's token layer carries, so a recipe the
 * shell compiles from the engine's source (ADR-092 A2) resolves each utility
 * to the variable \`tokens.generated.css\` declares. Imported by
 * \`engine-ui.css\`, never by hand.
 */

@theme inline {
${colourLines.join('\n')}

${scaleLines.join('\n')}
}
`
