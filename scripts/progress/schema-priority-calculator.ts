/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Spec ID Priority Calculator
 *
 * Calculates priority for TDD automation queue. Processes specs file-by-file,
 * following FEATURES.md US-ID priority order, with regressions last per file.
 *
 * Selection workflow:
 * 1. Take the next priority feature (from FEATURES.md)
 * 2. Select the next .spec.ts file by US-ID priority order
 * 3. In this spec file, process ALL numbered spec tests first, regressions last
 * 4. Continue to the next US-ID / next .spec file
 *
 * Priority formula:
 *   featureBucket * 100_000_000    (group by US-ID / feature — cached per file)
 *   + fileHash * 10_000            (group by file within a feature)
 *   + withinFileOffset             (line number, or 5000 + line for regressions)
 *
 * The generated config is produced by `bun run progress --update-stories` which:
 * - Parses FEATURES.md dependency graph
 * - Builds spec-to-US-ID mapping from user story AC tables
 * - Assigns priority numbers respecting dependency order and phases
 *
 * Fallback (when generated config is empty or spec unmapped):
 * - Domain base priorities: APP(0) → MIG(1M) → STATIC(2M) → API(3M) → ADMIN(4M)
 * - Within domain: alphabetical by feature path segments
 */

// Import generated config (may be empty on first run)
let FEATURE_PRIORITIES: Record<string, number> = {}
let SPEC_PREFIX_TO_US_ID: Record<string, string> = {}

try {
  // Dynamic import to avoid build errors when generated file doesn't exist yet
  const config = await import('./feature-priorities.generated')
  FEATURE_PRIORITIES = config.FEATURE_PRIORITIES ?? {}
  SPEC_PREFIX_TO_US_ID = config.SPEC_PREFIX_TO_US_ID ?? {}
} catch {
  // Generated file doesn't exist yet — fallback mode will be used
}

/**
 * Spec domain type
 */
type SpecDomain = 'app' | 'migrations' | 'static' | 'api' | 'admin'

/**
 * Domain base priorities for fallback mode (in millions to separate domains completely)
 */
const DOMAIN_BASE_PRIORITIES: Record<SpecDomain, number> = {
  app: 0,
  migrations: 1_000_000,
  static: 2_000_000,
  api: 3_000_000,
  admin: 4_000_000,
}

/**
 * Legacy custom priority mappings (used in fallback mode only)
 */
const API_FEATURE_PRIORITIES: Record<string, number> = {
  health: 0,
  tables: 60_000,
  activity: 120_000,
  auth: 180_000,
  security: 240_000,
}

const APP_PAGES_FEATURE_PRIORITIES: Record<string, number> = {
  access: 0,
  auth: 1000,
  data: 2000,
  crud: 3000,
  interactive: 4000,
  datatable: 5000,
}

/**
 * Detect spec domain from spec ID prefix
 */
function getSpecDomain(specId: string): SpecDomain {
  const prefix = specId.split('-')[0]?.toUpperCase()
  if (prefix === 'APP') return 'app'
  if (prefix === 'MIG' || prefix === 'MIGRATION') return 'migrations'
  if (prefix === 'STATIC') return 'static'
  if (prefix === 'API') return 'api'
  if (prefix === 'ADMIN') return 'admin'
  return 'app'
}

/**
 * Get feature path from spec ID
 *
 * Examples:
 * - APP-VERSION-001 → app/version
 * - APP-VERSION-REGRESSION → app/version
 * - APP-THEME-COLORS-001 → app/theme/colors
 * - MIG-ERROR-001 → mig/error
 */
export function getFeaturePathFromSpecId(specId: string): string {
  const parts = specId.split('-')
  const lastPart = parts[parts.length - 1] || ''

  const isRegressionOnly = lastPart.toUpperCase() === 'REGRESSION'
  const secondToLastPart = parts.length >= 2 ? parts[parts.length - 2] : undefined
  const isRegressionWithNumber =
    secondToLastPart !== undefined &&
    secondToLastPart.toUpperCase() === 'REGRESSION' &&
    /^\d+$/.test(lastPart)

  let pathParts: string[]
  if (isRegressionWithNumber) {
    pathParts = parts.slice(0, -2)
  } else if (isRegressionOnly) {
    pathParts = parts.slice(0, -1)
  } else if (/^\d+$/.test(lastPart)) {
    pathParts = parts.slice(0, -1)
  } else {
    pathParts = parts
  }

  return pathParts.join('/').toLowerCase()
}

/**
 * Extract the spec prefix from a spec ID (everything before the test number/REGRESSION).
 *
 * Examples:
 * - APP-AUTH-STRATEGIES-001 → APP-AUTH-STRATEGIES
 * - APP-PAGES-ACCESS-REGRESSION → APP-PAGES-ACCESS
 * - API-HEALTH-001 → API-HEALTH
 */
