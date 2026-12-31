# File-Action Source-Resolution SSRF Guard

> **Feature Area**: Automations - Platform-Wide Security Guarantees
> **Implementation**: `src/application/use-cases/automations/action-handlers/file/support.ts` (`resolveSource` → `fetchRemote`), `src/infrastructure/egress/validate-outbound-url.ts`, `src/infrastructure/process/security-posture.ts`
> **E2E Specs**: `specs/security/file-action-ssrf.spec.ts`

---

## Overview

The `file:upload` automation action accepts a `source` prop; when that string is
an `http(s)://` URL, `resolveSource` fetches it and stores the bytes. A `source`
may be templated from a step or from the trigger's data (`{{steps.X.Y}}`,
`{{trigger.data.*}}`), so it is checked like every other outbound address:
`validateOutboundUrl(source)` runs before any fetch. A private, loopback or
link-local target is refused: the action surfaces an `error` outcome, the bytes
are never fetched and nothing is stored. The protection is **always on** and
relaxes only under the explicit `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` opt-out (see
the security README, "Secure-by-Default Transport Posture").

> **Scope note**: `resolveSource` has exactly ONE caller, `handleFileUpload`. The
> `file:download` and `file:parseCsv` handlers read `props.key` / `props.source`
> as a STORAGE key (`storage.download(key)`), not as an HTTP fetch target. The
> guard sits in `resolveSource` so that any future caller of the shared helper
> inherits it.

---

## US-SECURITY-FILE-ACTION-SSRF: File-Action Source Resolution Is SSRF-Guarded

**As a** developer,
**I want to** have `resolveSource` validate an `http(s)://` `source` (rejecting
private / loopback / link-local targets) before fetching, with SSRF protection
always on unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` is set,
**so that** a templated `file:upload` `source` derived from user data cannot be
abused as an SSRF primitive against internal hosts or cloud-metadata endpoints.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                    | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-SSRF-001          | An upload whose source is a link-local (cloud-metadata) URL is blocked, not fetched          | ✅     |
| APP-AUTOMATION-ACTION-FILE-SSRF-002          | An upload whose source is an RFC1918 private host is blocked, not fetched                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-SSRF-003          | A permitted (loopback opt-out) source still resolves: the guard is not unconditional         | ✅     |
| APP-AUTOMATION-ACTION-FILE-SSRF-004          | An upload does not follow a redirect from a permitted host to a loopback address             | ✅     |
| APP-AUTOMATION-ACTION-FILE-SSRF-005          | An upload whose source is an IPv4-mapped IPv6 loopback literal is blocked, not fetched       | ✅     |
| APP-AUTOMATION-ACTION-FILE-SSRF-006          | An upload whose source is a name that resolves to a loopback address is blocked, not fetched | ✅     |
| APP-AUTOMATION-ACTION-FILE-SSRF-REGRESSION-2 | An upload source can reach loopback neither by redirect nor by an IPv6 spelling              | ✅     |

Every outbound request goes through one guarded fetch (DEC-283), which judges each
redirect hop and every spelling of an address (-004, -005). A remote source is
read up to 100 MiB, the default upload cap, and a larger one is not stored. The
guard's whole contract is in
[outbound-ssrf-surfaces](./outbound-ssrf-surfaces.md).

### Block-Message Contract

The blocked `file:upload` `error` outcome surfaces a message the spec's assertion
regex matches:
`/blocked|not allowed|private|loopback|link.?local|ssrf|outbound|invalid_outbound_url/i`.
The `http` action returns the same shape, `invalid_outbound_url_${reason}` (e.g.
`invalid_outbound_url_link-local`). A refusal is always an error outcome, never
empty bytes: an empty result would read as an empty file.

### How the specs relax and restore the guard

`specs/global-setup.ts` sets `SOVRIUM_ALLOW_PRIVATE_OUTBOUND='1'` so the
upload/http/webhook suites can reach the in-process mock server on
`127.0.0.1:43xx`. The BLOCKING specs therefore spawn the CLI server with that
flag EXPLICITLY BLANKED (`env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' }`, applied
after the inherited parent env so it wins) so SSRF enforcement is active. The
PERMITTED spec inherits the global opt-out (no override) and proves the loopback
mock URL still resolves.

### Implementation References

- **Implementation**: `src/application/use-cases/automations/action-handlers/file/support.ts` (`resolveSource`)
- **Sibling actions**: `src/application/use-cases/automations/action-handlers/http.ts`, `src/application/use-cases/automations/action-handlers/webhook.ts`
- **Validator**: `src/infrastructure/egress/validate-outbound-url.ts`
- **Resolver**: `src/infrastructure/process/security-posture.ts` (`isSsrfRelaxed`)
- **E2E Spec**: `specs/security/file-action-ssrf.spec.ts`
- **Posture overview**: `docs/user-stories/as-developer/security/README.md`
- **Sibling story**: `docs/user-stories/as-developer/security/remote-schema-ssrf.md`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (SSRF / outbound URL validation)

---

## Coverage Summary

| User Story                   | Title                                         | Spec Count              | Status  |
| ---------------------------- | --------------------------------------------- | ----------------------- | ------- |
| US-SECURITY-FILE-ACTION-SSRF | File-action source resolution is SSRF-guarded | 5 @spec + 1 @regression | Covered |
