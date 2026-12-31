/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The path vocabulary of the layout law, and the `--explain` renderer over it.
 *
 * ## Why it moved here
 *
 * Apart from `scripts/drift/check-layout.ts` to keep that file under its
 * 820-line ceiling: *when the gate hits its own ceiling, what leaves is the
 * part that reads a TABLE rather than the part that walks the tree* (as {@link
 * globToRegExp} and `ceilingForPath`, which live in `eslint/layout-policy.ts`).
 *
 * `explainPath` is exactly that part. It opens no file, walks no directory and
 * produces no finding — it answers "where does ONE path go?" from the same
 * constants the rules read, which is why an answer here and a finding there
 * cannot disagree. Three small path predicates come with it, because they are
 * the vocabulary the answer is phrased in and splitting them from it would put
 * the two halves of one sentence in two files.
 *
 * Nothing here is run directly, and there is no `import.meta.main` shim — the
 * written membership rule for `scripts/lib/`.
 */

import {
  API_TIERS,
  BANNED_DIR_NAMES,
  DIRECTORY_POLICY,
  DOMAIN_PROPERTY_SLUGS,
  ISLAND_TIERS,
  KERNEL_TOPICS,
  LAYER_CHILDREN,
  MODELS_CHILDREN,
  NON_SLUG_KINDS,
  RENDER_CHILDREN,
  SCRIPTS_CHILDREN,
  SLUG_ALIASES,
  enforcementLabel,
  globToRegExp,
  isDomainProperty,
  isSlug,
  slugAliasFor,
} from '../../../eslint/layout'
import { auditAdvisories } from './layout-advisories'
import type { LayoutRoot } from '../../../eslint/layout'

/**
 * The subtree whose SHAPE is owned by another gate — reported, never gated.
 *
 * `scripts/progress/check-progress.ts` mirrors `AppSchema` by directory name
 * and requires one-file directories this law would otherwise call singletons.
 * Two gates with opposite opinions about one tree is worse than one gate with a
 * stated blind spot.
 */
export const SHAPE_OWNED_ELSEWHERE = 'src/domain/models/app/'

/** Repo-relative path to its segments — POSIX separators, always. */
export const segmentsOf = (path: string): readonly string[] => path.split('/')

/** Which tree a path belongs to, or `undefined` for a path this law ignores. */
export const rootOf = (path: string): LayoutRoot | undefined =>
  path.startsWith('src/') ? 'src' : path.startsWith('scripts/') ? 'scripts' : undefined

/**
 * The decision tree, run for ONE path.
 *
 * This is line 12 of the tree made executable — "two candidates left? ask the
 * gate". It answers from the same data the rules read, so an answer here and a
 * finding there cannot disagree.
 */
/**
 * What the `foreign-suffix` rule says about this file's NAME, from the same
 * `'current'` policy rows and the same matcher. Without it `--explain` answered
 * "a declared child" for `scripts/quality/foo.ts` while the enforcing rule
 * accepts only `check-*.ts` there.
 */
const nameShapeLines = (path: string): readonly string[] => {
  const name = path.split('/').at(-1) ?? path
  const row = DIRECTORY_POLICY.find(
    (candidate) => candidate.status === 'current' && globToRegExp(candidate.glob).test(path)
  )
  if (row === undefined || row.require.length === 0) return []
  return row.require.some((shape) => globToRegExp(shape).test(name))
    ? [`  \`${name}\` is a shape \`${row.glob}\` accepts.`]
    : [
        `  \`${name}\` is NOT a shape \`${row.glob}\` accepts — it takes only {${row.require.join(', ')}}.`,
      ]
}

/**
 * The verdicts of the report-only rules for ONE path, from the rules themselves
 * — so `--explain` and the gate cannot disagree about them. The purity rule
 * needs the file's imports and therefore never fires here; the application
 * lines below say what it checks instead.
 */
const advisoryLines = (path: string): readonly string[] =>
  auditAdvisories({ path, isTest: false, isGenerated: false }).map(
    (hit) => `  VERDICT ${hit.rule} (${enforcementLabel(hit.rule)}): ${hit.detail}.`
  )

/**
 * The canonical slug a loose file's NAME reads as, longest token run first:
 * `page-search-corpus` -> `page-search` -> `search`, `list-activity-logs` ->
 * `activity`. A suggestion, printed as one — the importers decide.
 */
const slugFromStem = (stem: string): string | undefined => {
  const tokens = stem.split('-')
  for (let width = tokens.length; width > 0; width -= 1) {
    for (let start = 0; start + width <= tokens.length; start += 1) {
      const candidate = tokens.slice(start, start + width).join('-')
      if (isSlug(candidate)) return candidate
      const fold = SLUG_ALIASES[candidate]
      if (fold !== undefined) return fold
    }
  }
  return undefined
}

const stemOf = (name: string): string => name.replace(/\.(?:test\.)?tsx?$/, '')

