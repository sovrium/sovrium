# ADR 010: Testing Trophy Strategy

**Status**: Accepted
**Date**: 2026-04-01
**Decision Makers**: Architecture Review
**Related**: [Layer-Based Architecture (ADR-001)](./001-validation-library-split.md), [Effect Schema as Domain Layer Dependency (ADR-009)](./009-effect-schema-in-domain-layer.md)

> **Status note (2026-09-07) — one premise is temporarily unavailable; the decision stands.**
> This ADR justifies skipping presentation-component unit tests on the grounds that E2E specs
> already cover those components via **ARIA snapshots and visual screenshots** (see Context,
> the Layer Coverage table, and Consequences → Mitigation below). Those assertions no longer
> exist: on 2026-09-07 every `toHaveScreenshot` and `toMatchAriaSnapshot` was deleted, along
> with every `specs/**/__snapshots__/` directory, because the design-system programme restyles
> every surface and a baseline captured now would pin a design being replaced.
>
> **What this changes:** presentation components are still covered by E2E specs, but through
> role/name/landmark **locator assertions** rather than snapshot artifacts — weaker against
> pixel-level and full-hierarchy regressions until the snapshot suite is rebuilt after the
> redesign, as its own programme. **What it does not change:** the decision itself. Presentation
> unit tests are still not written, and the test-file-presence gate still covers `src/domain`
> only. Read every "ARIA snapshots + visual screenshots" phrase below as naming the mechanism
> that was in force when this ADR was accepted, and that the rebuild restores.
> See [19 — Per-Platform Snapshots](../testing-strategy/19-per-platform-snapshots.md).

---

## Context

Sovrium uses a **spec-first TDD pipeline** where E2E specs (`*.spec.ts`) are written FIRST as executable acceptance criteria, then Claude Code implements features to make them green. Unit tests (`*.test.ts`) are added AFTER implementation. This dual-timing strategy was designed to ensure both feature correctness (E2E) and implementation quality (unit tests).

### Empirical Analysis

Analysis of the existing test suite revealed significant overlap between unit tests and E2E specs in certain layers:

| Layer                       | Unit Tests | Stability   | E2E Overlap                                | Churn                                     |
| --------------------------- | ---------- | ----------- | ------------------------------------------ | ----------------------------------------- |
| **Domain schemas/models**   | 62 tests   | Very stable | Low (E2E never hits validation edge cases) | Survived 145-file restructuring unchanged |
| **Scripts/tooling**         | 95 tests   | Stable      | Zero (no E2E coverage exists)              | Minimal                                   |
| **Presentation components** | 45 tests   | Moderate    | ~80% overlap with E2E specs                | Moderate                                  |
| **Application use-cases**   | Variable   | Unstable    | Heavy overlap with E2E specs               | 37% of all test churn                     |

### Problem

Writing unit tests for **every** layer creates unnecessary maintenance burden:

1. **Application use-case tests** account for 37% of all test churn because they duplicate the end-to-end workflows already validated by E2E specs
2. **Presentation component tests** have ~80% overlap with E2E specs that already verify structure (ARIA snapshots) and visual appearance (visual screenshots)
3. Maintaining duplicative tests slows down development without proportional quality improvement

### The Testing Trophy Model

The "Testing Trophy" (coined by Kent C. Dodds) prioritizes integration and E2E tests over unit tests, recognizing that not all layers benefit equally from isolated unit testing. In Sovrium's case, E2E specs serve as the integration layer, making unit tests for the middle layers redundant.

---

## Decision

**Adopt the Testing Trophy strategy: only write unit tests where they provide unique value that E2E specs cannot reach.**

### Unit Tests Required (YES)

| Target                                                             | Why                                                                                                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Domain schemas and models (`src/domain/`)                          | Pure validation functions with edge cases E2E tests cannot reach (boundary values, malformed input, type coercion) |
| Scripts and tooling (`scripts/`)                                   | Zero E2E coverage exists; these are standalone utilities                                                           |
| Infrastructure utilities (pure functions in `src/infrastructure/`) | Pure functions with no E2E coverage                                                                                |

### Unit Tests Not Required (NO)

| Target                                        | Why                                                     |
| --------------------------------------------- | ------------------------------------------------------- |
| Presentation components (`src/presentation/`) | E2E specs cover via ARIA snapshots + visual screenshots |
| Application use-cases (`src/application/`)    | E2E specs validate the full end-to-end workflow         |

---

## Rationale

### 1. Domain Tests Provide Unique Value

Domain schema tests validate edge cases that E2E tests structurally cannot reach:

