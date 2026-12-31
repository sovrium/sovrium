/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * FEATURES.md Parser
 *
 * Parses the product contract (docs/user-stories/FEATURES.md) into structured data.
 *
 * Table format:
 *   | Feature | Description | Phase | Priority | Status | Progress |
 *
 * Also parses structured dependency comments:
 *   <!-- priority:depends_on US-FOO, US-BAR -->
 */

/**
 * A single feature entry parsed from FEATURES.md
 */
export interface FeatureEntry {
  /** User story ID, e.g. "US-AUTH-EMAIL-PASSWORD-AUTH" */
  readonly usId: string
  /** Feature name from the first column */
  readonly feature: string
  /** Description from the second column */
  readonly description: string
  /** Phase number (0-3) */
  readonly phase: number
  /** Priority number (lower = higher priority), undefined if not yet assigned */
  readonly priority: number | undefined
  /** Status: "Covered", "Specified", or "Planned" */
  readonly status: string
  /** Progress string like "5/12", undefined if not yet computed */
  readonly progress: string | undefined
  /** Line number in FEATURES.md (1-indexed) */
  readonly line: number
  /** Domain section this entry belongs to (e.g. "Authentication", "Tables") */
  readonly domain: string
}

/**
 * Parsed dependency declaration from a domain section
 */
export interface DependencyDeclaration {
  /** Domain section where the dependency is declared */
  readonly domain: string
  /** US-IDs that features in this domain depend on */
  readonly dependsOn: readonly string[]
  /** Line number of the dependency comment */
  readonly line: number
}

/**
 * Result of parsing FEATURES.md
 */
export interface ParsedFeatures {
  readonly entries: readonly FeatureEntry[]
  readonly dependencies: readonly DependencyDeclaration[]
}

/**
 * A feature table row, resolved to the seven fields `parseFeaturesMd` reads:
 *   `| Feature | Description | Phase | Priority | Status | Progress |`
 * The trailing `|` is optional, and Status carries an optional `(US-ID)`.
 */
export interface FeatureTableRow {
  readonly feature: string
  readonly description: string
  readonly phaseStr: string
  readonly priorityStr: string
  readonly status: string
  readonly usId: string
  readonly progressStr: string
}

const PHASE_CELL = /^\s*(\d)\s*$/
const PRIORITY_CELL = /^\s*(\d+|-)\s*$/
const STATUS_CELL = /^\s*(Covered|Specified|Planned)\s*\(?(US-[A-Z0-9-]+)?\)?\s*$/

/**
 * Parse one FEATURES.md feature table row, or return `null`.
 *
 * Accepts a line opening with
 * `|`, six cells, and an optional closing `|` followed only by whitespace.
 * Feature and Description must be non-empty; Phase is one digit; Priority is
 * digits or `-`; Progress may be empty.
 *
 * WHY THIS IS NOT A REGEX — the same reason as `parseFeaturesStatusRow` in
 * `check-progress.ts`. Interleaving `\s*` with `[^|]+?` lets both classes claim
 * the same space, so a whitespace-padded cell splits O(width^2) ways and
 * adjacent cells multiply. `^`-anchoring caps the number of START positions at
 * one but does nothing about that internal ambiguity: on one
 * spacer row of `docs/user-stories/FEATURES.md` such a pattern takes SECONDS, and
 * that file holds many. Splitting on `|`
 * first makes the cost linear in the line length.
 */
export function parseFeatureTableRow(line: string): FeatureTableRow | null {
  // `^\|` — the line must OPEN with a pipe, so cell 0 is the empty string.
  const cells = line.split('|')
  if (cells.length < 7 || cells[0] !== '') return null

  const feature = cells[1] ?? ''
  const description = cells[2] ?? ''
  // `[^|]+?` demanded at least one character in both.
  if (feature.length === 0 || description.length === 0) return null

  const phase = PHASE_CELL.exec(cells[3] ?? '')
  if (!phase) return null
  const priority = PRIORITY_CELL.exec(cells[4] ?? '')
  if (!priority) return null
  const status = STATUS_CELL.exec(cells[5] ?? '')
  if (!status) return null

  // Tail: `\s*([^|]*?)\s*\|?\s*$`. `[^|]*?` cannot span a pipe, so at most ONE
  // more pipe may follow, and only whitespace may follow that.
  if (cells.length > 8) return null
  if (cells.length === 8 && (cells[7] ?? '').trim() !== '') return null

  return {
    feature: feature.trim(),
    description: description.trim(),
    phaseStr: phase[1] ?? '0',
    priorityStr: (priority[1] ?? '').trim(),
    status: (status[1] ?? '').trim(),
    usId: (status[2] ?? '').trim(),
    progressStr: (cells[6] ?? '').trim(),
  }
}

/**
 * Regex to match structured dependency HTML comments.
 * Format: <!-- priority:depends_on US-FOO, US-BAR, US-BAZ -->
 */
const DEPENDENCY_COMMENT_PATTERN =
  /^<!--\s*priority:depends_on\s+(US-[A-Z0-9-]+(?:\s*,\s*US-[A-Z0-9-]+)*)\s*-->$/

