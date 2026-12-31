# Docker Base Image Digest

> **Audience**: whoever re-pins the release image's base. **Pin**: the `FROM` line of the root
> `Dockerfile` (`debian:trixie-slim@sha256:…`). **Check**: `scripts/release/check-base-image-digest.ts`,
> run weekly by `.github/workflows/base-image-digest.yml`.

A digest pin makes the image reproducible: a rebuild cannot silently pick up a different base.
The cost is that the pin never moves by itself, so Debian's security rebuilds of the tag never
reach the image until someone re-pins. The weekly check makes an old pin a visible failure.

## Policy

| Pinned digest vs the tag's current one | Pinned image built (linux/amd64 config `created`) | Verdict                                                                |
| -------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| Same                                   | any age                                           | **fresh** (nothing newer)                                              |
| Different                              | 30 days ago or less                               | **fresh** (re-pinning every slim rebuild is churn)                     |
| Different                              | more than 30 days ago                             | **stale**: the job fails                                               |
| `FROM` has no `@sha256:` digest        | n/a                                               | **unpinned**: the job fails                                            |
| Registry unreachable or unexpected     | n/a                                               | **checked nothing**: a loud `::warning::`, job stays green (fail open) |

The 30 days are `MAX_AGE_DAYS` in the script; change the policy there and in this table together.
The check opens no issue and edits nothing.

## Run it

```bash
bun run scripts/release/check-base-image-digest.ts                       # the root Dockerfile
bun run scripts/release/check-base-image-digest.ts --dockerfile <path>   # a copy, to try a digest
```

Or dispatch the `Base Image Digest` workflow from the Actions page.

## Re-pin procedure

1. Take the digest the failed run printed (`Re-pin to the tag's current digest: …`), or resolve it:
   `docker buildx imagetools inspect debian:trixie-slim` (the `Digest:` line is the multi-arch index).
2. Replace the digest in the `Dockerfile`'s `FROM` line. Keep the index digest, never a per-platform
   one: the image is built for linux/amd64 and linux/arm64.
3. Re-run the check: it must print `FRESH … (still the tag's current digest)`.
4. Commit the `Dockerfile` alone, as `build(docker): re-pin debian:trixie-slim base digest` (a
   product path: never mixed with tooling in one commit).

Changing the base distribution is out of scope here; that is a decision of its own.
