/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join, sep } from 'node:path'
import {
  agentDirFor,
  agentWritesForScaffold,
  entryKind,
  MANIFEST_FILENAME,
  parseManifest,
  readManifestText,
  recordedWith,
  renderManifest,
  type CatalogueFile,
} from '@/cli/commands/skills-agent-file'
import {
  applyPlan,
  loadSkillsCatalogue,
  TARGET_SEGMENTS,
  type SkillsCatalogue,
  type SkillsTarget,
} from '@/cli/commands/skills-files'
import {
  rootEscapesProject,
  SHARED_SKILLS_FOLDER_LINE,
  sharesOneSkillsFolder,
} from '@/cli/commands/skills-symlinks'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { devStampNotice, isDevStamp } from '@/infrastructure/process/build-stamp'

/**
 * The add-only writer `sovrium init` calls: the binary's skills into both
 * skills folders of a new project, never over anything already there. The verb
 * itself (`sovrium skills`) plans and refreshes through `skills-files.ts`.
 */

/** The skill files `init` may add: every skill whose directory is absent, links reported. */
const skillWritesForScaffold = async (
  catalogue: SkillsCatalogue,
  dir: string,
  label: string
): Promise<{ readonly writes: readonly CatalogueFile[]; readonly count: number }> => {
  const kinds = await Promise.all(
    catalogue.skills.map(async ({ name }) => ({ name, kind: await entryKind(join(dir, name)) }))
  )
  for (const { name } of kinds.filter(({ kind }) => kind === 'link')) {
    printStderr(
      `Skipped agent skill ${name}: ${label}/${name} is a symlink, and Sovrium never writes through one.`
    )
  }
  const skipped = new Set(kinds.filter(({ kind }) => kind !== 'absent').map(({ name }) => name))
  return {
    writes: catalogue.files.filter((file) => !skipped.has(file.path.split('/')[0] ?? '')),
    count: catalogue.skills.length - skipped.size,
  }
}

/**
 * Write one target's skills into a freshly scaffolded project, ADD-ONLY; the
 * `claude` target also writes the agent file into `.claude/agents/`.
 */
/** Whether a target's skills root or record leads outside the project; said once on stderr. */
const unsafeScaffoldRoot = async (
  projectDir: string,
  dir: string,
  label: string
): Promise<boolean> => {
  const unsafe =
    (await rootEscapesProject(projectDir, dir)) ||
    (await entryKind(join(dir, MANIFEST_FILENAME))) === 'link'
  if (unsafe) {
    printStderr(
      `Skipped the agent skills: ${label} or its record is a symlink leading outside the ` +
        "project, and Sovrium never writes through one. Run 'sovrium skills' once it is fixed."
    )
  }
  return unsafe
}

/** The summary entries of one target written into a scaffold. */
const scaffoldSummary = (
  dir: string,
  count: number,
  wroteSkills: boolean,
  agentPaths: readonly string[]
): readonly string[] => [
  ...(wroteSkills ? [`${dir}${sep} (${count} agent skill${count === 1 ? '' : 's'})`] : []),
  ...agentPaths,
]

const writeTargetForScaffold = async (
  catalogue: SkillsCatalogue,
  projectDir: string,
  target: SkillsTarget
): Promise<readonly string[]> => {
  const dir = join(projectDir, ...TARGET_SEGMENTS[target])
  const label = TARGET_SEGMENTS[target].join('/')
  if (await unsafeScaffoldRoot(projectDir, dir, label)) return []
  const { writes, count } = await skillWritesForScaffold(catalogue, dir, label)
  const agentDir = agentDirFor(dir)
  const agents = target === 'claude' ? catalogue.agents : []
  const agentWrites = await agentWritesForScaffold(agentDir, agents)
  if (writes.length === 0 && agentWrites.length === 0) return []

  const existing = await readManifestText(dir)
    .then((text) => parseManifest(dir, text))
    .catch(() => undefined)
  await applyPlan({
    target,
    dir,
    label,
    writes,
    removals: [],
    agentDir,
    agentWrites,
    agentRemovals: [],
    keptRetired: [],
    keptEdited: [],
    findings: [],
    manifestText: renderManifest(
      catalogue.version,
      target,
      recordedWith(existing?.files, writes),
      target === 'claude' ? recordedWith(existing?.agents, agentWrites) : undefined
    ),
    manifestCurrent: false,
  })
  return scaffoldSummary(
    dir,
    count,
    writes.length > 0,
    agentWrites.map((file) => join(agentDir, file.path))
  )
}

/**
 * Write the skills into a freshly scaffolded project, ADD-ONLY, in both
 * folders: `.claude/skills/` (Claude Code) and `.agents/skills/` (Codex, Cursor,
 * GitHub Copilot, Gemini CLI, OpenCode), each with its own record, and the
 * agent file once, under `.claude/agents/`.
 *
 * `sovrium init` never overwrites: a skill whose directory already exists is
 * skipped whole (it may be the person's own, and mixing Sovrium's references
 * into it would make it neither). A skill directory that is a symlink — dangling
 * or not — is skipped and reported, never written through, and a whole target
 * is skipped when its skills root or record leads outside the project. When
 * `.claude/skills` links to `.agents/skills`, the one folder is written once,
 * under one record, and a line says so.
 *
 * @returns One summary entry per skills folder written, unless every skill was
 *          already present — thirty reference files would drown the init
 *          banner — then one per agent file written.
 */
export const writeSkillsForScaffold = async (projectDir: string): Promise<readonly string[]> => {
  const catalogue = await loadSkillsCatalogue(projectDir)
  const shared = await sharesOneSkillsFolder(projectDir)
  if (shared) printStderr(SHARED_SKILLS_FOLDER_LINE)
  const targets: readonly SkillsTarget[] = shared ? ['claude'] : ['claude', 'agents']
  const written = await targets.reduce<Promise<readonly string[]>>(
    async (previous, target) => [
      ...(await previous),
      ...(await writeTargetForScaffold(catalogue, projectDir, target)),
    ],
    Promise.resolve([])
  )
  if (written.length > 0 && isDevStamp(catalogue.version)) {
    printStderr(devStampNotice(catalogue.version))
  }
  return written
}
