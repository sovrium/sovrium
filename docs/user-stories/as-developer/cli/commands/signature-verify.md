# `sovrium signature verify` — Check a Signing Export Offline

> **Feature Area**: CLI - Signatures
> **Commands**:
>
> - `sovrium signature verify <export>`

## US-CLI-COMMANDS-SIGNATURE-VERIFY: Check a signing export offline

**As a** developer,
**I want to** check the export of a signing request on any machine, without the server that produced it,
**so that** a third party can confirm the event chain, the files and the seal are intact.

### Overview

The command reads the bundle a request's export returns, recomputes every file fingerprint and every link of the event chain, checks the seal and the timestamp when they are present, and prints one line per check (`--json` prints the report). It exits 0 exactly when every check passes or is absent, and 1 otherwise. It never contacts a server.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                  | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-SIGNATURE-VERIFY-001 | The export of a completed request passes every check and exits 0; a request without a seal reports the seal and timestamp checks as absent | ✅     |
| CLI-SIGNATURE-VERIFY-002 | A bundle whose signed document was altered, or whose event chain was edited, exits 1 naming the failed check                               | ✅     |

### Implementation References

- **Wire contract**: `src/domain/models/api/signatures/export.ts`
- **E2E Spec**: `specs/cli/commands/signature-verify.spec.ts`
