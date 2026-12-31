# A CI Workflow for Sovrium

> Write a GitHub, Forgejo or GitLab workflow that validates every push, previews every branch and deploys the default branch, with `sovrium init --ci-workflow`.

Use when the person asks: "set up GitHub Actions for my app", "deploy from GitLab", "where do I put the API key for CI?".

## Operation

```bash
sovrium init --ci-workflow github     # .github/workflows/sovrium.yml
sovrium init --ci-workflow forgejo    # .forgejo/workflows/sovrium.yml
sovrium init --ci-workflow gitlab     # .gitlab-ci.yml
```

In a project, it writes the workflow only. In a new directory, it scaffolds the project first. The workflow runs the Sovrium version that wrote it, and:

- validates on every branch push (a tag push runs nothing);
- deploys the default branch with `sovrium deploy --ci` (**Deploy from CI**, [deploy-ci](/en/docs/deploy-ci));
- previews any other branch with `sovrium preview --branch <branch> --ci`;
- deletes a branch's preview when the branch is deleted.

The deploy step reads `SOVRIUM_API_KEY` and the preview steps `SOVRIUM_PREVIEW_API_KEY`, each only in its own step. A variable named `SOVRIUM_HOST` picks another cloud.

## What to set up on each forge

Create two API keys in your Sovrium cloud, one for production and one for previews, so you can revoke the preview key alone.

- GitHub: create a `production` environment limited to the default branch and store `SOVRIUM_API_KEY` in it. Store `SOVRIUM_PREVIEW_API_KEY` as a repository secret.
- GitLab: store `SOVRIUM_API_KEY` as a protected CI/CD variable scoped to the `production` environment. Store `SOVRIUM_PREVIEW_API_KEY` as a CI/CD variable and `SOVRIUM_APP` as the app's address.
- Forgejo: store both keys as repository secrets. Forgejo has no per-environment secret, so anyone who can push a branch can run a workflow that reads them.

## Constraints

- The workflow file already exists: the command names it. Pass `--force` to overwrite.
- Another forge name is refused; the message names the three it writes.

## Prove it live

The workflow file exists at the path above; push a branch and the forge's run log ends with `{"event":"live",…}` on the default branch, or a preview address on another.