const MODELS_CHILD_PURPOSE: Readonly<Record<string, string>> = {
  app: 'the AppSchema mirror — a top-level directory IS a property',
  api: 'wire contracts rendered into OpenAPI, one directory per endpoint group',
  import:
    'the migration importer: the shared core at the root, clusters in {flow, formula, form, vendors}',
  'process-env': 'the decoded process environment',
  seed: 'the seed-data shapes, a sibling of app/ rather than a property',
  'config-types': 'the TypeScript types a config is authored against (`sovrium.d.ts`)',
}

/** Decision-tree step 4, one level below `domain/models`. */
const domainLines = (segments: readonly string[]): readonly string[] => {
  if (segments[2] !== 'models') return []
  const child = segments[3]
  if (child === undefined || segments.length === 4) return []
  const lines = [
    MODELS_CHILDREN.includes(child)
      ? `  models/${child}/ — ${MODELS_CHILD_PURPOSE[child] ?? 'a declared models child'}.`
      : `  \`models/${child}/\` is NOT a declared models child; they are {${MODELS_CHILDREN.join(', ')}}.`,
  ]
  if (child === 'app' && segments.length === 5) {
    const stem = stemOf(segments[4] ?? '')
    const scalar = DOMAIN_PROPERTY_SLUGS.includes(stem.replace(/-service$/, ''))
    lines.push(
      scalar
        ? `  \`${stem}\` is a scalar AppSchema property — legitimate at the models/app root.`
        : /^(?:app|index|requires-)/.test(stem)
          ? '  the AppSchema composer family — legitimate at the models/app root.'
          : '  a root file is legitimate while it spans properties — a cross-property rule, a whole-config predicate, or shared vocabulary read by two or more properties; once ONE property directory is its only importer, it moves there (.claude/rules/layout.md, "The models/app root").'
    )
  }
  return lines
}

/** Decision-tree step 5. */
const applicationLines = (segments: readonly string[]): readonly string[] => {
  const [, , child, next] = segments
  if (child === 'ports') {
    return [
      '  ports/ — {repositories/<slug>, services, contracts}: a port is declared here and implemented in infrastructure.',
    ]
  }
  if (child !== 'use-cases' || next === undefined) return []
  const lines = [
    '  a use-case orchestrates ports in an Effect program; one importing no Effect, port, infrastructure or driver is DOMAIN logic (step 3) — Layout Drift reports it as `pure-logic-in-application`.',
  ]
  if (segments.length === 4) {
    const slug = slugFromStem(stemOf(next))
    if (slug !== undefined)
      lines.push(
        `  \`${stemOf(next)}\` reads as \`${slug}\` — candidate home \`use-cases/${slug}/\`.`
      )
  }
  return lines
}

const ISLAND_ROOT_FILES = [
  'client.ts',
  'island-client.tsx',
  'island-registry.ts',
  'view-type-islands.ts',
]

/** Decision-tree steps 6–9. */
const presentationLines = (segments: readonly string[]): readonly string[] => {
  const [, , child, next] = segments
  if (child === undefined || next === undefined) return []
  const isFile = segments.length === 4
  if (child === 'api') {
    if (isFile)
      return [
        '  the api/ root holds only the route composition (`compose-api-routes.ts`) and the typed client (`client.ts`); a route lives in api/<slug>/.',
      ]
    if (API_TIERS.includes(next))
      return [
        `  api/${next}/ is a TIER every slug may reach: runtime = helpers ≥2 slugs share, middleware = the app-wide chain, openapi = document assembly.`,
      ]
    return isSlug(next)
      ? [
          `  api/${next}/ answers HTTP for one feature (step 6): \`routes.ts\` is its entry, \`openapi.ts\` its fragment; a helper another slug needs goes to api/runtime/.`,
        ]
      : [`  \`api/${next}/\` is neither a slug nor a tier {${API_TIERS.join(', ')}}.`]
  }
  if (child === 'render') {
    if (isFile)
      return [`  render/ holds no loose file; its subtrees are {${RENDER_CHILDREN.join(', ')}}.`]
    return RENDER_CHILDREN.includes(next)
      ? [`  render/${next}/ — server-rendered HTML (step 7).`]
      : [`  \`render/${next}/\` is NOT a render subtree; they are {${RENDER_CHILDREN.join(', ')}}.`]
  }
  if (child === 'islands') {
    if (isFile) {
      if (ISLAND_ROOT_FILES.includes(next))
        return ['  the island bundle entry / registry — legitimate at the islands root.']
      return next.endsWith('-island.tsx')
        ? [
            '  a loose island: the root row accepts it, but step 8 puts it in islands/<component-type>/ beside its parts.',
          ]
        : [
            `  the islands root accepts \`*-island.tsx\` and {${ISLAND_ROOT_FILES.join(', ')}} only.`,
          ]
    }
    const rank = ISLAND_TIERS.indexOf(next)
    if (rank !== -1)
      return [
        `  islands/${next}/ is tier ${rank} of {${ISLAND_TIERS.join(' < ')}}: it may import itself and the tiers below, never up.`,
      ]
    return next === 'admin'
      ? ['  islands/admin/ — the operator console chrome, keyed by console area.']
      : [
          `  islands/${next}/ is a component-type directory: its island and private parts; code another island needs goes DOWN a tier (parts -> hooks -> runtime).`,
        ]
  }
  if (child === 'design') {
    return [
      "  design/ — a class recipe (`<family>-default-classes.ts`) or primitive used by BOTH render and islands (step 9); a primitive wrapping one HTML element extends that element's native props.",
    ]
  }
  return []
}

