/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium design-system import <path> [--config <file>] [--from <format>]
 * [--dry-run | --write] [--json]`
 *
 * A file-to-file conversion: it reads a token file a design tool exported,
 * converts it through that tool's adapter into canonical tokens, maps those
 * onto the app's `design` key through the one mapper, and prints the change —
 * or, with `--write`, writes it. No flag is a dry run.
 *
 * ─── THE BOUNDS IT KEEPS ───────────────────────────────────────────────────
 *
 * It reads a local path and the operator's config, and writes only `design`
 * (or, for a TypeScript config, a sidecar beside it). No network, no server,
 * no database, no environment, no table data; never over HTTP, in the
 * console or as an MCP tool. The same input gives the same output every time,
 * a second `--write` changes nothing, and components are never imported.
 *
 * ─── EVERY REFUSAL IS A REFUSAL ───────────────────────────────────────────
 *
 * A file that is not a token file, one matching two formats, an unknown
 * `--from`, a URL, and a config that fails validation all exit 1 with what
 * to do instead. Each would otherwise exit 0 with a diff that misleads.
 */

import { refuse } from '@/cli/commands/app-prelude'
import { overlayOf } from '@/cli/commands/config-parts-write'
import { writeStdout } from '@/cli/commands/document-output'
import { rootFormatOf } from '@/cli/commands/library/add-config'
import { withFlagsAsync } from '@/cli/runtime/run-command'
import {
  detectImportFormats,
  readImportSource,
} from '@/domain/models/app/design/adapters/import/import-format-service'
import { planDesignImport } from '@/domain/models/app/design/design-import-service'
import { loadValidConfig, resolveConfig } from './import-config'
import {
  FORMAT_LIST,
  designSystemImportFlags,
  readRequest,
  type DesignSystemImportFlags,
} from './import-flags'
import { assembledConfig } from './import-pages-ref'
import { isPageDrawingFile } from './import-pages-source'
import { positionOf, readConfigFiles, type ConfigFiles } from './import-ref-owners'
import { landPlanned, planWriteThrough } from './import-ref-write'
import { readImportSourcePath, type ReadSource } from './import-source'
import {
  designCommentLines,
  designIncludeOf,
  writeConfigDesign,
  writeDesignSidecar,
  type WrittenDesign,
} from './import-write'
import type { ImportFormat } from '@/domain/models/app/design/adapters/import/canonical-tokens-service'
import type {
  DesignSystemImportReport,
  DesignSystemImportFormat,
} from '@/domain/models/app/design/adapters/import/design-import-report'
import type { DesignImportPlan } from '@/domain/models/app/design/design-import-service'

const PAGES_USAGE =
  '  sovrium design-system import <file|folder> --pages --config <app.yaml|app.json|app.ts> ' +
  '[--from claude-design|figma|penpot] [--page <name>] [--write]'

/** The format to read the source as: `--from`, or the one its shape matches. */
const chooseFormat = (read: ReadSource, from: ImportFormat | undefined): ImportFormat => {
  if (from !== undefined) return from
  const formats = detectImportFormats(read.source)
  if (formats.length > 1) {
    return refuse(
      `Error: "${read.path}" matches more than one token format: ${formats.join(', ')}.\n\n` +
        `  Name the one it is with --from ${formats.map((format) => `<${format}>`).join(' or ')}, ` +
        `e.g. --from ${formats[0] ?? ''}.`
    )
  }
  return (
    formats[0] ??
    refuse(
      `Error: "${read.path}" is not a token file the import reads.\n\n` +
        `  Accepted formats: ${FORMAT_LIST}.\n` +
        '  Pass the file or folder a design tool exported, or name its format with --from.'
    )
  )
}

/** Everything one run decided, for the report. */
interface RunOutcome {
  readonly read: ReadSource
  readonly format: ImportFormat
  readonly forced: boolean
  readonly plan: DesignImportPlan
  readonly modes: DesignSystemImportReport['modes']
  readonly components: number
  readonly written: WrittenDesign | undefined
  /** The files holding the design, when the config is several. */
  readonly holding: ConfigFiles | undefined
}

const buildReport = ({
  read,
  format,
  forced,
  plan,
  modes,
  components,
  written,
  holding,
}: RunOutcome): DesignSystemImportReport => ({
  format: 'sovrium.design-system.import-report',
  version: 1,
  source: { path: read.path, format: format satisfies DesignSystemImportFormat, forced },
  modes,
  changes: plan.changes.map((change) => ({
    path: `design.${change.path.join('.')}`,
    ...(change.before === undefined ? {} : { before: change.before }),
    after: String(change.value),
    ...(holding === undefined ? {} : positionOf(holding, ['design', ...change.path])),
  })),
  unmapped: plan.unmapped,
  components: { imported: false, found: components },
  ...(written === undefined ? {} : { written }),
})

const changeLine = (change: DesignSystemImportReport['changes'][number]): string =>
  change.before === undefined
    ? `  + ${change.path}: ${change.after}`
    : `  ~ ${change.path}: ${change.before} -> ${change.after}`

/** Unmapped entries sharing one kind and reason past this many are summarised in text. */
const UNMAPPED_SUMMARY_AT = 6

/**
 * The unmapped report as text lines. A run of entries with the same kind and
 * reason (a Style Dictionary `dimensions` group, say) is one line naming the
 * first few; `--json` keeps every entry.
 */
const unmappedLines = (unmapped: DesignSystemImportReport['unmapped']): readonly string[] => {
  const groups = Map.groupBy(unmapped, (entry) => `${entry.kind}\u0000${entry.reason}`)
  return [...groups.values()].flatMap((entries) => {
    const [first] = entries
    if (first === undefined) return []
    if (entries.length < UNMAPPED_SUMMARY_AT) {
      return entries.map((entry) => `  ${entry.kind} ${entry.token}: ${entry.reason}`)
    }
    const named = entries.slice(0, 3).map((entry) => entry.token)
    return [
      `  ${first.kind} ${named.join(', ')} and ${entries.length - named.length} more: ${first.reason}`,
    ]
  })
}

const writtenLines = (written: WrittenDesign | undefined, dryRun: boolean): readonly string[] => {
  if (written === undefined) {
    return [
      dryRun
        ? 'Nothing written (dry run). Run again with --write to apply.'
        : 'Nothing to change, so nothing was written.',
    ]
  }
  if (written.files !== undefined) {
    return [`Wrote design into ${written.files.map((file) => file.file).join(', ')}.`]
  }
  if (written.sidecar === undefined) return [`Wrote design into ${written.config ?? ''}.`]
  return [
    `Wrote the whole design to ${written.sidecar}. The TypeScript config was not edited.`,
    '',
    'Add this line at the top of the config:',
    `  ${written.importLine ?? ''}`,
    'and replace its inline `design: { … }` block with:',
    `  ${written.propertyLine ?? ''}`,
  ]
}

const renderText = (
  report: DesignSystemImportReport,
  dryRun: boolean,
  droppedComments: number
): string => {
  const { changes, unmapped, components } = report
  const lines = [
    `Design import from ${report.source.path} (${report.source.format}, ${report.source.forced ? 'named with --from' : 'detected'})`,
    `Modes read: ${report.modes.join(', ')}`,
    '',
    changes.length === 0
      ? 'No change: the config already paints these tokens.'
      : `Changes (${changes.length}):`,
    ...changes.map(changeLine),
    ...(unmapped.length === 0 ? [] : ['', `Unmapped (${unmapped.length}), left out of design:`]),
    ...unmappedLines(unmapped),
    ...(components.found === 0
      ? []
      : [
          '',
          `${components.found} component${components.found === 1 ? '' : 's'} found, not imported: the import reads tokens only.`,
        ]),
    '',
    ...writtenLines(report.written, dryRun),
    ...(droppedComments === 0
      ? []
      : [
          `Note: ${droppedComments} comment line${droppedComments === 1 ? '' : 's'} inside \`design:\` ` +
            `${dryRun ? 'would not be' : droppedComments === 1 ? 'was not' : 'were not'} kept: ` +
            'the import rewrites that block.',
        ]),
  ]
  return `${lines.join('\n').trimEnd()}\n`
}

