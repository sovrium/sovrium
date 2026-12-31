/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Probe rows for removals under `design` and in the token vocabulary, plus the
 * guide rows that are not refusals at all (see {@link NOT_A_REFUSAL}).
 */

import { REPURPOSED, SHADCN_RENAMES } from './pages'
import type { Probe, ProbeEntry } from './shapes'

const renamedDesignComponent = (from: string, to: string): Probe => ({
  place: 'app',
  valid: { design: { components: { [to]: { parts: { root: 'my-4' } } } } },
  refused: { design: { components: { [from]: { parts: { root: 'my-4' } } } } },
})

/**
 * The sixteen `--sv-*` aliases of shadcn's colour variables, removed in 0.39
 * (ADR-045), old → new. Restated rather than imported for the same reason as
 * {@link SHADCN_RENAMES}. Only a `swatch` (or a contrast `badge`) NAMES a token
 * as a string, so that is the one place a retired spelling is refused; a
 * stylesheet or an arbitrary-value class reading one simply draws nothing.
 */
const RETIRED_SV_ALIASES: readonly (readonly [string, string])[] = [
  ['--sv-bg', '--background'],
  ['--sv-fg', '--foreground'],
  ['--sv-bg-raised', '--card'],
  ['--sv-bg-overlay', '--popover'],
  ['--sv-primary', '--primary'],
  ['--sv-primary-fg', '--primary-foreground'],
  ['--sv-bg-subtle', '--muted'],
  ['--sv-fg-muted', '--muted-foreground'],
  ['--sv-error-solid', '--destructive'],
  ['--sv-border', '--border'],
  ['--sv-focus-ring', '--ring'],
]
const swatch = (from: string, to: string): Probe => ({
  valid: { type: 'swatch', token: to },
  refused: { type: 'swatch', token: from },
})

/**
 * A guide row that is NOT a refusal, so it has no probe — only an entry, which
 * keeps the row-to-probe pairing total. Two kinds qualify, and the guide says
 * so in the section's own words: a utility class (`sovrium validate` cannot tell
 * an engine token from a class of the author's own, so an old spelling draws
 * nothing rather than failing), and a default that changed with no key removed
 * (the row names the key to ADD). Part Vocabulary is what refuses an old
 * utility spelling, inside this repository.
 */
const NOT_A_REFUSAL: readonly Probe[] = []

export const DESIGN_PROBES: readonly ProbeEntry[] = [
  [
    '`design.components.<one of the seven names above>`',
    // `command` (ex-`command-palette`) takes no `design.components` entry under
    // either name: it renders no server markup to attach a class to. `drawer` and
    // `calendar` are styleable component names again (the repurposed bottom
    // drawer and day grid), so their entries validate and are not probed.
    SHADCN_RENAMES.filter(([from, to]) => to !== 'command' && !REPURPOSED.has(from)).map(
      ([from, to]) => renamedDesignComponent(from, to)
    ),
  ],
  [
    '`accentBudget` on a `design.zones[]` entry',
    [
      {
        place: 'app',
        valid: { design: { zones: [{ pattern: '/', zone: 'site' }] } },
        refused: { design: { zones: [{ pattern: '/', zone: 'site', accentBudget: 'public' }] } },
      },
    ],
  ],
  // 0.38 → 0.39: the `--sv-*` alias layer (ADR-045).
  ...RETIRED_SV_ALIASES.map(([from, to]): ProbeEntry => [`\`${from}\``, [swatch(from, to)]]),
  [
    '`--sv-chart-1` to `--sv-chart-5`',
    // The ends of the range only: the gate requires a refusal to cite a name the
    // row's right cell spells out, and that cell spells `--chart-1` and `--chart-5`.
    [1, 5].map((slot) => swatch(`--sv-chart-${slot}`, `--chart-${slot}`)),
  ],
  ...[
    '`text-foreground-muted`',
    '`bg-background-raised`',
    '`bg-background-subtle`',
    '`bg-background-overlay`',
    '`ring-focus-ring` and `border-focus-ring`',
    '`text-primary-fg`',
    '`bg-error-solid`',
    '`design.colorScheme` left out, on an app meant to stay light',
    '`design.codeBlock` left out, on an app that wants dark code blocks everywhere',
  ].map((row): ProbeEntry => [row, NOT_A_REFUSAL]),
  // 0.40 → 0.41: the code-block theme key, deprecated and inert in 0.40 (ADR-039).
  [
    '`design.codeBlock` (with its `theme` and `darkTheme`)',
    [{ theme: 'github-dark' }, { darkTheme: 'github-dark' }].map((codeBlock): Probe => ({
      place: 'app',
      valid: { design: { colorScheme: 'system' } },
      refused: { design: { colorScheme: 'system', codeBlock } },
    })),
  ],
]
