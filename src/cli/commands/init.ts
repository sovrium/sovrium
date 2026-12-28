/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { printCodeNotice } from '@/cli/commands/init/code-notice'
import {
  BLANK_APP_LANGUAGES,
  isBlankAppLanguage,
  scaffoldDefault,
  type BlankAppLanguage,
} from '@/cli/commands/init/default-scaffold'
import { assertNotABundleUrl } from '@/cli/commands/init/from-bundle-source'
import {
  isWebFacingTemplate,
  localTemplateName,
  scaffoldFromTemplate,
  scaffoldedTemplateName,
} from '@/cli/commands/init/from-template'
import { assertForkableUrl, type ForkedConfig } from '@/cli/commands/init/from-url'
import {
  assertFromUrlAlone,
  fetchPinnedConfig,
  inspectFromUrl,
} from '@/cli/commands/init/from-url-inspect'
import { writeForkedConfig } from '@/cli/commands/init/from-url-provenance'
import { initGitRepository } from '@/cli/commands/init/git'
import { resolveInitFolder } from '@/cli/commands/init/home-guard'
import { printInitSummary } from '@/cli/commands/init/init-summary'
import { projectRoadFor, type ProjectRoad } from '@/cli/commands/init/product-record'
import { writeProjectNotes } from '@/cli/commands/init/project-notes'
import {
  isRemoteTemplateRef,
  scaffoldFromRemoteTemplate,
  stopPartlyWritten,
} from '@/cli/commands/init/remote-template'
import {
  writeEnvExampleIfMissing,
  writeGitignoreIfMissing,
  writePublicDirIfMissing,
} from '@/cli/commands/init/support-files'
import { demoNotice } from '@/cli/commands/init/template-demo'
import { writeSkillsForScaffold } from '@/cli/commands/skills-scaffold'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { refuseCommand, stopCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import { printDocument, printStderr } from '@/infrastructure/logging/cli-output'
import type { ForkTarget } from '@/cli/commands/init/from-url-format'

/** What `index.ts` hands `handleInitCommand` from the parsed command line. */
export interface InitCommandOptions {
  readonly templateName?: string
  readonly outputDir?: string
  readonly positionalDir?: string
  readonly forceFlag?: boolean
  readonly appName?: string
  /** `--typescript` — a typed `app.ts` instead of `app.yaml`; refused beside `--template`. */
  readonly typescript?: boolean
  /**
   * `--git` — initialise a repository and land one commit over the scaffold.
   *
   * Runs LAST, after the support files, so the `.gitignore` written alongside
   * them is already in place when the commit is staged. See `init/git.ts`.
   */
  readonly gitInit?: boolean
  /**
   * `--from-url <https://…>` — fork one published config document into the
   * project (`init/from-url.ts`); `--inspect` reports it and writes nothing,
   * `--expect-sha256` refuses any other bytes (`init/from-url-inspect.ts`).
   */
  readonly fromUrl?: string
  readonly inspect?: boolean
  readonly expectSha256?: string
  /** `--allow-code` — create a remote template that contains code. See `init/code-notice.ts`. */
  readonly allowCode?: boolean
  /** `--no-demo` — with `--template`, leave out the demo the template declares. See `init/template-demo.ts`. */
  readonly noDemo?: boolean
  /** `--language <code>` — a blank app's own words in that language. See `init/default-scaffold.ts`. */
  readonly language?: string
}

const assertNoConflict = async (targetPath: string, forceFlag: boolean): Promise<void> => {
  if (forceFlag) return
  const exists = await Bun.file(targetPath).exists()
  if (!exists) return
  return stopCommand(1, `Error: ${targetPath} already exists (use --force to overwrite)`)
}

/** The config filename known before any fetch; a fork whose path names no format has none yet. */
const knownConfigName = (forkTarget: ForkTarget | undefined, typescript: boolean) =>
  forkTarget ? forkTarget.filename : configFilenameFor(typescript)

/**
 * The forked-config scaffold: the published bytes verbatim and its provenance.
 * The brief and the other notes every project gets follow in
 * {@link scaffoldSupportFiles}, as on every road.
 */
const scaffoldFromUrl = async (
  forked: ForkedConfig,
  targetDir: string
): Promise<readonly string[]> => {
  const written = await writeForkedConfig(forked, targetDir)
  printCodeNotice(forked.code, 'This project contains code — read it before you start it.')
  return written
}

/**
 * Run the one scaffold strategy the invocation selected, and report what it
 * created so the caller can render a single document.
 *
 * The remote path returns nothing: it lives in `init/remote-template.ts` and
 * prints its own summary line before this banner, as stream narration.
 */
const scaffoldTree = async (params: {
  readonly templateName: string | undefined
  readonly targetDir: string
  readonly forceFlag: boolean
  readonly appName: string | undefined
  readonly typescript: boolean
  readonly forked: ForkedConfig | undefined
  readonly allowCode: boolean
  readonly demo: boolean
  readonly language: BlankAppLanguage | undefined
}): Promise<readonly string[]> => {
  const { templateName, targetDir, forceFlag, appName, typescript, forked, allowCode, demo } =
    params
  if (forked) return scaffoldFromUrl(forked, targetDir)
  if (templateName && isRemoteTemplateRef(templateName)) {
    // Remote-shaped refs (`owner/repo`, `gh:…`, GitHub URLs, optional #ref)
    // fetch from GitHub; bare names stay embedded-only (offline).
    // A published repository carries no template.yaml, so it declares no demo.
    if (!demo) printStderr(demoNotice(templateName))
    await scaffoldFromRemoteTemplate(templateName, targetDir, { forceFlag, allowCode })
    return []
  }
  if (templateName) return scaffoldFromTemplate(templateName, targetDir, { forceFlag, demo })
  return scaffoldDefault(targetDir, appName, typescript, params.language)
}

/** The language `--language` names, refused when a blank app cannot be written in it. */
const blankLanguageOf = (code: string | undefined): BlankAppLanguage | undefined => {
  if (code === undefined || isBlankAppLanguage(code)) return code
  return refuseCommand({
    headline: `Cannot write a new app in "${code}".`,
    detail: [`A new app can be written in: ${Object.keys(BLANK_APP_LANGUAGES).join(', ')}.`],
    guidance: 'Name one of them:\n  sovrium init --language fr',
  })
}

/**
 * Refuse `--typescript` alongside `--template`, naming both.
 *
 * A template ships its own `app.yaml`, so there is no honest way to satisfy
 * both flags: writing an `app.ts` next to the template's config would leave one
 * of them permanently shadowed, and ignoring `--typescript` would report
 * success for a flag that did nothing. Refusing is the only answer that does
 * not silently discard part of the request.
 */
const assertFlagsCompatible = (
  templateName: string | undefined,
  typescript: boolean,
  noDemo: boolean
): void => {
  if (noDemo && templateName === undefined) {
    return refuseCommand({
      headline: 'Cannot use --no-demo without --template.',
      detail: [
        'A demo is declared by a template, so a scaffold without one has no demo to leave out.',
      ],
      guidance:
        'Name the template whose demo to leave out:\n  sovrium init --template <name> --no-demo',
    })
  }
  if (!typescript || templateName === undefined) return
  return refuseCommand({
    headline: 'Cannot combine --typescript with --template.',
    detail: [
      `The "${templateName}" template ships its own app.yaml, which would shadow a`,
      'generated app.ts — Sovrium resolves app.yaml before app.ts.',
    ],
    guidance:
      'Scaffold the template, then convert its config by hand:\n' +
      `  sovrium init --template ${templateName}\n` +
      '  sovrium types',
  })
}

/**
 * The config file this invocation will write.
 *
 * Hoisted out of `handleInitCommand` (rather than inlined as a ternary) to keep
 * that function under the per-function complexity cap.
 */
const configFilenameFor = (typescript: boolean): string => (typescript ? 'app.ts' : 'app.yaml')

/** `sovrium init`: `--from-url … --inspect` writes nothing; every other form scaffolds a project. */
export const handleInitCommand = async (options: InitCommandOptions = {}): Promise<void> =>
  options.inspect === true && options.fromUrl !== undefined
    ? inspectFromUrl({ ...options, fromUrl: options.fromUrl })
    : scaffoldProject(options)

/** A remote template is already copied when a support file fails: say the project is not complete. */
const stopUnfinished = (error: unknown, template: string | undefined, dir: string): never => {
  if (template !== undefined && isRemoteTemplateRef(template)) return stopPartlyWritten(error, dir)
  throw error
}

const scaffoldProject = async (options: InitCommandOptions): Promise<void> => {
  const { outputDir, positionalDir, appName } = options
  // An old `sovrium/<name>-template` address is a local alias: read it first.
  const templateName = localTemplateName(options.templateName)
  // `=== true` rather than a destructuring default: a default counts as a
  // branch against this function's complexity budget, and it is already at it.
  const forceFlag = options.forceFlag === true
  const typescript = options.typescript === true
  const targetDir = positionalDir || outputDir || process.cwd()

  assertFlagsCompatible(templateName, typescript, options.noDemo === true)
  const language = blankLanguageOf(options.language)
  assertFromUrlAlone(options.fromUrl, templateName, typescript)

  // Pure refusals (scheme, a remote `.ts`, a bundle's address) before any request or write.
  const forkTarget = options.fromUrl
    ? assertForkableUrl(assertNotABundleUrl(options.fromUrl))
    : undefined

  // The conflict check follows the config file this invocation will actually
  // write — otherwise `init --typescript` in a directory holding an `app.ts`
  // would check `app.yaml`, find nothing, and overwrite the author's config.
  // A fork whose path names no format learns its filename from the response.
  const knownName = knownConfigName(forkTarget, typescript)
  if (knownName) await assertNoConflict(join(targetDir, knownName), forceFlag)

  // Fetched, size-checked and DECODED before the first write. A rejected fork
  // leaves nothing behind by construction rather than through a cleanup path
  // that has to be right.
  const forked =
    options.fromUrl && forkTarget
      ? await fetchPinnedConfig(options.fromUrl, forkTarget.format, options.expectSha256)
      : undefined
  if (forked) await assertNoConflict(join(targetDir, forked.filename), forceFlag)

  await mkdir(targetDir, { recursive: true })

  const scaffolded = await scaffoldTree({
    templateName,
    targetDir,
    forceFlag,
    appName,
    typescript,
    forked,
    allowCode: options.allowCode === true,
    demo: options.noDemo !== true,
    language,
  })

  // Scaffold the additive support files (`.gitignore`, `.env.example`,
  // `public/`) the project doesn't already own.
  const supportFiles = await scaffoldSupportFiles(
    targetDir,
    isWebFacingTemplate(templateName),
    projectRoadFor(templateName, forked !== undefined, options.noDemo !== true),
    appName
  ).catch((error: unknown) => stopUnfinished(error, templateName, targetDir))

  // AFTER the support files: the commit below stages what is on disk, and the
  // `.gitignore` those files include is what keeps `.sovrium/` and `.env` out
  // of it.
  if (options.gitInit === true) await initGitRepository(targetDir)

  const shown = templateName === undefined ? undefined : scaffoldedTemplateName(templateName)
  printInitSummary([...scaffolded, ...supportFiles], targetDir, shown)
}

/**
 * Write the files every project gets, whatever road made it, unless they
 * already exist, reporting each one created: `.gitignore`, `.env.example`,
 * `public/` for a web-facing scaffold, the agent skills in `[internal ref]`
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

/** The flags `sovrium init` reads beyond the shared ones. */
export const initFlags = defineFlags({
  typescript: flag.switch('--typescript'),
  gitInit: flag.switch('--git'),
  fromUrl: flag.value('--from-url'),
  fromBundle: flag.value('--from-bundle'),
  expectSha256: flag.value('--expect-sha256'),
  inspect: flag.switch('--inspect'),
  withDemoData: flag.switch('--with-demo-data'),
  allowCode: flag.switch('--allow-code'),
  noDemo: flag.switch('--no-demo'),
  language: flag.value('--language'),
  from: flag.value('--from'),
  tokenEnv: flag.value('--token-env'),
  ciWorkflow: flag.named('--ci-workflow'),
})

/** The config files a project may already hold, in the order `sovrium start` discovers them. */
const PROJECT_CONFIG_FILES = ['app.yaml', 'app.yml', 'app.json', 'app.ts'] as const

/**
 * `--ci-workflow <forge>`: in a project that already holds a config, write the
 * workflow and nothing else; in a new directory, scaffold the project, then
 * write it beside. The forge is checked before anything is written.
 */
const initWithCiWorkflow = async (
  forgeName: string | undefined,
  options: InitCommandOptions & { readonly targetDir: string }
): Promise<void> => {
  const { ciForgeOf, writeCiWorkflow } = await import('@/cli/commands/init/ci-workflow')
  const forge = ciForgeOf(forgeName)
  const { targetDir } = options
  const held = await Promise.all(
    PROJECT_CONFIG_FILES.map(async (name) =>
      (await Bun.file(join(targetDir, name)).exists()) ? name : undefined
    )
  )
  const existing = held.find((name) => name !== undefined)
  if (existing === undefined) await handleInitCommand(options)
  const { getCurrentVersion } = await import('@/cli/commands/update')
  const path = await writeCiWorkflow(targetDir, forge, {
    configFile: existing ?? configFilenameFor(options.typescript === true),
    version: await getCurrentVersion(),
    force: options.forceFlag === true,
  })
  printDocument([[{ text: `Wrote the ${forge} workflow to ${path}.` }]])
}

/**
 * `sovrium init`, as the dispatcher runs it: `--from` starts from a tool's data,
 * `--from-bundle` opens a bundle, anything else scaffolds.
 */
export const initCommand = withFlagsAsync(initFlags, async ({ flags, ...args }) => {
  const givenDir = args.configFile ?? args.outputPath
  // `--inspect` writes nothing, so it needs no folder to be safe in.
  const targetDir = flags.inspect ? givenDir : await resolveInitFolder(givenDir)
  if (flags.ciWorkflow.given) {
    return initWithCiWorkflow(flags.ciWorkflow.value, {
      ...args,
      ...flags,
      outputDir: args.outputPath,
      positionalDir: targetDir,
      targetDir: targetDir ?? process.cwd(),
    })
  }
  if (flags.from !== undefined) {
    const { handleInitFromSource } = await import('@/cli/commands/init/from-source')
    return handleInitFromSource({
      ...flags,
      uri: flags.from,
      templateName: args.templateName,
      targetDir: targetDir ?? process.cwd(),
      forceFlag: args.forceFlag === true,
      gitInit: flags.gitInit,
    })
  }
  return flags.fromBundle !== undefined
    ? (await import('@/cli/commands/init/from-bundle')).handleInitFromBundle({
        ...args,
        ...flags,
        source: flags.fromBundle,
        targetDir,
      })
    : handleInitCommand({
        ...args,
        ...flags,
        outputDir: args.outputPath,
        positionalDir: targetDir,
      })
})
