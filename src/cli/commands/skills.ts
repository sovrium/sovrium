/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { AGENT_LABEL } from '@/cli/commands/skills-agent-file'
import {
  applyPlan,
  blockingFindings,
  failingCheckFindings,
  findingRow,
  loadSkillsCatalogue,
  planTarget,
  type SkillsCatalogue,
  type SkillsTarget,
  type TargetPlan,
} from '@/cli/commands/skills-files'
import { SHARED_SKILLS_FOLDER_LINE, sharesOneSkillsFolder } from '@/cli/commands/skills-symlinks'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { refuseCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { printDocument, printStderr, type CliLine } from '@/infrastructure/logging/cli-output'
import { devStampNotice, isDevStamp } from '@/infrastructure/process/build-stamp'

/**
 * `sovrium skills` — write the binary's agent skills into a project.
 *
 * This module is the argv surface and the report; what a run reads, decides
 * and writes is in `skills-files.ts`, which also serves `sovrium init`.
 * Every target is planned before any is written, so a refusal leaves each
 * directory exactly as it was.
 */

/** Every value `--target` accepts, in the order the refusal names them. */
const TARGET_VALUES = ['claude', 'agents', 'all'] as const

/** The old single-agent file every pre-skills template shipped. */
const LEGACY_AGENT_SEGMENTS = ['.claude', 'agents', 'app-editor.md'] as const

/** A skill's description, cut to one line — the listing is a table of contents. */
const summaryOf = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= 100 ? flat : `${flat.slice(0, 99).trimEnd()}…`
}

const successLines = (
  plans: readonly TargetPlan[],
  catalogue: SkillsCatalogue
): readonly CliLine[] =>
  plans.map((plan) => {
    const changed =
      plan.writes.length +
      plan.removals.length +
      plan.agentWrites.length +
      plan.agentRemovals.length
    return {
      glyph: 'ok',
      text:
        changed === 0 && plan.manifestCurrent
          ? `Agent skills already current in ${plan.dir} (Sovrium ${catalogue.version}).`
          : `Agent skills for Sovrium ${catalogue.version} written to ${plan.dir} ` +
            `(${plan.writes.length} updated, ${plan.removals.length} removed).`,
    }
  })

const keptRetiredLines = (plans: readonly TargetPlan[]): readonly CliLine[] =>
  plans.flatMap((plan) =>
    plan.keptRetired.map((path): CliLine => ({
      glyph: 'warn',
      text: `${path} is no longer shipped and you edited it — kept, and no longer tracked.`,
    }))
  )

/** One line per edited file a run kept, each naming `--force` as the way to take Sovrium's. */
const keptEditedLines = (plans: readonly TargetPlan[]): readonly CliLine[] =>
  plans.flatMap((plan) =>
    plan.keptEdited.map((path): CliLine => ({
      glyph: 'warn',
      text: `${path} was edited — kept as you left it. Take Sovrium's version with: sovrium skills --force`,
    }))
  )

/**
 * One line per agent file the `claude` target holds, written or already
 * current; an edited one the run kept is named by {@link keptEditedLines} instead.
 */
const agentFileLines = (
  plans: readonly TargetPlan[],
  catalogue: SkillsCatalogue
): readonly CliLine[] =>
  plans
    .filter((plan) => plan.target === 'claude')
    .flatMap((plan) =>
      catalogue.agents
        .filter((file) => !plan.keptEdited.includes(`${AGENT_LABEL}/${file.path}`))
        .map((file): CliLine => {
          const written = plan.agentWrites.includes(file)
          return {
            glyph: 'ok',
            text: `Config editor agent ${written ? 'written to' : 'already current in'} ${join(plan.agentDir, file.path)}.`,
          }
        })
    )

