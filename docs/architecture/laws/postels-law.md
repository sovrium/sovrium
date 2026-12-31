# Postel's Law (Robustness Principle)

> Be conservative in what you do, be liberal in what you accept from others.

**Attribution**: Jon Postel, RFC 760 / RFC 793 (TCP, 1980-81).

## What it says

Implementations should produce strictly conformant output but tolerate variant or sloppy input. The goal: maximize interoperability in heterogeneous networks. The trade-off: tolerated variations become entrenched (Hyrum's Law).

## When it applies

- Protocol implementations, parsers, file format readers.
- Public APIs accepting client-generated payloads.
- Email, HTTP, JSON, RSS — all live by Postel.

## When it does NOT apply (or applies cautiously)

- Modern security-sensitive contexts: lenient parsing has caused parse-differential attacks. Modern guidance often prefers strict input validation over Postel-liberal acceptance.
- Internal-only APIs where strict contracts are enforceable.

## Examples

- **Generic**: Browsers accept malformed HTML and render _something_. This made the web work — and froze HTML's ambiguity in place forever.
- **Sovrium**: Effect Schema validates server input strictly (good — security boundary), and it is the ONLY validation library: the same definitions under `src/domain/models/api/` gate live traffic and render the published OpenAPI document. There's no "lenient acceptance" layer by design — see [Hono RPC + OpenAPI](../../infrastructure/api/hono-rpc-openapi.md) (the generator that renders those schemas is described in [Effect Schema → OpenAPI](../../infrastructure/api/zod-hono-openapi.md), whose filename still carries the package name; Zod itself is not installed).

## Related laws

- [Hyrum's Law](hyrums-law.md) — explains why Postel backfires over time.
- [Principle of Least Astonishment](principle-of-least-astonishment.md) — strict output reduces astonishment for consumers.
- [Law of Leaky Abstractions](law-of-leaky-abstractions.md) — accepted-but-non-canonical inputs eventually leak.

## How agents should apply this

Default to strict input validation in new APIs. Apply Postel only where (a) backward compatibility makes strictness impossible, or (b) you control all consumers and can deprecate variations later. When loosening validation, document the variants you accept — they will become depended-on.
