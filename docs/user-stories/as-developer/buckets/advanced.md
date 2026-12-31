# Advanced Storage Features

> **Feature Area**: Buckets - Advanced
> **Schema**: Environment variable configuration (DEC-007)
> **E2E Specs**: `specs/buckets/advanced.spec.ts`

## Overview

Advanced storage capabilities (large file upload with streaming, storage quota enforcement) are described in [core-operations.md](./core-operations.md) as US-BUCKETS-CORE-OPERATIONS-004 and US-BUCKETS-CORE-OPERATIONS-005.

These features are accessible through the core storage API without requiring separate configuration or endpoints.

---

## US-BUCKETS-ADVANCED: Advanced Storage Features via Core API

**As a** developer,
**I want to** access advanced storage features (large file upload, quota enforcement) as part of the core storage API,
**so that** the storage API is cohesive and does not require separate configuration or endpoints for advanced use cases.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                       | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| APP-BUCKETS-ADVANCED-001        | Large file upload (>10MB) uses the same POST /api/buckets/{bucket}/files endpoint as regular uploads            | ✅     |
| APP-BUCKETS-ADVANCED-002        | Storage quota enforcement is transparent: uploads within quota succeed, uploads exceeding quota return 507      | ✅     |
| APP-BUCKETS-ADVANCED-003        | STORAGE_MAX_FILE_SIZE and STORAGE_MAX_TOTAL_SIZE env vars are validated at startup with descriptive errors      | ✅     |
| APP-BUCKETS-ADVANCED-004        | Advanced storage features require no additional app schema configuration beyond standard `buckets[]` definition | ✅     |
| APP-BUCKETS-ADVANCED-REGRESSION | Advanced storage features work end-to-end via core API                                                          | ✅     |

### Implementation References

- **Schema**: Environment variable configuration (DEC-007)
- **Related stories**: [core-operations.md](./core-operations.md) — US-BUCKETS-CORE-OPERATIONS-004 (large file upload), US-BUCKETS-CORE-OPERATIONS-005 (storage quota)
- **E2E Specs**: `specs/buckets/advanced.spec.ts`

---

## Decision References

- **DEC-007**: Storage configuration via environment variables (not app schema)
