# Remote Schema Loading SSRF Guard

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/infrastructure/config/remote-loader.ts` (`fetchRemoteSchema`), `src/infrastructure/egress/validate-outbound-url.ts`, `src/infrastructure/process/security-posture.ts`
> **E2E Specs**: `specs/security/remote-schema-ssrf.spec.ts`

---

## Overview

`APP_SCHEMA` may be a URL; the CLI fetches it via `fetchRemoteSchema`, which runs
`validateOutboundUrl(url)` first. A private, loopback or link-local target is
refused and the fetch never happens. The protection is **always on** and relaxes
only under the explicit `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` opt-out (see the
security README ("Secure-by-Default Transport Posture")).

---

## US-SECURITY-REMOTE-SCHEMA-SSRF: Remote Schema Loading Is SSRF-Guarded

**As a** developer,
**I want to** have `fetchRemoteSchema` validate the outbound URL (rejecting
private / loopback / link-local targets) before fetching, with SSRF protection
always on unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` is set,
**so that** loading a schema from a URL cannot be abused as an SSRF primitive
against internal hosts or cloud metadata endpoints.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                        | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-REMOTE-SSRF-001          | A loopback `APP_SCHEMA` URL is rejected (SSRF guard, not fetched)                                                                | ✅     |
| API-SECURITY-REMOTE-SSRF-002          | An RFC1918 `APP_SCHEMA` URL is rejected (SSRF guard)                                                                             | ✅     |
| API-SECURITY-REMOTE-SSRF-003          | A redirect chain longer than the hop cap is refused, and the final document never boots                                          | ✅     |
| API-SECURITY-REMOTE-SSRF-004          | A redirect hop whose host name resolves to a private address is refused at boot, naming the hop, and the hop receives no request | ✅     |
| API-SECURITY-REMOTE-SSRF-REGRESSION-2 | An unchecked redirect chain cannot choose the schema a deployment boots                                                          | [ ]    |

### Redirects are hops (API-SECURITY-REMOTE-SSRF-003)

Every redirect is followed by hand: each hop is checked as the first address was,
and the chain is capped, so the document a deployment boots is one the guard has
judged. This criterion pins the CAP: every hop in its fixture is unobjectionable
and the destination decodes cleanly, so only a limit can refuse it.

**Per-hop re-validation by spelling is pinned on the `--from-url` side**
([`CLI-INIT-REMOTE-014`](../cli/init-command.md)). To observe a hop being refused
here, a spec needs an INITIAL url the guard allows that nonetheless reaches a local
fixture — and the only switch that makes a loopback fixture reachable
(`SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`) relaxes the guard for every hop as well. That
is why API-SECURITY-REMOTE-SSRF-004 reaches its fixture another way.

### A hop is judged by what its name resolves to (API-SECURITY-REMOTE-SSRF-004)

Each hop is resolved with the engine's resolver, as the rest of the outbound
surface is, and a hop whose name resolves to a private, loopback or link-local
address is refused: the boot fails naming the hop, says every redirect hop is
checked, and names `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` as the relaxation.

The spec reaches its fixture without relaxing the guard. The engine's resolver is
stubbed with `SOVRIUM_TEST_RESOLVE_HOST=billing-sidecar.test=127.0.0.1` (honoured
only while the deployment's address is loopback), and every name leaves through a
local proxy that answers the publisher and COUNTS each tunnel asked for the private
hop. A hop wrongly followed is therefore counted rather than failing at the
machine's resolver, and the oracle is that count. The control runs the same chain
with the guard relaxed and sees the count move.

### How the specs run

`specs/global-setup.ts` sets `SOVRIUM_ALLOW_PRIVATE_OUTBOUND='1'` so the
webhook/http suites can reach `127.0.0.1:42xx`. These specs therefore spawn the
CLI with that flag EXPLICITLY BLANKED so SSRF enforcement is active.

### Implementation References

- **Implementation**: `src/infrastructure/config/remote-loader.ts` (`fetchRemoteSchema` — guard via `validateOutboundUrl`), `src/infrastructure/egress/validate-outbound-url.ts`
- **Pattern reference**: `src/infrastructure/webhooks/dispatcher.ts` (the discriminated-union validation pattern)
- **Resolver**: `src/infrastructure/process/security-posture.ts` (`isSsrfRelaxed`)
- **E2E Spec**: `specs/security/remote-schema-ssrf.spec.ts`
- **Posture overview**: `docs/user-stories/as-developer/security/README.md`
- **Unit test**: `src/infrastructure/egress/validate-outbound-url.test.ts`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (SSRF / outbound URL validation)

---

## Coverage Summary

| User Story                     | Title                                 | Spec Count              | Status  |
| ------------------------------ | ------------------------------------- | ----------------------- | ------- |
| US-SECURITY-REMOTE-SCHEMA-SSRF | Remote schema loading is SSRF-guarded | 4 @spec + 1 @regression | Partial |
