/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium init --ci-workflow github|[internal ref]|gitlab`: one workflow file that
 * validates every push, previews every other branch, deploys the default
 * branch and removes a branch's preview when the branch is deleted.
 *
 * The file names each key by its secret only and never holds a value: the
 * deploy step reads `SOVRIUM_API_KEY`, the preview steps
 * `SOVRIUM_PREVIEW_API_KEY`, each in that step's own environment; the cloud is
 * a forge variable (`SOVRIUM_HOST`), empty for the default one. A branch name reaches the shell through an environment
 * variable, never pasted into the script, so a branch named like a command
 * stays a name. An existing workflow file is never overwritten without
 * `--force`.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { refuseCommand } from '@/cli/runtime/run-command'

/** The forges a workflow is written for, and where each one reads it. */
export const CI_WORKFLOW_PATHS = {
  github: '.github/workflows/sovrium.yml',
  forgejo: '.forgejo/workflows/sovrium.yml',
  gitlab: '.gitlab-ci.yml',
} as const

export type CiForge = keyof typeof CI_WORKFLOW_PATHS

const FORGES = Object.keys(CI_WORKFLOW_PATHS) as readonly CiForge[]

/** The forge `--ci-workflow` names, or the refusal naming the three it writes. */
export const ciForgeOf = (value: string | undefined): CiForge => {
  if (value !== undefined && (FORGES as readonly string[]).includes(value)) {
    return value as CiForge
  }
  return refuseCommand({
    headline:
      value === undefined
        ? '--ci-workflow is given no forge — nothing was written.'
        : `--ci-workflow does not know the forge "${value}" — nothing was written.`,
    guidance: `Name one of ${FORGES.join(', ')}, for example 'sovrium init --ci-workflow github'.`,
  })
}

/** What every workflow is written from: the config it validates and the version it installs. */
export interface CiWorkflowInputs {
  readonly configFile: string
  readonly version: string
}

const header = (forge: CiForge, { version }: CiWorkflowInputs): readonly string[] => [
  `# Written by 'sovrium init --ci-workflow ${forge}' (Sovrium ${version}).`,
  '# Validates every push, previews every other branch, deploys the default branch,',
  "# and removes a branch's preview when the branch is deleted.",
  '#',
  ...(forge === 'gitlab'
    ? [
        '# Set two CI/CD variables: SOVRIUM_API_KEY, a key for production, protected and',
        '# scoped to the environment production, so only the deploy job of a protected',
        '# branch reads it; and SOVRIUM_PREVIEW_API_KEY, a second key used for previews.',
        '# Set SOVRIUM_APP to the app slug (the preview removal runs without a checkout),',
        '# and SOVRIUM_HOST when your cloud is not the default one.',
      ]
    : [
        '# Set two secrets: SOVRIUM_API_KEY, a key for production, read only by the',
        '# deploy step (on GitHub, keep it in an environment named production limited',
        '# to the default branch), and SOVRIUM_PREVIEW_API_KEY, a second key read only',
        '# by the preview steps. Set the variable SOVRIUM_HOST when your cloud is not',
        '# the default one.',
      ]),
]

/** actions/checkout v4.2.2, pinned by its full commit. */
const CHECKOUT = 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2'

/** The steps every job opens with: the checkout and the pinned installer, which hold no secret. */
const setupSteps = (version: string, withCheckout = true): readonly string[] => [
  ...(withCheckout ? [`      - uses: ${CHECKOUT}`] : []),
  '      - name: Install Sovrium',
  '        run: |',
  `          curl -fsSL https://sovrium.com/install | sh -s -- --version ${version} --no-modify-path`,
  '          echo "$HOME/.sovrium/bin" >> "$GITHUB_PATH"',
]

/** A step reading one key, from the secret `secret`, in its own env and nowhere else. */
const keyedStep = (
  name: string,
  secret: 'SOVRIUM_API_KEY' | 'SOVRIUM_PREVIEW_API_KEY',
  branch: string | undefined,
  run: string
): readonly string[] => [
  `      - name: ${name}`,
  '        env:',
  `          SOVRIUM_API_KEY: \${{ secrets.${secret} }}`,
  ...(branch === undefined ? [] : [`          BRANCH: ${branch}`]),
  `        run: ${run}`,
]

