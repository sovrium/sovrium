# Testing Strategy - E2E-First TDD with Testing Trophy

> **Note**: This is part 3 of the split documentation. See navigation links below.

## Testing Approach

Sovrium uses a **dual-timing strategy** combined with the **Testing Trophy** model (see [ADR-010](../decisions/010-testing-trophy-strategy.md)):

**E2E Tests (TDD - Test-Driven Development)**:

- Write E2E tests **BEFORE** implementing features
- E2E tests serve as **executable specifications** defining feature completion
- Prevents scope creep and over-engineering
- Ensures critical user workflows are verified end-to-end

**Unit Tests (Test-After Development — Scoped to Domain + Scripts + Infra Utilities)**:

- Write unit tests **AFTER** implementing features
- **Only for**: domain schemas/models, scripts/tooling, infrastructure pure functions
- **Not for**: presentation components or application use-cases (covered by E2E specs)
- Provide fast feedback for refactoring and edge cases in pure logic
- Cover validation edge cases, boundary conditions, and error paths that E2E cannot reach

**Why This Hybrid Approach (Testing Trophy)?**

1. **E2E-First** ensures you're building the right thing (defines "what works" from user perspective)
2. **Unit tests for domain/scripts** ensure pure logic is correct (edge cases E2E cannot reach)
3. **No unit tests for presentation/application** avoids ~40% test maintenance overhead from duplicating E2E coverage
4. **Development Flow**: E2E test → Implement until E2E passes → Add unit tests for domain/scripts only

**Visual Workflow**:

```mermaid
graph TD
    A[New Feature Request] --> B[Write E2E Test]
    B --> C{E2E Test}
    C -->|RED - Fails| D[Implement Feature]
    D --> E{Run E2E Test}
    E -->|Still Fails| D
    E -->|GREEN - Passes| F[Write Unit Tests]
    F --> G[Document Edge Cases]
    G --> H[Refactor with Confidence]
    H --> I[Feature Complete ✓]
    style B fill:#ff6b6b
    style C fill:#ff6b6b
    style D fill:#4ecdc4
    style E fill:#4ecdc4
    style F fill:#ffe66d
    style G fill:#ffe66d
    style H fill:#ffe66d
    style I fill:#95e1d3
```

**Example Workflow**:

```bash
---


## Navigation

[← Part 2](./02-overview.md) | [Part 4 →](./04-managing-red-tests-with-fixme.md)


**Parts**: [Part 1](./01-start.md) | [Part 2](./02-overview.md) | **Part 3** | [Part 4](./04-managing-red-tests-with-fixme.md) | [Part 5](./05-quick-reference-when-to-write-tests.md) | [Part 6](./06-test-file-naming-convention.md) | [Part 7](./07-testing-principles.md) | [Part 8](./08-playwright-best-practices.md) | [Part 9](./09-test-execution-strategies.md) | [Part 10](./10-best-practices-summary.md) | [Part 11](./11-anti-patterns-to-avoid.md) | [Part 12](./12-enforcement-and-code-review.md) | [Part 13](./13-references.md)
```
