# `sovrium init --from-url` — Recording a Signed Source

> **Feature Area**: CLI - Project Scaffolding
> **Command**: `sovrium init [dir] --from-url <https-url>`
> **Source**: `src/cli/commands/init/from-url.ts`, `src/domain/kernel/url/signed-url-stripping.ts`
> **E2E Specs**: `specs/cli/commands/init-from-url-provenance.spec.ts` (the fetch itself, query string intact, is `specs/cli/commands/init-remote-template.spec.ts`)
> **Canonical Story**: [Init Command](../init-command.md) (`US-CLI-INIT-COMMAND`) — the `--from-url` pipeline and its provenance sidecar

---

## US-CLI-COMMANDS-INIT-FROM-URL-PROVENANCE: Recording a Signed Source

**As a** developer forking a starter from a link I was sent,
**I want to** have the provenance file `sovrium init --from-url` writes leave out the signature or token the link carried,
**so that** I can commit my new project without committing a credential, while still knowing where it came from.

### Behavior

A starter is often shared as a **signed** link: a presigned bucket URL, or a gallery link carrying a
per-lead `token`. The fetch needs the whole URL — a presigned link stripped of its signature is a
`403` (CLI-INIT-REMOTE-017) — but the sidecar is meant to be committed, and a signed URL is a
credential until it expires. A per-lead token must never land in a committed file.

So what is **recorded** is not what is **fetched**:

- **`source` is the URL with its signing parameters taken out**, and the sidecar gains
  `"signedSource": true` whenever anything was taken out, so a reader knows the recorded address is
  not the whole one and will not re-fetch on its own (CLI-INIT-PROVENANCE-001). `signedSource` is
  absent, not `false`, for an unsigned fork.
- **A non-secret parameter is kept**, byte for byte and in its original order — `?ref=main`
  pins a branch and is exactly what a reader needs to re-fetch (CLI-INIT-PROVENANCE-002).
- **Nothing the command prints carries the signature either.** A successful fork names no URL; the
  place a signed URL is echoed is a refusal, and the ordinary way a signed link fails is expiry,
  answered `403` straight into a terminal or a CI log. The refusal still names the address and the
  status (CLI-INIT-PROVENANCE-003).
- **The fragment is dropped** from the record — it is never sent, so it is not part of what
  was fetched — and does not by itself mark the record signed.

Which parameters count as signing is decided by NAME, in any letter case, exactly (a
`tokenizer` is not a `token`): every `X-Amz-*` (AWS SigV4) and `X-Goog-*` (Google Cloud
Storage V4) parameter; `AWSAccessKeyId`, `GoogleAccessId` and `Key-Pair-Id`; the generic
`signature`, `sig`, `expires`, `token`, `access_token`, `auth`, `apikey`, `api_key` and
`key`; the Azure SAS fields (`sv`, `se`, `sp`, `st`, `spr`, `srt`, `ss`, `sr`, `skoid`,
`sktid` and the rest) only beside a `sig`, so a lone `sv` is an ordinary parameter; and
CloudFront's `Policy` only beside a `Key-Pair-Id`. Credentials written into the URL's
userinfo (`https://user:pass@host/…`) are taken out too.

**`key` is on the list on purpose.** It is how Google APIs carry an API key and a common
spelling of a bearer key elsewhere, and the two mistakes do not cost the same: stripping a
harmless `key` costs the record a parameter — and `signedSource: true` says so — while
keeping a secret one commits a credential to a repository for good.

The rule is one pure function in the domain kernel, shared with every other place that
records a URL somebody may have signed, so the list is decided once.

**A person can say which bytes she approved.** `--expect-sha256` forks the document only when what
is fetched carries that sha256, so a document swapped after she looked at it is neither written nor
recorded (CLI-COMMANDS-INIT-028).

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-INIT-PROVENANCE-001        | A fork of a presigned S3 URL records it in `.sovrium-template.json` without its `X-Amz-*` parameters and with `"signedSource": true`; no signature or access key id appears anywhere in the file or in what the command prints, and the request itself still carried the full signed URL | ✅     |
| CLI-INIT-PROVENANCE-002        | A non-secret query is recorded as given: `?ref=main` is kept and the record carries no `signedSource`; beside a per-lead `token`, the ordinary parameters are kept in their original order, the token is not, and `signedSource` is `true`                                               | ✅     |
| CLI-INIT-PROVENANCE-003        | A presigned link the host refuses (an expired one answering `403`) is reported with its address and status but without any signing parameter or credential value, and nothing is written                                                                                                 | ✅     |
| CLI-COMMANDS-INIT-028          | `--from-url --expect-sha256` forks the document only when the fetched bytes carry that sha256; any other bytes exit 1 naming both hashes, and nothing is written                                                                                                                         | ✅     |
| CLI-INIT-PROVENANCE-REGRESSION | A signed link forks, and neither the sidecar nor the terminal keeps its signature                                                                                                                                                                                                        | ✅     |

### Implementation References

- Sidecar writer: `writeForkedConfig` in `src/cli/commands/init/from-url-provenance.ts`
- The stripping rule: `src/domain/kernel/url/signed-url-stripping.ts`, pinned by its co-located table of cases
- E2E spec: `specs/cli/commands/init-from-url-provenance.spec.ts`