/** What the run did to the config's files, and those files as they hold the design, for the report. */
interface DesignOutcome {
  readonly written: WrittenDesign | undefined
  readonly holding: ConfigFiles | undefined
}

const designIn = (parsed: unknown): unknown =>
  (parsed as Readonly<Record<string, unknown>> | undefined)?.['design']

/**
 * Write `design` through the config's files, each value into the one that holds
 * it, and a first design into the file the layout gives it. A dry run decides
 * every refusal the write would make.
 */
const writeThroughFiles = async (
  config: ConfigFiles,
  parsed: unknown,
  plan: DesignImportPlan,
  dryRun: boolean
): Promise<DesignOutcome> => {
  const { configPath } = config
  const withDesign = (app: Readonly<Record<string, unknown>>) => ({ ...app, design: plan.design })
  const app = parsed as Readonly<Record<string, unknown>>
  const planned = await planWriteThrough({
    config,
    old: parsed,
    ...(designIn(parsed) === undefined
      ? { next: parsed, add: withDesign }
      : { next: withDesign(app), add: (same) => same }),
    counts: () => true,
    placeOf: (position) => position.join('.'),
    invalid: 'Error: The imported design does not validate, so nothing was written.',
  })
  const holding = await readConfigFiles(configPath, overlayOf(planned.writes))
  if (dryRun) return { written: undefined, holding }
  const { files } = await landPlanned(configPath, planned)
  return { written: { config: configPath, ...(files === undefined ? {} : { files }) }, holding }
}

