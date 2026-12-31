# Fire-and-Forget Egress Needs Its Own Failure Signal

> **Category**: outbound delivery whose failure is indistinguishable from having nothing to send.
> **Status**: held by review and by a boot probe (see [Enforcement](#enforcement)).

## The category, named

A **fire-and-forget egress** is any outbound send whose caller does not wait for, or does not
inspect, the receiver's answer: telemetry exporters, error reporters, webhooks, analytics beacons,
best-effort audit writes.

The design is deliberate and correct — a dead collector must not break the request that was being
observed. The defect is the second-order consequence nobody designs for: **once the send cannot
fail loudly, the absence of data at the far end stops carrying information.** Four different
worlds produce byte-identical local evidence:

| The far end is empty because…                  | Local evidence                         |
| ---------------------------------------------- | -------------------------------------- |
| there was no traffic to report                 | nothing sent, no error                 |
| the signal was never configured                | nothing sent, no error                 |
| the endpoint is wrong (404, DNS, TLS)          | send attempted, error swallowed        |
| the payload was rejected or silently discarded | send attempted, 2xx or swallowed error |

Nothing throws. Nothing is logged at a level anyone reads. No counter moves. The operator's only
observable is a dashboard that is empty — which is exactly what a healthy, idle, correctly
configured system also looks like.

This is the same failure shape as
[non-total dispatch](./total-dispatch-and-error-classification.md): a silent default arm that
nobody was forced to decide the meaning of. Here the silent arm is the delivery outcome itself.

## Evidence: two instances, one shape

Both live in `src/infrastructure/telemetry/`. Each is described by what the send can and cannot say
about itself.

| #   | Site                                                              | The send                      | What a review checks                                                                                                            |
| --- | ----------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `effect/unstable/observability/OtlpExporter` (upstream, vendored) | OTLP batch POST               | The exporter reports its own failures at `logDebug`, under the `Info` floor, so the signal comes from the boot probe of Rule 1. |
| 2   | `src/infrastructure/telemetry/error-reporter.ts` (`sendEnvelope`) | Sentry-protocol envelope POST | The whole answer is read, not one status code.                                                                                  |

### Instance 1 — the exporter drops its buffer and mutes itself

`OtlpExporter`'s client is wrapped in `HttpClient.filterStatusOk` and
`HttpClient.retryTransient({ times: 3 })`. When the retries are spent it drops the batch, pauses
itself for 60 seconds, and records it with `Effect.logDebug`; while it is paused, new spans and the
shutdown flush are skipped. That is upstream's design for a collector that is down for a moment. A
collector that is misconfigured answers the same way every time, and `observability-runtime.ts` sets
`References.MinimumLogLevel` to `'Info'` unless `isDebugEnabled()`, so the exporter cannot be the
one to say so.

There is no seam here. This is upstream code inside `node_modules`, reached through a `Layer` the
repo composes but does not implement. That is not an argument for patching it; it is the argument
for putting the signal at **the boundary Sovrium does own** — see [Rule 1](#rule-1--an-egress-you-cannot-observe-needs-an-explicit-probe-at-a-boundary-you-own).

### Instance 2 — the envelope sender inspects one status code

`sendEnvelope` in `error-reporter.ts` is the error-reporting half, written by hand. It must never
throw: a dead or slow collector does not break the observed request. What a review checks beside
that is that every answer has a decided meaning:

- **429**: the sender waits for `Retry-After`.
- **400, 401, 413** (a malformed envelope, a wrong key, an oversized payload): each will repeat on
  the next report, so each is worth one line an operator reads.
- **No answer** (DNS, a refused connection, TLS, the 3 s `AbortSignal.timeout`): the same.

### The compounding factor: a lenient receiver

Even a **successful** 2xx is not confirmation. A receiver whose ingest schemas are pydantic models with
no `extra=` configured applies pydantic's default `ignore`: **unknown keys are dropped, not
rejected.** A misspelled field name, a payload shaped for a different protocol version, a nested
object where a flat one was expected — all produce a green response and no stored data.

So the two questions an egress must be able to answer are different questions, and a status code
only ever answers the first:

1. _Was the request accepted?_ — answerable from `response.ok`.
2. _Was the data stored in a form the backend will show me?_ — answerable only by reading it back,
   or by asserting against a receiver whose rejection behaviour you control.

## Rule 1 — an egress you cannot observe needs an explicit probe at a boundary you own

When the send itself is structurally unable to report failure — because it is upstream code,
because a throw would break the observed request, or both — the mitigation does not belong at the
send. It belongs at **boot**, at the boundary Sovrium controls, as a one-shot capability probe that
runs _before_ the exporter is trusted:

- Resolve and hit the configured endpoint once.
- Assert the response is what the protocol promises, not merely that a socket opened.
- Report the outcome at a level operators read, on the same startup banner that already names the
  destination host (see the
  [Observability Export user story](../../user-stories/as-developer/infrastructure/observability.md)).
- **Never abort boot.** Telemetry is opt-in operator infrastructure; a wrong collector is an
  operator's problem to fix, not a reason to take the application down. The contract already in
  force is _malformed = fail loud at parse time; unreachable = report, then continue_.

The probe's value is entirely in **collapsing the four worlds** in the table above into two: after
it runs, an empty dashboard means either "no traffic" or "a failure you were told about at boot".

`src/infrastructure/telemetry/telemetry-probe.ts` is its home: **the boundary you own is where the
signal goes**, because it is the only place a signal can be added at all.

## Rule 2 — a delivery failure reported at Debug is not reported

`observability-runtime.ts` pins the minimum log level to `Info` in every normal run. Any diagnostic
written at `Debug` is therefore, operationally, not written.

This is not an argument for lowering the floor. It is an argument about **level as an audience
decision**: `Debug` means "a developer already looking at this subsystem"; a delivery failure's
audience is an operator who does not yet know there is a subsystem to look at. Those are different
people, and only one of them will ever be reading.

A delivery failure that ends a signal's usefulness is at least `Warn`. There is a second trap
behind the obvious one: raising the level to Debug in order to _investigate_ routes the evidence
partly through the pipe that just died — stdout still carries it, but the OTLP log tee that would
also carry it is disabled by the same outage.

## Rule 3 — assert against a collector you control, never against the real backend

An E2E test that points at the production backend and passes proves the request was accepted by a
receiver that accepts nearly everything. The repo already does this correctly:
`specs/fixtures/telemetry.ts` runs a `node:http` collector **in the spec process** on an ephemeral
port, records every request, and exposes envelope- and OTLP-aware parsing plus `waitForRequest`.

That is the right shape, and the reason is exactly the leniency above: a collector you wrote can be
made to reject what the real one silently ignores, so a spec can assert on **fields**, not on
status codes. Keep new telemetry specs on that fixture. Note its `TELEMETRY_OFF` baseline is
load-bearing for a related reason — a parent-shell `SENTRY_DSN` would otherwise arm a signal the
spec meant to keep off, which is the inverse of this pattern's failure and just as invisible.

## What is NOT mechanically enforced

- **"A send whose failure nobody handles" is a semantic category.** A `catch {}` is legitimate in
  exactly this position, so a lint rule banning it would fire on the intended design.
- **A new signal's probe, and that the probe still discriminates**, are read by the reviewer.
- **What the receiver stored** is read back through the backend's own API, outside CI.
- **The level a delivery failure is reported at** is the reviewer's to check (Rule 2).

See [ecoconception](./ecoconception.md)'s "measurable, not aspirational" rule (ADR 013 D6): what no
gate can hold is written here as a checklist.

## Enforcement

| Mechanism                    | Location                                          | Catches                                                                                                 |
| ---------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Boot-time capability probe   | `src/infrastructure/telemetry/telemetry-probe.ts` | A configured endpoint that is unreachable or answers wrongly — at boot, once, reported to the operator. |
| In-process collector fixture | `specs/fixtures/telemetry.ts`                     | Payload **shape**, not merely acceptance — because the fixture can reject what a real backend ignores.  |
| This document                | Author discipline                                 | Everything else. **This is the primary artifact.**                                                      |

This pattern is held by review: there is **no ESLint rule, no drift check, and no CI gate** for it, by
choice.

## Checklist

When you add an outbound send whose failure must not break the caller:

- [ ] If the far end goes quiet, can you tell "no traffic" from "delivery broken" **without** adding
      instrumentation after the fact? If not, the probe is part of the feature, not a follow-up.
- [ ] Do you inspect the full response, or one status code? `response.ok` is the floor; one hand-picked code is not enough.
- [ ] Where does the failure get reported, and **who reads that level in production**? If the answer
      is `Debug`, nobody does.
- [ ] Does a swallowed failure leave _any_ durable trace — a counter, a banner line, a `Warn` — or
      only an absence?
- [ ] Does dropping a buffer also disable future sends? If so, one bad minute becomes an
      indefinite outage that re-arms silently.
- [ ] Is the receiver lenient? If unknown fields are ignored rather than rejected, a 2xx proves
      acceptance and nothing else — assert against a collector you control.

## Related

- [Total Dispatch and Error Classification](./total-dispatch-and-error-classification.md) — the same
  silent-default-arm shape, applied to error → HTTP status
- [Ecoconception](./ecoconception.md) — "measurable, not aspirational" (ADR 013 D6): the discipline
  this pattern applies to delivery rather than to footprint
- [Observability Export user story](../../user-stories/as-developer/infrastructure/observability.md)
  — the five signals, their gate variables, and the startup-banner contract a probe reports through
- [ADR 013 — Ecoconception as Platform Property](../decisions/013-ecoconception-as-platform-property.md)
- [SSE Streaming](./sse-streaming.md) — the adjacent case where a delivery boundary _is_ observable,
  and `onTerminate` carries the outcome
