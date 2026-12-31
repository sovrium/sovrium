# HTTP Operator: patch

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/patch.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-PATCH: HTTP PATCH Convenience Operator

**As a** developer,
**I want to** use a `patch` operator preconfigured for PATCH requests,
**so that** I can partially update resources on external APIs with clear intent in my configuration.

### Overview

The `patch` operator is a convenience wrapper preconfigured with `method: PATCH`. Like `post` and `put`, it defaults `Content-Type` to `application/json` when a `body` is provided. PATCH semantics signal a partial resource update (only the included fields are changed), which is the most common update pattern in modern REST APIs.

### Configuration

```yaml
automations:
  - name: partial-profile-sync
    trigger:
      type: record
      table: profiles
      events: [update]
    actions:
      - name: patchProfile
        type: http
        operator: patch
        props:
          url: 'https://api.crm.example/contacts/{{trigger.data.external_id}}'
          headers:
            Authorization: 'Bearer $env.CRM_API_KEY'
          body:
            email: '{{trigger.data.email}}'
            phone: '{{trigger.data.phone}}'
```

```yaml
automations:
  - name: update-ticket-status
    trigger:
      type: record
      table: tasks
      events: [update]
      watchFields: [status]
    actions:
      - name: syncStatus
        type: http
        operator: patch
        props:
          url: 'https://api.jira.com/rest/api/3/issue/{{trigger.data.jira_key}}'
          headers:
            Authorization: 'Basic $env.JIRA_AUTH'
          body:
            fields:
              status:
                name: '{{trigger.data.status}}'
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                         | Status |
| ------------------------------------ | --------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-PATCH-001 | PATCH operator sends a PATCH request with the provided body                       | ✅     |
| APP-AUTOMATION-ACTION-HTTP-PATCH-002 | PATCH operator defaults Content-Type to application/json when body is provided    | ✅     |
| APP-AUTOMATION-ACTION-HTTP-PATCH-003 | PATCH operator supports template variable substitution in URL, headers, and body  | ✅     |
| APP-AUTOMATION-ACTION-HTTP-PATCH-004 | PATCH operator response (status, headers, body) is accessible by subsequent steps | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/patch.ts`
- **Index**: `src/domain/models/app/automations/actions/http/index.ts`