const legacyAgentLines = async (projectDir: string): Promise<readonly CliLine[]> =>
  (await Bun.file(join(projectDir, ...LEGACY_AGENT_SEGMENTS)).exists())
    ? [
        {
          glyph: 'warn',
          text: `${LEGACY_AGENT_SEGMENTS.join('/')} is superseded by these skills — remove it when you are ready.`,
        },
      ]
    : []

const reportWritten = async (
  plans: readonly TargetPlan[],
  catalogue: SkillsCatalogue,
  projectDir: string,
  shared: boolean
): Promise<void> => {
  const notices = [
    ...(shared ? [{ glyph: 'ok', text: SHARED_SKILLS_FOLDER_LINE } satisfies CliLine] : []),
    ...keptEditedLines(plans),
    ...keptRetiredLines(plans),
    ...(await legacyAgentLines(projectDir)),
  ]
  printDocument([
    [...successLines(plans, catalogue), ...agentFileLines(plans, catalogue)],
    catalogue.skills.map(({ name, description }) => ({
      text: name,
      detail: [summaryOf(description)],
    })),
    ...(notices.length > 0 ? [notices] : []),
    [{ text: `Re-run 'sovrium skills' after upgrading the binary to refresh them.` }],
  ])
}

/** The next action for a refusal, by the most serious state it holds. */
const refusalGuidance = (states: ReadonlySet<string>): string => {
  if (states.has('symlink'))
    return (
      'Replace each symlink with a real file or directory (or remove it), then run\n' +
      'sovrium skills again. --force does not apply: Sovrium never writes through a link.'
    )
  return (
    'Rename or move your own skill directory, then run sovrium skills again.\n' +
    '--force does not apply: it replaces only files Sovrium recorded writing.'
  )
}

const refuse = (plans: readonly TargetPlan[]): never => {
  const blocking = plans.flatMap((plan) =>
    blockingFindings(plan).map((finding) => ({ plan, finding }))
  )
  const rows = blocking.map(({ plan, finding }) => findingRow(plan, finding))
  return refuseCommand({
    headline: `${rows.length} skill path${rows.length === 1 ? ' is' : 's are'} not Sovrium's to replace — nothing was written.`,
    detail: [
      ...rows,
      '',
      'foreign: Sovrium never wrote it — no record in .sovrium-skills.json proves otherwise.',
      'symlink: a link, or a skills folder leading outside the project — never written through.',
    ],
    guidance: refusalGuidance(new Set(blocking.map(({ finding }) => finding.state))),
  })
}

/**
 * `--check`: list every file that is not current, and fail only when one is
 * missing, stale, retired, foreign or a link — an edited file alone is the
 * state a refresh keeps on purpose, so it is named and the check passes.
 */
const reportCheck = (
  plans: readonly TargetPlan[],
  catalogue: SkillsCatalogue,
  shared: boolean
): void => {
  const rows = plans.flatMap((plan) => plan.findings.map((finding) => findingRow(plan, finding)))
  if (plans.every((plan) => failingCheckFindings(plan).length === 0)) {
    const edited = rows.map((text): CliLine => ({ glyph: 'warn', text }))
    printDocument([
      [
        ...successLines(plans, catalogue),
        ...(shared ? [{ text: SHARED_SKILLS_FOLDER_LINE } satisfies CliLine] : []),
      ],
      ...(edited.length > 0
        ? [
            [
              ...edited,
              { text: "Edited files are kept; 'sovrium skills --force' takes Sovrium's." },
            ],
          ]
        : []),
    ])
    return
  }
  return refuseCommand({
    headline: `The agent skills are not current for Sovrium ${catalogue.version} — nothing was written.`,
    detail: rows,
    guidance:
      "Run 'sovrium skills' to bring them up to date; it keeps an edited file unless\n" +
      'you pass --force. A foreign directory has to be renamed first.',
  })
}

export interface SkillsCommandOptions {
  /** `--output <dir>` — project root. Defaults to the current directory. */
  readonly outputDir?: string
  /** `--target <value>` — the RAW string; this command owns the refusal. */
  readonly target?: string
  readonly check?: boolean
  readonly force?: boolean
}

