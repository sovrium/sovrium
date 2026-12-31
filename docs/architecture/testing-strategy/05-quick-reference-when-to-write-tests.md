# Testing Strategy - E2E-First TDD with Testing Trophy

> **Note**: This is part 5 of the split documentation. See navigation links below.

## Quick Reference: When to Write Tests

| Test Type      | Timing             | Purpose                               | Location           | Tool       |
| -------------- | ------------------ | ------------------------------------- | ------------------ | ---------- |
| **E2E Tests**  | BEFORE (TDD)       | Define feature completion criteria    | `specs/*.spec.ts`  | Playwright |
| **Unit Tests** | AFTER (Test-After) | Domain, scripts, infra pure functions | `src/**/*.test.ts` | Bun Test   |

## Unit Test Scope (Testing Trophy - [ADR-010](../decisions/010-testing-trophy-strategy.md))

| Scenario                                  | Write Unit Test? | Why                                         |
| ----------------------------------------- | ---------------- | ------------------------------------------- |
| Domain schema/model validation            | **YES**          | Pure functions, edge cases E2E cannot reach |
| Scripts/tooling logic                     | **YES**          | Zero E2E coverage exists                    |
| Infrastructure utilities (pure functions) | **YES**          | Pure functions, no E2E coverage             |
| Presentation components                   | **NO**           | E2E specs cover via locator assertions      |
| Application use-cases                     | **NO**           | E2E specs validate end-to-end               |

> **Snapshot assertions are unavailable.** The presentation row above read "ARIA + visual
> snapshots" until 2026-09-07, when every `toHaveScreenshot` and `toMatchAriaSnapshot` was
> deleted for the design-system redesign. Presentation coverage is currently role/name/landmark
> locator assertions in the E2E specs; the snapshot suite is rebuilt after the redesign. Do not
> add a snapshot assertion — see
> [19 — Per-Platform Snapshots](./19-per-platform-snapshots.md).

> **No wall-clock bound under one second.** A unit test that guards speed asserts the
> deterministic outcome, a `TestClock`, or a separation budget at 1,000 ms, never "in under
> 10 ms". See [22 — Wall-Clock Assertions in Unit Tests](./22-wall-clock-assertions.md).

## **Development Flow**: E2E Test (RED) → Implement (GREEN) → Unit Tests (domain/scripts only) → Done

## Navigation

[← Part 4](./04-managing-red-tests-with-fixme.md) | [Part 6 →](./06-test-file-naming-convention.md)

**Parts**: [Part 1](./01-start.md) | [Part 2](./02-overview.md) | [Part 3](./03-testing-approach.md) | [Part 4](./04-managing-red-tests-with-fixme.md) | **Part 5** | [Part 6](./06-test-file-naming-convention.md) | [Part 7](./07-testing-principles.md) | [Part 8](./08-playwright-best-practices.md) | [Part 9](./09-test-execution-strategies.md) | [Part 10](./10-best-practices-summary.md) | [Part 11](./11-anti-patterns-to-avoid.md) | [Part 12](./12-enforcement-and-code-review.md) | [Part 13](./13-references.md)