/**
 * Regex to match domain section headings.
 * Format: #### N. Domain Name, or #### Na. Domain Name for a lettered
 * sub-domain (`#### 20a. AI Eco Provider Routing`).
 *
 * The letter suffix is load-bearing. A `priority:depends_on` comment applies to
 * EVERY feature of the domain it sits under, so a lettered heading the pattern
 * failed to recognise would fold its rows — and its dependency comment — into the
 * preceding numbered domain. `20a` declares a dependency on `US-AI-CONFIGURATION`
 * and `20b` on `US-AI-ECO-ROUTING`: folded into domain 20, the two would depend
 * on each other, a cycle that stops the priority compiler.
 */
const DOMAIN_HEADING_PATTERN = /^####\s+\d+[a-z]?\.\s+(.+)$/

/**
 * Parse FEATURES.md content into structured feature entries and dependencies.
 *
 * @param content Raw FEATURES.md file content
 * @returns Parsed entries and dependency declarations
 */
export function parseFeaturesMd(content: string): ParsedFeatures {
  const lines = content.split('\n')
  const entries: FeatureEntry[] = []
  const dependencies: DependencyDeclaration[] = []
  let currentDomain = ''

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''

    // Track current domain section
    const domainMatch = line.match(DOMAIN_HEADING_PATTERN)
    if (domainMatch) {
      currentDomain = domainMatch[1]?.trim() ?? ''
      continue
    }

    // Parse dependency comments
    const depMatch = line.match(DEPENDENCY_COMMENT_PATTERN)
    if (depMatch) {
      const rawIds = depMatch[1] ?? ''
      const dependsOn = rawIds
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id.startsWith('US-'))
      if (dependsOn.length > 0) {
        dependencies.push({
          domain: currentDomain,
          dependsOn,
          line: i + 1,
        })
      }
      continue
    }

    // Parse table rows. See parseFeatureTableRow for why this is not a regex.
    const row = parseFeatureTableRow(line)
    if (!row) continue

    const { feature, description, phaseStr, status, usId } = row
    // The regex captured these two through `?.trim()` on optional groups, so an
    // absent cell read as undefined rather than ''. Both downstream reads below
    // branch on falsiness, but keep the distinction rather than quietly widening.
    const priorityStr = row.priorityStr === '' ? undefined : row.priorityStr
    const progressStr = row.progressStr === '' ? undefined : row.progressStr

    // Skip category headers (bold text, no US-ID)
    if (!usId) continue

    // Skip table header separator rows
    if (feature.startsWith('---') || feature.startsWith('--')) continue

    entries.push({
      usId,
      feature,
      description,
      phase: parseInt(phaseStr, 10),
      priority: priorityStr && priorityStr !== '-' ? parseInt(priorityStr, 10) : undefined,
      status,
      progress: progressStr || undefined,
      line: i + 1,
      domain: currentDomain,
    })
  }

  return { entries, dependencies }
}

/**
 * Update FEATURES.md content by modifying Priority and Progress columns for specific US-IDs.
 *
 * Only updates rows that match a US-ID in the updates map.
 *
 * @param content Original FEATURES.md content
 * @param updates Map of US-ID → { priority, progress } values to update
 * @returns Updated FEATURES.md content
 */
export function updateFeaturesMd(
  content: string,
  updates: ReadonlyMap<string, { readonly priority?: number; readonly progress?: string }>
): string {
  if (updates.size === 0) return content

  const lines = content.split('\n')
  const result: string[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''

    // Try to match a feature table row with a US-ID.
    // See parseFeatureTableRow for why this is not a regex.
    const row = parseFeatureTableRow(line)
    if (!row) {
      result.push(line)
      continue
    }

    const { usId } = row
    if (!usId || !updates.has(usId)) {
      result.push(line)
      continue
    }

    const update = updates.get(usId)!
    const { feature, description, phaseStr, status } = row
    const statusWithId = usId ? `${status} (${usId})` : status

    const priorityVal =
      update.priority !== undefined
        ? String(update.priority)
        : row.priorityStr && row.priorityStr !== '-'
          ? row.priorityStr
          : '-'
    const progressVal = update.progress ?? row.progressStr

    // Rebuild as 6-column row, preserving column alignment
    const newLine = `| ${padEnd(feature, 30)} | ${padEnd(description, 70)} | ${phaseStr}     | ${padEnd(priorityVal, 8)} | ${padEnd(statusWithId, 50)} | ${padEnd(progressVal, 8)} |`
    result.push(newLine)
    continue
  }

  return result.join('\n')
}

/**
 * Get all unique US-IDs from parsed features.
 * @public
 */
export function getAllUsIds(parsed: ParsedFeatures): readonly string[] {
  return parsed.entries.map((e) => e.usId)
}

/**
 * Get entries grouped by domain.
 * @public
 */
export function getEntriesByDomain(
  parsed: ParsedFeatures
): ReadonlyMap<string, readonly FeatureEntry[]> {
  const map = new Map<string, FeatureEntry[]>()
  for (const entry of parsed.entries) {
    const existing = map.get(entry.domain)
    if (existing) {
      existing.push(entry)
    } else {
      map.set(entry.domain, [entry])
    }
  }
  return map
}

/** Pad string to minimum width (right-padded with spaces) */
function padEnd(str: string, width: number): string {
  return str.length >= width ? str : str + ' '.repeat(width - str.length)
}