/** With no `--target`, both folders: a project `init` made holds both. */
const resolveTargets = (raw: string | undefined): readonly SkillsTarget[] => {
  const value = raw ?? 'all'
  if (value === 'all') return ['claude', 'agents']
  if (value === 'claude' || value === 'agents') return [value]
  return refuseCommand({
    headline: `Unknown --target "${value}".`,
    detail: [`Accepted: ${TARGET_VALUES.join(', ')}.`],
    guidance:
      'Pick where your agent reads skills from:\n' +
      '  claude  .claude/skills/ (Claude Code, Cursor)\n' +
      '  agents  .agents/skills/ (Codex, Copilot, Gemini CLI, OpenCode, Cursor)\n' +
      '  all     both (the default)',
  })
}

const planAll = async (
  catalogue: SkillsCatalogue,
  targets: readonly SkillsTarget[],
  projectDir: string,
  force: boolean
): Promise<readonly TargetPlan[]> =>
  Promise.all(
    targets.map(async (target) => planTarget(catalogue, { projectDir, target, force }))
  ).catch((error: unknown) => {
    return refuseCommand({
      headline: 'Could not read the skills ownership record — nothing was written.',
      detail: [error instanceof Error ? error.message : String(error)],
      guidance:
        'Restore it from version control, or delete it: the next run rebuilds it from\n' +
        'the files still equal to what this version ships.',
    })
  })

/**
 * The targets to plan: when both are asked for and `.claude/skills` links to
 * `.agents/skills`, the one folder is planned once, under the `claude` target
 * that also carries the agent file.
 */
const distinctTargets = async (
  targets: readonly SkillsTarget[],
  projectDir: string
): Promise<{ readonly targets: readonly SkillsTarget[]; readonly shared: boolean }> =>
  targets.length === 2 && (await sharesOneSkillsFolder(projectDir))
    ? { targets: ['claude'], shared: true }
    : { targets, shared: false }

/**
 * Handle `sovrium skills` — write, refresh or check the agent skills.
 *
 * Plans every target before writing any, so a refusal in one directory leaves
 * both untouched: with no `--target` (both folders) or `--target all`, the run
 * either succeeds everywhere or writes nothing.
 */
export const handleSkillsCommand = async (options: SkillsCommandOptions = {}): Promise<void> => {
  const projectDir = options.outputDir ?? process.cwd()
  const { targets, shared } = await distinctTargets(resolveTargets(options.target), projectDir)
  const force = options.force === true
  const catalogue = await loadSkillsCatalogue(projectDir)
  if (isDevStamp(catalogue.version)) printStderr(devStampNotice(catalogue.version))
  const plans = await planAll(catalogue, targets, projectDir, force)

  if (options.check === true) {
    reportCheck(plans, catalogue, shared)
    return
  }
  if (plans.some((plan) => blockingFindings(plan).length > 0)) return refuse(plans)

  await Promise.all(plans.map(applyPlan)).catch((error: unknown) => {
    return refuseCommand({
      headline: `Could not write the agent skills into ${projectDir}.`,
      detail: [error instanceof Error ? error.message : String(error)],
      guidance:
        'Check the directory exists and is writable, or pass a different one with\n' +
        '  sovrium skills --output <dir>',
    })
  })
  await reportWritten(plans, catalogue, projectDir, shared)
}

/** The flags `sovrium skills` reads beyond the shared ones. */
export const skillsFlags = defineFlags({ target: flag.value('--target') })

/** `sovrium skills`, as the dispatcher runs it. */
export const skillsCommand = withFlagsAsync(skillsFlags, ({ flags, ...args }) =>
  handleSkillsCommand({
    outputDir: args.outputPath,
    target: flags.target,
    check: args.check ?? false,
    force: args.forceFlag,
  })
)