```typescript
// E2E test: "user can create a table with valid name" (happy path)
// Unit test: validates 30+ column types, boundary lengths, regex patterns, encoding edge cases
test('rejects column name exceeding PostgreSQL 63-char limit', () => {
  const result = Schema.decodeUnknownEither(ColumnSchema)({
    name: 'a'.repeat(64),
    type: 'single-line-text',
  })
  expect(result._tag).toBe('Left')
})
```

These 62 tests survived a 145-file restructuring completely unchanged, proving their independence from implementation details.

### 2. Script Tests Have No Alternative

Scripts like `release.ts`, TDD automation parsers, and `check-quality.ts` have zero E2E coverage. Unit tests are the only safety net:

```typescript
// scripts/release/analyze-commits.test.ts
test('classifies feat: commit as minor bump', () => {
  expect(analyzeCommit('feat: add new feature')).toBe('minor')
})
```

### 3. Presentation and Application Tests Duplicate E2E

E2E specs already verify:

- **Structure**: ARIA snapshots validate component hierarchy and accessibility
- **Appearance**: Visual screenshots catch layout and theme regressions
- **Behavior**: Full user workflow testing validates application logic end-to-end

Writing unit tests for these layers creates maintenance burden with no incremental confidence gain.

### 4. Churn Data Supports the Decision

Application use-case tests account for 37% of all test churn. This is not because the code is buggy but because these tests are tightly coupled to implementation details (Effect.gen orchestration, service call order) that change whenever the implementation is refactored, even when behavior stays the same.

---

## Consequences

### Positive Consequences

- ~40% reduction in test maintenance overhead
- Faster TDD cycle (fewer tests to write and fix per feature)
- Domain coverage enforcement (93.4% threshold) stays, ensuring pure business logic is thoroughly tested
- Clearer guidance for agents and developers on when to write unit tests

### Negative Consequences

- Application layer has no isolated test coverage (relies entirely on E2E specs)
  - **Mitigation**: E2E specs are comprehensive and serve as the integration test layer
- Presentation layer has no isolated test coverage
  - **Mitigation**: ARIA snapshots + visual screenshots in E2E specs catch structural and visual regressions
- If E2E test infrastructure breaks, application and presentation have no fallback
  - **Mitigation**: Domain and script tests still run independently via `bun test:unit`

### Configuration Changes

- `DEFAULT_LAYERS` in `scripts/lib/effect/coverage-service.ts`: Application layer changed from `enabled: true` to `enabled: false`
- Domain layer remains `enabled: true` with 93.4% enforcement threshold

---

## Alternatives Considered

### Alternative A: Keep Unit Tests for All Layers

**Approach**: Continue requiring unit tests for application and presentation layers.

**Rejected Because**:

- 37% test churn from application use-case tests with no corresponding quality improvement
- ~80% overlap between presentation unit tests and E2E specs
- Developer time spent maintaining duplicative tests is better spent on E2E spec quality

### Alternative B: Remove All Unit Tests (E2E Only)

**Approach**: Rely entirely on E2E specs for all testing.

**Rejected Because**:

- Domain schema edge cases cannot be tested through the UI
- Script/tooling code has no E2E coverage path
- Pure function testing is fast and stable (no reason to remove it)

### Alternative C: Coverage Thresholds Per Layer

**Approach**: Set different coverage thresholds per layer (e.g., domain 90%, application 50%, presentation 30%).

**Rejected Because**:

- Arbitrary thresholds don't reflect actual test value
- Encourages writing low-value tests to meet percentage targets
- Binary enabled/disabled per layer is simpler and more honest

---

## ESLint Enforcement

No new ESLint rules are needed. The existing test file naming convention enforcement (`*.test.ts` for unit tests, `*.spec.ts` for E2E) remains unchanged.

The decision is enforced through:

1. **Coverage configuration**: Application layer disabled in `CoverageService.ts`
2. **Documentation**: CLAUDE.md and testing strategy docs updated with Testing Trophy guidance
3. **Code review**: PR reviews follow updated checklist

---

## Review Date

**2026-10-01** (6 months)

### Review Questions

1. Has the ~40% reduction in test maintenance been realized?
2. Have any regressions slipped through that unit tests would have caught?
3. Should infrastructure utilities be added as a required coverage layer?
4. Is the 93.4% domain coverage threshold still appropriate?
5. Are E2E specs sufficient as the sole coverage for application and presentation?

---

## References

- [Testing Trophy (Kent C. Dodds)](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications)
- [Testing Strategy Overview](../testing-strategy/01-start.md)
- [Test File Naming Convention](../testing-strategy/06-test-file-naming-convention.md)
- [Coverage Service](../../../scripts/lib/effect/coverage-service.ts)
