/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The catalogue of optional resources `sovrium add` installs: tools that help
 * some projects and are installed into none by default.
 *
 * Data, read through the CLI only (`sovrium add --list --json`): where this file
 * lives is not a contract. Every row is pinned the way a dependency is. An
 * `mcp` row names an exact package version, never `@latest` or a range; a
 * `skill` row names one release archive and its sha256, checked before a byte
 * is written. Nothing here ships inside the binary but the address: each
 * install fetches from its publisher, and prints the licence.
 *
 * A pin moves like a dependency bump, by hand, after reading the publisher's
 * licence at the new version again: a release can change its licence (one of
 * the servers below did, the version after the one pinned).
 */

/** What `.mcp.json` receives for an `mcp` resource: the server entry, verbatim. */
export interface McpServerEntry {
  readonly command: string
  readonly args: readonly string[]
}

/** The two skills folders a skill is written into, the open one and Claude Code's. */
export const SKILL_DESTINATIONS = ['.agents/skills', '.claude/skills'] as const

/** One of {@link SKILL_DESTINATIONS}. */
export type SkillDestination = (typeof SKILL_DESTINATIONS)[number]

/** How a `skill` resource is installed: one pinned archive, and where in it the skill sits. */
export interface SkillInstall {
  /** An `https` archive pinned to one release (a zip). */
  readonly url: string
  /** The archive's sha256, lowercase hex: a mismatch writes nothing. */
  readonly sha256: string
  /** The skill folder written under each destination. */
  readonly folder: string
  /** For each destination, the folder inside the archive whose files it receives. */
  readonly sources: Readonly<Record<SkillDestination, string>>
  /** When set, only these files (relative to the source folder) are taken. */
  readonly files?: readonly string[]
}

interface ResourceBase {
  readonly id: string
  readonly name: string
  /** One plain sentence saying when the resource helps, at most 160 characters. */
  readonly reason: string
  /** An SPDX licence id, read from the publisher's own licence file at the pinned version. */
  readonly licence: string
  readonly homepage: string
  readonly publisher: string
  /** What must already be on the machine for it to run; empty when nothing. */
  readonly requires: readonly string[]
}

/** A resource merged into `.mcp.json` under its id. */
export interface McpResource extends ResourceBase {
  readonly kind: 'mcp'
  readonly install: { readonly server: McpServerEntry }
}

/** A resource downloaded into both skills folders. */
export interface SkillResource extends ResourceBase {
  readonly kind: 'skill'
  readonly install: SkillInstall
}

/** One row of the catalogue. */
export type OptionalResource = McpResource | SkillResource

/**
 * The rows, in the order a person reads them: what the app looks like, how it
 * reads, then the browsers the AI can drive.
 *
 * Each pin was verified against its publisher's own source: the release
 * asset digest GitHub publishes for Impeccable, the tag archive of Humanizer
 * (downloaded twice, same bytes), the npm registry integrity and the LICENSE
 * file inside each package tarball.
 */
export const OPTIONAL_RESOURCES: readonly OptionalResource[] = [
  {
    id: 'impeccable',
    name: 'Impeccable',
    kind: 'skill',
    reason:
      "Critiques and polishes the app's pages: layout, type, colour and motion, kept to a design brief the AI writes once.",
    licence: 'Apache-2.0',
    homepage: 'https://impeccable.style',
    publisher: 'Paul Bakaus',
    requires: [],
    install: {
      url: 'https://github.com/pbakaus/impeccable/releases/download/skill-v4.13.19/universal.zip',
      sha256: '8afbdd80de4f09c11b2ae33916e5dc779463c0a9bd4f0df7e91400386cfb8566',
      folder: 'impeccable',
      sources: {
        '.agents/skills': '.agents/skills/impeccable',
        '.claude/skills': '.claude/skills/impeccable',
      },
    },
  },
  {
    id: 'humanizer',
    name: 'Humanizer',
    kind: 'skill',
    reason:
      "Rewrites the app's copy so it reads like a person wrote it, without the stock phrases of machine-written text.",
    licence: 'MIT',
    homepage: 'https://github.com/blader/humanizer',
    publisher: 'Siqi Chen',
    requires: [],
    install: {
      url: 'https://github.com/blader/humanizer/archive/refs/tags/v5.0.0.zip',
      sha256: '50af886ec85787592bd95457c01d4038471a2c8984692aa07f0408649bc677e6',
      folder: 'humanizer',
      sources: { '.agents/skills': 'humanizer-5.0.0', '.claude/skills': 'humanizer-5.0.0' },
      files: ['SKILL.md', 'LICENSE', 'agents/openai.yaml'],
    },
  },
  {
    id: 'playwright',
    name: 'Playwright MCP',
    kind: 'mcp',
    reason:
      'Lets the AI open the app in a browser, click through its pages and check that a change works.',
    licence: 'Apache-2.0',
    homepage: 'https://github.com/microsoft/playwright-mcp',
    publisher: 'Microsoft',
    requires: ['Node.js 20 or later (npx)'],
    install: { server: { command: 'npx', args: ['@playwright/mcp@0.0.87'] } },
  },
  {
    id: 'chrome-devtools',
    name: 'Chrome DevTools MCP',
    kind: 'mcp',
    reason:
      "Lets the AI read the console, the network requests and the speed of the app in the person's own Chrome.",
    licence: 'Apache-2.0',
    homepage: 'https://github.com/ChromeDevTools/chrome-devtools-mcp',
    publisher: 'Google',
    requires: ['Node.js 20.19 or later (npx)', 'Google Chrome'],
    install: { server: { command: 'npx', args: ['-y', 'chrome-devtools-mcp@1.16.0'] } },
  },
]

/** The row named `id`, or `undefined`. */
export const findResource = (id: string): OptionalResource | undefined =>
  OPTIONAL_RESOURCES.find((resource) => resource.id === id)

/** The edit distance between two short strings (insertions, deletions, substitutions). */
export const editDistance = (left: string, right: string): number => {
  const firstRow = Array.from({ length: right.length + 1 }, (_, index) => index)
  const lastRow = [...left].reduce<readonly number[]>(
    (previous, leftChar, leftIndex) =>
      [...right].reduce<readonly number[]>(
        (row, rightChar, rightIndex) => [
          ...row,
          Math.min(
            (previous[rightIndex + 1] ?? 0) + 1,
            (row[rightIndex] ?? 0) + 1,
            (previous[rightIndex] ?? 0) + (leftChar === rightChar ? 0 : 1)
          ),
        ],
        [leftIndex + 1]
      ),
    firstRow
  )
  return lastRow[right.length] ?? 0
}

/**
 * The id closest to a mistyped name, or `undefined` when none is close: at
 * most a third of the longer word changed, so "playwrite" finds playwright and
 * "brevo" finds nothing.
 */
export const closestResourceId = (name: string): string | undefined => {
  const ranked = OPTIONAL_RESOURCES.map((resource) => ({
    id: resource.id,
    distance: editDistance(name.toLowerCase(), resource.id),
    limit: Math.max(1, Math.floor(Math.max(name.length, resource.id.length) / 3)),
  }))
    .filter((candidate) => candidate.distance <= candidate.limit)
    .toSorted((left, right) => left.distance - right.distance)
  return ranked[0]?.id
}
