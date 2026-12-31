# Branch Previews

> Give each git branch its own preview, with its own database, refreshed on every push and deleted when the branch is done.

Use when the person asks: "a test link for each change we work on", "reset the test data of this branch", "remove the preview of the branch we merged".

## Operation

```bash
sovrium preview --branch feature/invoice-pdf            # build and preview that branch
sovrium preview --branch feature/invoice-pdf --seed     # seed that branch's database from seed/
sovrium preview --branch feature/invoice-pdf --delete   # remove that branch's preview and its data
```

Sign-in, bundling, choosing the app and the upload work as in **Share a Preview** ([preview](/en/docs/preview)).

- Each branch has one preview with its own database. Pushing changed content replaces what it runs.
- The command prints `Preview of <branch> at <address>.` and its expiry.
- `--seed` on unchanged content records a new, seeded preview.
- `--ci` prints JSON lines as `sovrium deploy --ci` does; **Deploy from CI** ([deploy-ci](/en/docs/deploy-ci)) shows a workflow that previews every branch.
- `--delete` builds nothing and prints `Deleted the preview of <branch> and its data.` It always names one branch; nothing removes every preview at once.

## Constraints

- A branch name is 1 to 100 ASCII letters, digits, `.`, `_`, `/` and `-`, not starting with `-` or `/`, with no `..`. Any other name is refused.
- `--delete` without `--branch` is refused before any request.
- `--delete` on a branch with no preview: `No preview of branch <branch> for <app> on <cloud>.` and exit `1`.
- A cloud with no branch previews: `This cloud has no branch previews yet — <cloud> does not answer sovrium preview --branch.` Nothing is recorded.

## Prove it live

`sovrium preview --branch feature/invoice-pdf` prints `Preview of feature/invoice-pdf at <address>.`; after `--delete`, the same address stops answering.
