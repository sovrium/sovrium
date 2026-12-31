/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The additive support files every `sovrium init` scaffold receives beside its
 * config, whatever road made it: `.gitignore`, `.env.example`, `public/`, the
 * agent skills and the project's notes. Each writer leaves an existing file
 * verbatim and reports whether it wrote one.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ENV_EXAMPLE_CONTENT } from '@/cli/commands/env-example-template'
import { writeProjectNotes } from '@/cli/commands/init/project-notes'
import { PUBLIC_README_BODY } from '@/cli/commands/init/scaffold-content'
import { writeSkillsForScaffold } from '@/cli/commands/skills-scaffold'
import type { ProjectRoad } from '@/cli/commands/init/product-record'

/**
 * Generate default `.gitignore` content for a sovrium project.
 *
 * `.sovrium/` is the consolidated runtime data dir — the zero-config SQLite
 * database, the server lock file, and local file-storage uploads all nest under
 * it (relocatable via the `SOVRIUM_DATA_DIR` env var), so a single entry keeps a
 * fresh project's working tree clean. `.env*` is ignored because it may hold
 * secrets (`DATABASE_URL`, `AUTH_SECRET`, S3 keys).
 */
const generateGitignore = (): string =>
  [
    '# Sovrium runtime data (SQLite database, server lock file, file uploads).',
    '# Relocatable via the SOVRIUM_DATA_DIR env var.',
    '.sovrium/',
    '',
    '# Environment variables (may contain secrets)',
    '.env',
    '.env.local',
    '',
  ].join('\n')

/**
 * Write a `.gitignore` to the target directory unless one already exists.
 *
 * Never clobbers a project's existing `.gitignore` (even under `--force`, which
 * only governs `app.yaml`) — `init` is additive for files it does not own.
 * Returns whether a new file was written, so the caller can report it.
 */
const writeGitignoreIfMissing = async (targetDir: string): Promise<boolean> => {
  const gitignorePath = join(targetDir, '.gitignore')
  if (await Bun.file(gitignorePath).exists()) return false
  await writeFile(gitignorePath, generateGitignore())
  return true
}

/**
 * Scaffold `public/.gitkeep` and `public/README.md` next to `app.yaml`,
 * additive — never clobbers an existing file (mirrors `.gitignore` /
 * `.env.example` rules). Returns the relative paths created so the caller can
 * report them.
 */
const writePublicDirIfMissing = async (targetDir: string): Promise<readonly string[]> => {
  const publicDir = join(targetDir, 'public')
  await mkdir(publicDir, { recursive: true })

  // Resolve each file's existence + plant, then compose the report list
  // immutably (no array.push — functional/immutable-data). Both writes are
  // independent so they run in parallel.
  const gitkeepPath = join(publicDir, '.gitkeep')
  const readmePath = join(publicDir, 'README.md')
  const [wroteGitkeep, wroteReadme] = await Promise.all([
    Bun.file(gitkeepPath)
      .exists()
      .then(async (exists) => {
        if (exists) return false
        await writeFile(gitkeepPath, '')
        return true
      }),
    Bun.file(readmePath)
      .exists()
      .then(async (exists) => {
        if (exists) return false
        await writeFile(readmePath, PUBLIC_README_BODY)
        return true
      }),
  ])
  return [...(wroteGitkeep ? [gitkeepPath] : []), ...(wroteReadme ? [readmePath] : [])]
}

/**
 * Write a `.env.example` to the target directory unless one already exists.
 *
 * Additive like `.gitignore` — `init` never clobbers a file it does not own
 * (even under `--force`, which only governs `app.yaml`). The content is the
 * canonical, eco-defaulted reference shared with the repo-root `.env.example`
 * (see `@/cli/commands/env-example-template`). Returns whether a new file was written.
 */
const writeEnvExampleIfMissing = async (targetDir: string): Promise<boolean> => {
  const envExamplePath = join(targetDir, '.env.example')
  if (await Bun.file(envExamplePath).exists()) return false
  await writeFile(envExamplePath, ENV_EXAMPLE_CONTENT)
  return true
}

/**
 * Write the files every project gets, whatever road made it, unless they
 * already exist, reporting each one created: `.gitignore`, `.env.example`,
 * `public/` for a web-facing scaffold, the agent skills in `.claude/skills/`
 * and `.agents/skills/`, and the portable notes (`AGENTS.md`, `CLAUDE.md`,
 * `.mcp.json`, `PRODUCT.md`).
 *
 * Every road funnels through here: bare, `--template`, a remote template,
 * `--from-url`, `--from-bundle` and `--from`. All of it is add-only: a file
 * that is there is kept byte for byte, `--force` included, which governs the
 * config alone.
 */
export const scaffoldSupportFiles = async (
  targetDir: string,
  isWebFacing: boolean,
  road: ProjectRoad,
  nameHint?: string
): Promise<readonly string[]> => {
  const wroteGitignore = await writeGitignoreIfMissing(targetDir)
  const wroteEnvExample = await writeEnvExampleIfMissing(targetDir)
  const publicCreated = isWebFacing ? await writePublicDirIfMissing(targetDir) : []
  const skillsCreated = await writeSkillsForScaffold(targetDir)
  const notesCreated = await writeProjectNotes(targetDir, road, nameHint)

  return [
    ...(wroteGitignore ? [join(targetDir, '.gitignore')] : []),
    ...(wroteEnvExample ? [join(targetDir, '.env.example')] : []),
    ...publicCreated,
    ...skillsCreated,
    ...notesCreated,
  ]
}
