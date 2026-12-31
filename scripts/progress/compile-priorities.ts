/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Priority Compiler
 *
 * Reads FEATURES.md, builds dependency graph, assigns priorities,
 * and generates the compiled TypeScript config file.
 *
 * This module is called during `bun run progress` to keep
 * feature-priorities.generated.ts in sync with FEATURES.md.
 *
 * Usage:
 *   import { compilePrioritiesFromFile } from './compile-priorities'
 *   await compilePrioritiesFromFile()
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { formatText } from '../lib/format'
import { computePriorities, DependencyCycleError } from './dependency-graph'
import { parseFeaturesMd, updateFeaturesMd } from './features-parser'

/** Path to FEATURES.md relative to project root */
const FEATURES_MD_PATH = 'docs/user-stories/FEATURES.md'

/** Path to the generated TypeScript config */
const GENERATED_CONFIG_PATH = 'scripts/progress/feature-priorities.generated.ts'

/**
 * Mapping of spec ID prefixes to US-IDs.
 * Built from user story AC tables by check-progress.ts.
 * Example: { "APP-AUTH-STRATEGIES": "US-AUTH-AUTH-STRATEGIES" }
 */
export type SpecPrefixMap = ReadonlyMap<string, string>

/**
 * Result of the compilation process.
 */
export interface CompilationResult {
  /** Number of features processed */
  readonly featureCount: number
  /** Number of dependencies resolved */
  readonly dependencyCount: number
  /** Priority assignments (US-ID → priority number) */
  readonly priorities: ReadonlyMap<string, number>
  /** Whether FEATURES.md was updated */
  readonly featuresUpdated: boolean
  /** Whether the generated config was updated */
  readonly configUpdated: boolean
}

/**
 * Generate the content of feature-priorities.generated.ts
 */
function generateConfigContent(
  priorities: ReadonlyMap<string, number>,
  specPrefixMap: SpecPrefixMap
): string {
  const sortedEntries = [...priorities.entries()].sort((a, b) => a[1] - b[1])

  const priorityLines = sortedEntries
    .map(([usId, priority]) => `  '${usId}': ${priority},`)
    .join('\n')

  const specPrefixLines = [...specPrefixMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([prefix, usId]) => `  '${prefix}': '${usId}',`)
    .join('\n')

  return `/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * AUTO-GENERATED — do not edit manually.
 * Source: docs/user-stories/FEATURES.md + user story AC tables
 * Generated: ${new Date().toISOString()}
 *
 * Regenerate with: bun run progress --update-stories
 */

/**
 * Feature priorities derived from FEATURES.md dependency graph.
 * Lower numbers = higher priority (processed first by TDD automation).
 *
 * Priority scheme:
 * - Phase 0 (Foundation): 0-999
 * - Phase 1 (Core): 1000-1999
 * - Phase 2 (Growth): 2000-2999
 * - Phase 3 (Platform): 3000-3999
 */
export const FEATURE_PRIORITIES: Record<string, number> = {
${priorityLines}
}

/**
 * Maps spec ID prefixes to FEATURES.md US-IDs.
 * Built automatically from user story acceptance criteria tables.
 *
 * Example: 'APP-AUTH-STRATEGIES' → 'US-AUTH-AUTH-STRATEGIES'
 *
 * Usage: strip the test number from a spec ID (e.g., "APP-AUTH-STRATEGIES-001" → "APP-AUTH-STRATEGIES"),
 * then look up the US-ID to find its priority in FEATURE_PRIORITIES.
 */
export const SPEC_PREFIX_TO_US_ID: Record<string, string> = {
${specPrefixLines}
}
`
}

/**
 * Compile priorities from FEATURES.md and generate the config file.
 *
 * @param projectRoot Absolute path to the project root directory
 * @param specPrefixMap Mapping of spec ID prefixes to US-IDs (built by check-progress.ts)
 * @param updateFeatures Whether to update FEATURES.md with priority numbers
 * @returns Compilation result
 * @throws DependencyCycleError if circular dependencies are found
 */
export async function compilePrioritiesFromFile(
  projectRoot: string,
  specPrefixMap: SpecPrefixMap = new Map(),
  updateFeatures = true
): Promise<CompilationResult> {
  const featuresPath = join(projectRoot, FEATURES_MD_PATH)
  const configPath = join(projectRoot, GENERATED_CONFIG_PATH)

  // Read and parse FEATURES.md
  const content = await readFile(featuresPath, 'utf-8')
  const parsed = parseFeaturesMd(content)

  if (parsed.entries.length === 0) {
    return {
      featureCount: 0,
      dependencyCount: 0,
      priorities: new Map(),
      featuresUpdated: false,
      configUpdated: false,
    }
  }

  // Compute priorities from dependency graph
  const priorities = computePriorities(parsed)

  // Count total dependency edges
  const dependencyCount = parsed.dependencies.reduce((sum, dep) => sum + dep.dependsOn.length, 0)

  // Generate TypeScript config
  const configContent = generateConfigContent(priorities, specPrefixMap)

  // Check if config has changed (ignore timestamp line)
  let configUpdated = true
  try {
    const existing = await readFile(configPath, 'utf-8')
    const stripTimestamp = (s: string) => s.replace(/\* Generated:.*\n/, '')
    if (stripTimestamp(existing) === stripTimestamp(configContent)) {
      configUpdated = false
    }
  } catch {
    // File doesn't exist yet — will be created
  }

  if (configUpdated) {
    await writeFile(configPath, configContent, 'utf-8')
  }

  // Update FEATURES.md with priority numbers
  let featuresUpdated = false
  if (updateFeatures) {
    const updates = new Map<string, { priority: number }>(
      [...priorities.entries()].map(([usId, priority]) => [usId, { priority }])
    )

    const updatedContent = updateFeaturesMd(content, updates)
    if (updatedContent !== content) {
      const formattedContent = formatText(updatedContent, featuresPath)
      await writeFile(featuresPath, formattedContent, 'utf-8')
      featuresUpdated = true
    }
  }

  return {
    featureCount: parsed.entries.length,
    dependencyCount,
    priorities,
    featuresUpdated,
    configUpdated,
  }
}

/**
 * Compile priorities with error handling suitable for CLI output.
 * Returns null on error (logs to stderr).
 */
export async function compilePrioritiesSafe(
  projectRoot: string,
  specPrefixMap: SpecPrefixMap = new Map(),
  updateFeatures = true
): Promise<CompilationResult | null> {
  try {
    return await compilePrioritiesFromFile(projectRoot, specPrefixMap, updateFeatures)
  } catch (error) {
    if (error instanceof DependencyCycleError) {
      printStderr(`[priority-compiler] ERROR: ${error.message}`)
      printStderr(`[priority-compiler] Cycle involves: ${error.cycle.join(', ')}`)
      printStderr(`[priority-compiler] Fix the dependencies in FEATURES.md and re-run.`)
    } else {
      printStderr(`[priority-compiler] ERROR: ${error}`)
    }
    return null
  }
}