const write = async (
  configPath: string,
  loaded: { readonly parsed: unknown; readonly refSources: ReadonlyMap<string, string> },
  plan: DesignImportPlan
): Promise<WrittenDesign> => {
  const format = rootFormatOf(configPath)
  if (format === 'typescript') {
    return writeDesignSidecar(configPath, loaded.parsed, loaded.refSources, plan.design)
  }
  const include = designIncludeOf(
    await Bun.file(configPath).text(),
    format,
    designIn(loaded.parsed)
  )
  if (include !== undefined) {
    return refuse(
      `Error: The config includes its design from "${include}", so the import does not patch it in place.\n\n` +
        '  Import into a config whose `design` is inline, or copy the dry-run changes into that file.'
    )
  }
  return writeConfigDesign(configPath, format, plan.design)
}

/**
 * The files the design is written through: those of a config assembled from
 * includes, or a YAML root about to gain its first design. An inline design is
 * patched where it is.
 */
const filesToWriteThrough = async (
  configPath: string,
  parsed: unknown
): Promise<ConfigFiles | undefined> => {
  const isGainingFile = rootFormatOf(configPath) === 'yaml' && designIn(parsed) === undefined
  return isGainingFile ? readConfigFiles(configPath) : assembledConfig(configPath)
}

/**
 * Write the design, or on a dry run decide every refusal a write into several
 * files would make. Nothing to change writes nothing, a sidecar included: an
 * unchanged design needs no file to paste.
 */
const writeOrJudge = async (
  configPath: string,
  loaded: { readonly parsed: unknown; readonly refSources: ReadonlyMap<string, string> },
  plan: DesignImportPlan,
  isWriting: boolean
): Promise<DesignOutcome> => {
  const files = await filesToWriteThrough(configPath, loaded.parsed)
  if (plan.changes.length === 0) return { written: undefined, holding: files }
  if (files !== undefined) return writeThroughFiles(files, loaded.parsed, plan, !isWriting)
  const written = isWriting ? await write(configPath, loaded, plan) : undefined
  return { written, holding: undefined }
}

/**
 * Refuse what only the page import reads: `--page` without `--pages`, and a
 * page drawing, which holds no token and would otherwise print "no change".
 */
const refusePageFlagsAndDrawings = async (flags: DesignSystemImportFlags, source: string) => {
  if (flags.page) {
    return refuse(`Error: \`--page\` narrows a page import, so it needs --pages.\n\n${PAGES_USAGE}`)
  }
  if (await isPageDrawingFile(source)) {
    return refuse(
      `Error: "${source}" is a page drawing, which the import reads with --pages.\n\n${PAGES_USAGE}`
    )
  }
  return undefined
}

/** The token import: a token file into the `design` key. */
const importTokens = async (
  flags: DesignSystemImportFlags,
  positional: readonly string[]
): Promise<void> => {
  const request = readRequest(flags, positional)
  await refusePageFlagsAndDrawings(flags, request.source)
  const read = await readImportSourcePath(request.source)
  const configPath = await resolveConfig(request.config)
  const loaded = await loadValidConfig(configPath)
  const format = chooseFormat(read, request.from)
  const result = readImportSource(read.source, format)
  if (!result.ok)
    return refuse(`Error: "${read.path}" cannot be read as ${format}. ${result.error}`)
  const plan = planDesignImport(result.value, designIn(loaded.parsed))
  // Counted before the write, which is what drops them.
  const droppedComments =
    plan.changes.length > 0 && rootFormatOf(configPath) === 'yaml'
      ? designCommentLines(await Bun.file(configPath).text())
      : 0
  const { written, holding } = await writeOrJudge(configPath, loaded, plan, request.write)
  const components = read.isFolder || format === 'claude-design' ? read.components : 0
  const modes =
    result.value.dark === undefined ? (['light'] as const) : (['light', 'dark'] as const)
  const report = buildReport({
    read,
    format,
    forced: request.from !== undefined,
    plan,
    modes,
    components,
    written,
    holding,
  })
  await writeStdout(
    request.json
      ? `${JSON.stringify(report, undefined, 2)}\n`
      : renderText(report, !request.write, droppedComments)
  )
}

/**
 * Run `sovrium design-system import`: the token import, or with `--pages`
 * the page import (`import-pages.ts`).
 *
 * @param flags - the import's flags, read.
 * @param positional - the positional arguments after `design-system` (`import`, the path).
 */
const runDesignSystemImport = async (
  flags: DesignSystemImportFlags,
  positional: readonly string[]
): Promise<void> => {
  if (!flags.pages) return importTokens(flags, positional)
  const { handleDesignSystemPagesImportCommand } = await import('./import-pages')
  return handleDesignSystemPagesImportCommand(flags, positional)
}

/** Handle `sovrium design-system import`. */
export const handleDesignSystemImportCommand = withFlagsAsync(
  designSystemImportFlags,
  ({ flags, positionalArgs }) => runDesignSystemImport(flags, positionalArgs ?? [])
)