/** The per-layer home lines, after the layer line. */
const homeLines = (segments: readonly string[]): readonly string[] => {
  switch (segments[1]) {
    case 'domain':
      return domainLines(segments)
    case 'application':
      return applicationLines(segments)
    case 'presentation':
      return presentationLines(segments)
    default:
      return []
  }
}

export const explainPath = (path: string): string => {
  const normalised = path.replace(/^\.\//, '')
  const root = rootOf(normalised)
  if (root === undefined) {
    return `${normalised}: outside src/ and scripts/ — this law says nothing about it.`
  }
  const segments = segmentsOf(normalised)
  const lines: string[] = [normalised]

  if (root === 'scripts') {
    const child = segments[1]
    lines.push(
      child !== undefined && SCRIPTS_CHILDREN.includes(child)
        ? `  scripts/${child}/ — a declared child; it lives there because ${child} runs it.`
        : `  no declared child matches. Pick the one naming WHY it runs: ${SCRIPTS_CHILDREN.join(', ')}.`
    )
    return [...lines, ...nameShapeLines(normalised)].join('\n')
  }

  const layer = segments[1]
  const allowed = layer === undefined ? undefined : LAYER_CHILDREN[layer]
  lines.push(
    allowed === undefined
      ? // The count is READ off the manifest rather than spelled, so it follows
        // the manifest.
        `  \`${String(layer)}\` is not a layer. The ${Object.keys(LAYER_CHILDREN).length} are: ${Object.keys(LAYER_CHILDREN).join(', ')}.`
      : `  layer \`${layer}\` — children are exactly {${allowed.join(', ')}}.`
  )

  // Answered BEFORE the slug loop, which would answer it wrongly: `ai` is a
  // canonical slug and an illegal directory here.
  const property = segments[4]
  const propertyExplained =
    normalised.startsWith(SHAPE_OWNED_ELSEWHERE) && property !== undefined && segments.length > 5
  if (propertyExplained && property !== undefined) {
    lines.push(
      isDomainProperty(property)
        ? `  \`${property}/\` is an AppSchema property — the one vocabulary allowed at this level.`
        : `  \`${property}/\` is NOT an AppSchema property. Under models/app/ a top-level directory IS a property; fold into the one that owns this concern.`
    )
  }

  lines.push(...homeLines(segments), ...advisoryLines(normalised))

  // Index 2 is `models/app/<property>`, answered above. Letting the loop speak
  // again contradicts that line, and a reader takes the last word.
  for (const [at, segment] of segments.slice(2, -1).entries()) {
    if (propertyExplained && at === 2) continue
    // Index 0 is the LAYER child, which the layer line already placed: without
    // this `presentation/design/` read as "`design` is a canonical feature slug",
    // a true sentence about the word and a false one about the directory.
    if (at === 0 && allowed?.includes(segment) === true) continue
    // The same resolver the RULE uses, not the raw map. `--explain` is the fix
    // instruction the report points at, so a reader following it must not be
    // told to fold a segment the gate has decided not to report — which is what
    // the raw lookup would do for every path under the schema mirror and the
    // wire-contract tree.
    const canonical = slugAliasFor(normalised, segment)
    if (canonical !== undefined) {
      lines.push(`  \`${segment}\` folds to \`${canonical}\` — use the canonical slug.`)
    } else if (isSlug(segment)) {
      lines.push(`  \`${segment}\` is a canonical feature slug.`)
    } else if (KERNEL_TOPICS.includes(segment)) {
      lines.push(`  \`${segment}\` is a kernel topic.`)
    } else if (NON_SLUG_KINDS.includes(segment)) {
      lines.push(`  \`${segment}\` is a KIND, not a slug — legitimate at several layers.`)
    } else if (BANNED_DIR_NAMES.includes(segment)) {
      lines.push(`  \`${segment}\` is banned: it accepts any file, so it decides nothing.`)
    }
  }
  // The policy row's verdict on the NAME, which the src/ arm never printed:
  // `--explain src/cli/commands/seed/write.ts` named the layer and the slug and
  // never the row that governs the file — the one `foreign-suffix` reads.
  lines.push(...nameShapeLines(normalised), '  Full tree: .claude/rules/layout.md')
  return lines.join('\n')
}