/** One job: its condition, its setup, its own steps, and an environment when it has one. */
const actionsJob = (
  name: string,
  spec: {
    readonly runner: string
    readonly condition: string
    readonly needs?: string
    readonly environment?: string
    readonly steps: readonly string[]
  }
): readonly string[] => [
  `  ${name}:`,
  `    runs-on: ${spec.runner}`,
  `    if: ${spec.condition}`,
  ...(spec.needs === undefined ? [] : [`    needs: ${spec.needs}`]),
  ...(spec.environment === undefined ? [] : [`    environment: ${spec.environment}`]),
  '    steps:',
  ...spec.steps,
  '',
]

/** The condition of a job a branch push runs. */
const PUSH = "github.event_name == 'push'"

/** The preview jobs: one per pushed branch, and its removal when the branch is deleted. */
const previewJobs = (runner: string, configFile: string, setup: readonly string[]) => [
  ...actionsJob('preview', {
    runner,
    condition: `${PUSH} && github.ref_name != github.event.repository.default_branch`,
    needs: 'validate',
    steps: [
      ...setup,
      ...keyedStep(
        'Preview this branch',
        'SOVRIUM_PREVIEW_API_KEY',
        '${{ github.ref_name }}',
        `sovrium preview --branch "$BRANCH" --ci ${configFile}`
      ),
    ],
  }),
  ...actionsJob('remove-preview', {
    runner,
    condition: "github.event_name == 'delete' && github.event.ref_type == 'branch'",
    steps: [
      ...setup,
      ...keyedStep(
        "Remove the deleted branch's preview",
        'SOVRIUM_PREVIEW_API_KEY',
        '${{ github.event.ref }}',
        `sovrium preview --branch "$BRANCH" --delete --ci ${configFile}`
      ),
    ],
  }),
]

/** The four jobs: validate every push, deploy the default branch, preview the others, remove a deleted branch's. */
const actionsJobs = (runner: string, { configFile, version }: CiWorkflowInputs) => {
  const setup = setupSteps(version)
  return [
    ...actionsJob('validate', {
      runner,
      condition: PUSH,
      steps: [...setup, '      - name: Validate', `        run: sovrium validate ${configFile}`],
    }),
    ...actionsJob('deploy', {
      runner,
      condition: `${PUSH} && github.ref_name == github.event.repository.default_branch`,
      needs: 'validate',
      environment: 'production',
      steps: [
        ...setup,
        ...keyedStep(
          'Deploy the default branch',
          'SOVRIUM_API_KEY',
          undefined,
          `sovrium deploy --ci ${configFile}`
        ),
      ],
    }),
    ...previewJobs(runner, configFile, setup),
  ]
}

/**
 * GitHub Actions, and [internal ref] Actions, which reads the same syntax. Each key
 * reaches only the step that uses it; actions are pinned by commit; the
 * workflow reads the repository only, runs on branch pushes (a tag deploys
 * nothing) and keeps one run per branch and event, a newer one cancelling the
 * older.
 */
const actionsWorkflow = (
  forge: 'github' | 'forgejo',
  inputs: CiWorkflowInputs,
  runner: string
): string =>
  [
    ...header(forge, inputs),
    'name: Sovrium',
    '',
    'on:',
    '  push:',
    "    branches: ['**']",
    '  delete:',
    '',
    'permissions:',
    '  contents: read',
    '',
    'concurrency:',
    '  group: sovrium-${{ github.event_name }}-${{ github.event.ref }}',
    '  cancel-in-progress: true',
    '',
    'env:',
    '  SOVRIUM_HOST: ${{ vars.SOVRIUM_HOST }}',
    '',
    'jobs:',
    ...actionsJobs(runner, inputs),
  ].join('\n')

