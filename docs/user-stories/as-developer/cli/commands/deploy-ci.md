# `sovrium deploy --ci` — Deploy from the Team's Own CI

> **Feature Area**: CLI - Operations
> **Command**: `sovrium deploy [config] --ci [--app <slug>] [--yes] [--no-wait]`, `sovrium init [directory] --ci-workflow github|forgejo|gitlab [--force]`
> **Source**: `src/cli/commands/deploy.ts`, the shipping pipeline `src/cli/commands/deploy-ship.ts`, the deployment wait and the JSON-lines reporter `src/cli/commands/deploy-follow.ts`, the sign-in `src/cli/commands/cloud-sign-in.ts`, `src/cli/commands/init.ts` and the workflow writer `src/cli/commands/init/ci-workflow.ts`
> **API Routes** (on the host): those of `sovrium deploy` and of `sovrium preview --branch`
> **Wire contract**: the deploy contract of `US-CLI-COMMANDS-DEPLOY` (`src/domain/models/api/automations/automations.ts`); the branch-preview contract of `US-CLI-COMMANDS-PREVIEW` (`src/domain/models/api/automations/cloud/branch-preview.ts`)
> **E2E Specs**: `specs/cli/commands/deploy-ci.spec.ts` (stub cloud: `specs/cli/commands/fixtures/cloud-intake.ts`)
> **Decision**: DEC-1539 point 4 and its Amendments A1, A2 and A3
> **Parent story**: `US-CLI-COMMANDS-DEPLOY` (`deploy.md`), which holds the deploy itself
> **Status**: `[x]` Complete

---

## US-CLI-COMMANDS-DEPLOY-CI: Deploy from my team's own CI on every push

**As a** developer whose team reviews changes on git branches,
**I want to** have every push validated, every branch previewed and the main branch deployed by our own CI, without anyone typing a command,
**so that** a reviewer opens a working preview of each branch and what is merged goes live, with no Sovrium service listening to our forge.

### Behavior