export function getSpecPrefix(specId: string): string {
  const parts = specId.split('-')
  const lastPart = parts[parts.length - 1] || ''

  const isRegressionOnly = lastPart.toUpperCase() === 'REGRESSION'
  const secondToLastPart = parts.length >= 2 ? parts[parts.length - 2] : undefined
  const isRegressionWithNumber =
    secondToLastPart !== undefined &&
    secondToLastPart.toUpperCase() === 'REGRESSION' &&
    /^\d+$/.test(lastPart)

  if (isRegressionWithNumber) {
    return parts.slice(0, -2).join('-')
  } else if (isRegressionOnly) {
    return parts.slice(0, -1).join('-')
  } else if (/^\d+$/.test(lastPart)) {
    return parts.slice(0, -1).join('-')
  }
  return specId
}

/**
 * Map a spec ID to a FEATURES.md US-ID using the generated SPEC_PREFIX_TO_US_ID config.
 *
 * Tries progressively shorter prefixes for compound spec IDs.
 * Example: APP-PAGES-DATA-BINDING-001
 *   Try: APP-PAGES-DATA-BINDING → APP-PAGES-DATA → APP-PAGES → APP
 *
 * @returns Matching US-ID or undefined if no match found
 */
export function mapSpecIdToUsId(specId: string): string | undefined {
  if (Object.keys(SPEC_PREFIX_TO_US_ID).length === 0) return undefined

  const prefix = getSpecPrefix(specId)

  // Direct lookup first
  if (prefix in SPEC_PREFIX_TO_US_ID) {
    return SPEC_PREFIX_TO_US_ID[prefix]
  }

  // Try progressively shorter prefixes (strip last segment)
  const parts = prefix.split('-')
  for (let len = parts.length - 1; len >= 2; len--) {
    const shorter = parts.slice(0, len).join('-')
    if (shorter in SPEC_PREFIX_TO_US_ID) {
      return SPEC_PREFIX_TO_US_ID[shorter]
    }
  }

  return undefined
}

/**
 * Calculate alphabetical index for a feature name (0-25 based on first letter)
 */
function getAlphabeticalIndex(name: string): number {
  const normalized = name.toLowerCase()
  const charCode = normalized.charCodeAt(0)
  if (charCode >= 97 && charCode <= 122) {
    return charCode - 97
  }
  return 0
}

/**
 * Calculate priority for a feature path (FALLBACK mode - alphabetical ordering)
 *
 * Used when the generated config doesn't have a mapping for this spec ID.
 */
function calculateFeaturePriorityFallback(featurePath: string): number {
  const pathParts = featurePath.split('/')
  let priority = 0

  // API domain custom ordering
  const isApiDomain = pathParts[0] === 'api'
  const apiFeature = pathParts[1]

  if (isApiDomain && apiFeature && apiFeature in API_FEATURE_PRIORITIES) {
    priority = API_FEATURE_PRIORITIES[apiFeature]!
    const multipliers: number[] = [1000, 100, 1100, 40]
    for (let i = 2; i < pathParts.length && i <= 5; i++) {
      const part = pathParts[i] || ''
      priority += getAlphabeticalIndex(part) * (multipliers[i - 2] ?? 1)
    }
    return priority
  }

  // APP/pages custom ordering
  const isAppDomain = pathParts[0] === 'app'
  const appFeature = pathParts[1]
  const pageSubFeature = pathParts[2]

  if (
    isAppDomain &&
    appFeature === 'pages' &&
    pageSubFeature &&
    pageSubFeature in APP_PAGES_FEATURE_PRIORITIES
  ) {
    priority = getAlphabeticalIndex(appFeature) * 30_000
    priority += APP_PAGES_FEATURE_PRIORITIES[pageSubFeature]!
    const multipliers: number[] = [100, 1100, 40]
    for (let i = 3; i < pathParts.length && i <= 5; i++) {
      const part = pathParts[i] || ''
      priority += getAlphabeticalIndex(part) * (multipliers[i - 3] ?? 1)
    }
    return priority
  }

  // Standard alphabetical ordering
  const multipliers = [30_000, 1000, 100, 1100, 40]
  for (let i = 1; i < pathParts.length && i <= 5; i++) {
    const part = pathParts[i] || ''
    priority += getAlphabeticalIndex(part) * (multipliers[i - 1] || 1)
  }

  return priority
}

/**
 * Check if a spec ID is a regression test.
 */
function isRegressionSpec(specId: string): boolean {
  const parts = specId.split('-')
  const lastPart = parts[parts.length - 1] || ''
  const secondToLastPart = parts.length >= 2 ? parts[parts.length - 2] : undefined

  return (
    lastPart.toUpperCase() === 'REGRESSION' ||
    (secondToLastPart !== undefined &&
      secondToLastPart.toUpperCase() === 'REGRESSION' &&
      /^\d+$/.test(lastPart))
  )
}

/**
 * Compute a stable numeric index from a file path.
 *
 * Uses a simple string hash to produce a deterministic number for any file path.
 * The result is modulo 9999 to fit within the file index slot (0–9999).
 */
function getFileIndex(filePath: string): number {
  let hash = 0
  for (let i = 0; i < filePath.length; i++) {
    const char = filePath.charCodeAt(i)
    hash = ((hash << 5) - hash + char) | 0 // hash * 31 + char, force 32-bit int
  }
  // Ensure positive, fit in 0–9999 range
  return ((hash % 9999) + 9999) % 9999
}

