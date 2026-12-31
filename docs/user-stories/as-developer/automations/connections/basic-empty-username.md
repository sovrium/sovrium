# Basic Connection With an Empty Username

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/props.ts` (`BasicPropsSchema.username`, already a string)
> **E2E Specs**: `specs/automations/connections/basic-empty-username.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-CONNECTIONS-BASIC-EMPTY-USERNAME: Authenticate With a Key Sent as the Basic Password

**As a** developer connecting an API that authenticates with HTTP Basic, an empty username and the API key as the password,
**I want to** declare a `basic` connection whose `username` is empty,
**so that** Lemlist and similar APIs work from a connection instead of a hand-written `Authorization` header holding my key.

### Overview

Several APIs take their key as the Basic password and ignore the username — Lemlist documents `Authorization: Basic base64(":<api key>")`, with nothing before the colon.

An empty username is sent as such whenever a password is set: the credentials are `:<password>`. A connection whose username and password are both empty still fails the step, naming the connection, and makes no request: there is nothing to authenticate with.

```yaml
connections:
  - name: lemlist
    type: basic
    props:
      username: ''
      password: $env.LEMLIST_API_KEY
```

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                                   | Status |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-BASIC-EMPTY-USERNAME-001        | An empty username with a password sends `Basic` credentials of the form `:<password>` and the call succeeds | ✅     |
| APP-AUTOMATION-CONNECTION-BASIC-EMPTY-USERNAME-002        | A connection with an empty username and an empty password fails the step naming it, and makes no request    | ✅     |
| APP-AUTOMATION-CONNECTION-BASIC-EMPTY-USERNAME-REGRESSION | An automation can call an API that takes its key as the Basic password                                      | ✅     |

### E2E Spec File

- `specs/automations/connections/basic-empty-username.spec.ts`

### Implementation References

- **No schema change**: `username` is a plain string, which may be empty.
- **Runtime**: the static Basic header builder refuses only when both parts are empty.