/** One GitLab job on the Sovrium image of `version`: its script, its extra keys, its rules. */
const gitlabJob = (
  version: string,
  rule: readonly string[],
  script: readonly string[],
  extra: readonly string[] = []
): readonly string[] => [
  '  image:',
  `    name: ghcr.io/sovrium/sovrium:${version}`,
  "    entrypoint: ['']",
  '  script:',
  ...script.map((line) => `    - ${line}`),
  ...extra,
  '  rules:',
  ...rule.map((line, index) => (index === 0 ? `    - ${line}` : `      ${line}`)),
]

/**
 * GitLab CI. Every job runs on the Sovrium image of the pinned release, so no
 * installer runs. A branch's preview is an environment whose stop job GitLab
 * runs when the branch is deleted; that job checks nothing out (the branch is
 * gone) and names the app with `--app`. The deploy job runs in the
 * environment `production` and its resource group, so two deploys never run
 * at once; the production key is a protected variable scoped to that
 * environment, read only by that job on a protected branch; the preview jobs
 * read the preview key.
 */
const gitlabWorkflow = (inputs: CiWorkflowInputs): string => {
  const { configFile, version } = inputs
  const job = (rule: readonly string[], script: readonly string[], extra?: readonly string[]) =>
    gitlabJob(version, rule, script, extra)
  const previewKey = ['  variables:', '    SOVRIUM_API_KEY: $SOVRIUM_PREVIEW_API_KEY']
  return [
    ...header('gitlab', inputs),
    'validate:',
    ...job(['if: $CI_COMMIT_BRANCH'], [`sovrium validate ${configFile}`]),
    '',
    'deploy:',
    '  needs: [validate]',
    '  resource_group: production',
    ...job(
      ['if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'],
      [`sovrium deploy --ci ${configFile}`],
      ['  environment:', '    name: production']
    ),
    '',
    'preview:',
    '  needs: [validate]',
    ...previewKey,
    ...job(
      ['if: $CI_COMMIT_BRANCH && $CI_COMMIT_BRANCH != $CI_DEFAULT_BRANCH'],
      [`sovrium preview --branch "$CI_COMMIT_REF_NAME" --ci ${configFile}`],
      ['  environment:', '    name: preview/$CI_COMMIT_REF_SLUG', '    on_stop: remove-preview']
    ),
    '',
    'remove-preview:',
    '  variables:',
    '    GIT_STRATEGY: none',
    '    SOVRIUM_API_KEY: $SOVRIUM_PREVIEW_API_KEY',
    ...job(
      ['if: $CI_COMMIT_BRANCH && $CI_COMMIT_BRANCH != $CI_DEFAULT_BRANCH', 'when: manual'],
      ['sovrium preview --branch "$CI_COMMIT_REF_NAME" --delete --ci --app "$SOVRIUM_APP"'],
      ['  environment:', '    name: preview/$CI_COMMIT_REF_SLUG', '    action: stop']
    ),
    '',
  ].join('\n')
}

/** The workflow file's text for `forge`. */
export const ciWorkflowText = (forge: CiForge, inputs: CiWorkflowInputs): string => {
  if (forge === 'gitlab') return gitlabWorkflow(inputs)
  return actionsWorkflow(forge, inputs, forge === 'github' ? 'ubuntu-latest' : 'docker')
}

/**
 * Write the workflow into `targetDir`, refusing an existing file (naming it)
 * unless `force`. Returns the path written.
 */
export const writeCiWorkflow = async (
  targetDir: string,
  forge: CiForge,
  inputs: CiWorkflowInputs & { readonly force: boolean }
): Promise<string> => {
  const relative = CI_WORKFLOW_PATHS[forge]
  const path = join(targetDir, relative)
  if (!inputs.force && (await Bun.file(path).exists())) {
    return refuseCommand({
      headline: `${relative} already exists — nothing was written.`,
      guidance: 'Keep it, or pass --force to replace it with a new workflow.',
    })
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, ciWorkflowText(forge, inputs))
  return path
}