/**
 * File context for priority calculation.
 * Every spec must provide its file and line for proper file-grouped ordering.
 */
export interface SpecFileContext {
  /** Relative file path of the spec file (e.g., "specs/app/storage/s3.spec.ts") */
  readonly file: string
  /** Line number of the test in the file */
  readonly line: number
}

/**
 * Cache for file → feature bucket mapping.
 * Once a file's feature bucket is determined (from the first mapped spec),
 * all subsequent specs in the same file reuse it.
 */
const fileBucketCache = new Map<string, number>()

/**
 * Derive a feature bucket number for a file.
 *
 * Uses the specIdHint to find a FEATURES.md US-ID priority, then caches the result
 * per file so all specs in the same file get the same bucket — even if some specs
 * don't individually map to a US-ID.
 *
 * Returns a number that orders files by feature priority (lower = higher priority).
 */
function getFeatureBucketForFile(filePath: string, specIdHint: string): number {
  // Return cached value if we've already computed this file's bucket
  const cached = fileBucketCache.get(filePath)
  if (cached !== undefined) return cached

  // Try to map the specIdHint to a US-ID
  const usId = mapSpecIdToUsId(specIdHint)
  if (usId && usId in FEATURE_PRIORITIES) {
    const bucket = FEATURE_PRIORITIES[usId]!
    fileBucketCache.set(filePath, bucket)
    return bucket
  }

  // Fallback: domain + alphabetical, compressed to a stable number
  const domain = getSpecDomain(specIdHint)
  const domainBase = DOMAIN_BASE_PRIORITIES[domain]
  const featurePath = getFeaturePathFromSpecId(specIdHint)
  const featurePriority = calculateFeaturePriorityFallback(featurePath)
  const bucket = domainBase + featurePriority
  fileBucketCache.set(filePath, bucket)
  return bucket
}

/**
 * Calculate priority for a spec ID.
 *
 * Specs are grouped by file so the TDD queue processes one file at a time.
 * Within each file, numbered specs come before regression tests.
 * Files are ordered by their FEATURES.md US-ID priority.
 *
 * Priority = featureBucket * 100_000_000 + fileHash * 10_000 + withinFileOffset
 *
 * - featureBucket (0–9999): from FEATURES.md config or domain+alphabetical fallback
 * - fileHash (0–9998): deterministic hash of file path (groups all specs in same file)
 * - withinFileOffset (0–9999): line number, +5000 for regressions (regressions last in file)
 *
 * @param specId Full spec ID (e.g., "APP-VERSION-001", "MIG-ERROR-REGRESSION")
 * @param context File context with file path and line number
 * @returns Priority number (lower = higher priority)
 */
export function calculateSpecPriority(specId: string, context: SpecFileContext): number {
  const fileHash = getFileIndex(context.file)
  const regression = isRegressionSpec(specId)
  const withinFileOffset = regression ? 5000 + context.line : context.line

  // Derive feature bucket from the file. Uses caching so all specs in the
  // same file get the same bucket (even if individual spec IDs map differently).
  const featureBucket = getFeatureBucketForFile(context.file, specId)

  return featureBucket * 100_000_000 + fileHash * 10_000 + withinFileOffset
}

/**
 * Reload the generated config from disk and clear caches.
 *
 * Call this after `feature-priorities.generated.ts` has been regenerated
 * within the same process (e.g., during `bun run progress --update-stories`).
 * ES module imports are cached, so a regular `import()` won't re-read the file.
 */
export async function reloadGeneratedConfig(): Promise<void> {
  const { readFile } = await import('node:fs/promises')
  const { join } = await import('node:path')

  const configPath = join(import.meta.dir, 'feature-priorities.generated.ts')
  try {
    const source = await readFile(configPath, 'utf-8')

    // Extract exported objects via regex (avoids eval and import cache)
    const extractObject = (name: string): Record<string, string | number> => {
      const pattern = new RegExp(
        `export const ${name}:\\s*Record<string,\\s*(?:string|number)>\\s*=\\s*\\{([^}]*)\\}`,
        's'
      )
      const match = source.match(pattern)
      if (!match?.[1]) return {}
      const entries: Record<string, string | number> = {}
      for (const line of match[1].split('\n')) {
        const kv = line.match(/^\s*'([^']+)':\s*(?:'([^']*)'|(\d+)),?\s*$/)
        if (kv) {
          entries[kv[1]!] = kv[2] !== undefined ? kv[2] : Number(kv[3])
        }
      }
      return entries
    }

    FEATURE_PRIORITIES = extractObject('FEATURE_PRIORITIES') as Record<string, number>
    SPEC_PREFIX_TO_US_ID = extractObject('SPEC_PREFIX_TO_US_ID') as Record<string, string>

    // Clear cached file-to-bucket mappings so priorities are recomputed
    fileBucketCache.clear()
  } catch {
    // File doesn't exist or parse error — keep current in-memory values
  }
}