1. **`--ci`: no prompt, machine-readable progress.** `sovrium deploy --ci` never asks a question: where a terminal would be asked to confirm, the command goes on exactly as it does without a terminal (a free address is created only with `--yes`). It prints one JSON object per line on standard output, each with an `event`: `started` (`app`, `host`), printed before the bundle is built, `uploaded` (`objectKey`), `state` (`deploymentId`, `status`) once per state the deployment enters, then exactly one of `live` (`deploymentId`, `url`), `accepted` (with `--no-wait`), `replaced` (`deploymentId`: the cloud replaced this deployment with a newer one, so a newer push is deploying), `failed` (`deploymentId`, `report`) or `error` (`code`, `message`). The human lines go to standard error. The exit code is `0` only after `live`, `accepted` or `replaced`.
2. **The credential.** The key comes from `SOVRIUM_API_KEY` (for the cloud named by `SOVRIUM_HOST`, `https://cloud.sovrium.com` when unset), or from the stored sign-in when the variable is unset, exactly as for every command that signs a call (`US-CLI-COMMANDS-LOGIN`): `--ci` changes the prompts and the output, not where the key comes from. With neither, the command prints `{"event":"error","code":"not-signed-in",…}` naming `SOVRIUM_API_KEY`, exits `1`, and builds and sends nothing.
3. **The key is never printed.** No line, human or JSON, holds the key; it is sent only to the cloud it belongs to.
4. **A failure is a non-zero exit.** A deployment the cloud marks `failed` ends with the `failed` line carrying the cloud's report, and exit `1`; any refusal of the parent story (an invalid config, a missing variable, an unknown app) ends with an `error` line naming it, and exit `1`.
5. **`sovrium init --ci-workflow <forge>` writes the workflow.** The flag is not `--ci`, which takes no value on `deploy` and `preview`. `github` writes `.github/workflows/sovrium.yml`, `forgejo` writes `.forgejo/workflows/sovrium.yml`, `gitlab` writes `.gitlab-ci.yml`. The workflow installs the version of Sovrium that wrote it, then on every push runs `sovrium validate`; on the main branch it runs `sovrium deploy --ci`; on any other branch `sovrium preview --branch <branch> --ci` (`US-CLI-COMMANDS-PREVIEW`); and when a branch is deleted, `sovrium preview --branch <branch> --delete --ci`. It never holds a value. The key reaches only the steps that use it, each through its own step `env`: the deploy step reads the secret `SOVRIUM_API_KEY`, the preview steps the secret `SOVRIUM_PREVIEW_API_KEY`. A GitHub or Forgejo workflow declares `permissions: contents: read`, pins every action by its full commit SHA (the version as a comment), runs on branch pushes only (`branches: ['**']`, so a tag push deploys nothing), holds one `concurrency` group per branch that cancels the run it supersedes, runs the deploy job in an environment named `production`, and installs the pinned version from a step that holds no secret. A GitLab workflow runs its jobs on the image of the pinned Sovrium release, so no installer runs; the job removing a branch's preview runs with `GIT_STRATEGY: none` and names the app with `--app`, since the branch it removes is gone. In a directory that already holds `app.yaml` or `app.ts`, `--ci-workflow` writes that file and nothing else; in a new directory it is written beside the scaffolded project. A workflow file that already exists is never overwritten: the command is refused naming the file, unless `--force` is given. Another forge name is refused, naming the three accepted.
6. **What the operator sets up.** Two API keys, one for previews and one for production. On GitHub, an environment `production` limited to the default branch holds `SOVRIUM_API_KEY`, and the repository holds `SOVRIUM_PREVIEW_API_KEY`. On GitLab, `SOVRIUM_API_KEY` is a protected variable scoped to the environment `production`, so only the deploy job of a protected branch reads it; the deploy job runs in that environment and in the resource group `production`, so two deploys never run at once. Forgejo keeps no secret per environment: both keys are repository secrets, and anyone who can push a branch can run a workflow that reads them. The preview key is a second key of the same account, revocable on its own.
7. **No listener.** A push reaches the cloud through the team's own CI. No Sovrium service listens to a forge, and nothing here receives a forge's webhook.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                        | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-DEPLOY-CI-001        | `sovrium deploy --ci` signed by `SOVRIUM_API_KEY` alone prints one JSON line per event through to `live`, exits 0, and no line holds the key                                                                                                     | ✅     |
| CLI-DEPLOY-CI-002        | `sovrium deploy --ci` with no key and no stored sign-in prints an `error` line naming `SOVRIUM_API_KEY`, exits 1, and uploads and records nothing                                                                                                | ✅     |
| CLI-DEPLOY-CI-003        | A deployment the cloud marks failed ends `sovrium deploy --ci` with a `failed` line carrying the cloud's report, and exit 1                                                                                                                      | ✅     |
| CLI-DEPLOY-CI-004        | `sovrium init --ci-workflow github` in a project writes a workflow that validates every push, previews other branches, deploys the main branch and reads the key from a secret, and is never overwritten silently                                | ✅     |
| CLI-DEPLOY-CI-005        | `sovrium init --ci-workflow github` writes a workflow whose key reaches only the deploy step, previews read a separate key, actions are pinned by commit, permissions are read-only, tags deploy nothing and the deploy job runs in `production` | ✅     |
| CLI-DEPLOY-CI-006        | `sovrium init --ci-workflow gitlab` writes a workflow whose jobs run on the pinned Sovrium image with no installer, and whose preview removal needs no checkout and names the app                                                                | ✅     |
| CLI-DEPLOY-CI-007        | `sovrium init --ci-workflow gitlab` writes a deploy job that runs in the environment `production` and in the resource group `production`, so the production key can be scoped to it and two deploys never run at once                            | ✅     |
| CLI-DEPLOY-CI-REGRESSION | A team's CI deploys an app with a key from the environment, and every refusal holds                                                                                                                                                              | ✅     |

### Implementation References

- CLI: `src/cli/commands/deploy.ts` (the `--ci` flag), `src/cli/commands/deploy-ship.ts` and `src/cli/commands/deploy-follow.ts` (one reporter for human lines, one for JSON lines), `src/cli/commands/init.ts` (`--ci-workflow`)
- Sign-in order: `src/cli/commands/cloud-sign-in.ts` (`SOVRIUM_API_KEY`, `SOVRIUM_HOST`, then the stored file)
- Flags: `src/cli/runtime/flag-vocabulary.ts` (`--ci`, a boolean, on `deploy` and `preview`; `--ci-workflow`, a value, on `init`, listed in both value lists)
