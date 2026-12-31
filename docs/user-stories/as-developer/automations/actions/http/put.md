# HTTP Operator: put

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/put.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-PUT: HTTP PUT Convenience Operator

**As a** developer,
**I want to** use a `put` operator preconfigured for PUT requests,
**so that** I can replace resources on external APIs with a clear, intent-revealing configuration.

### Overview

The `put` operator is a convenience wrapper preconfigured with `method: PUT`. Like `post`, it defaults `Content-Type` to `application/json` when a `body` is provided. PUT semantics signal a full resource replacement, making the intent of the automation step immediately obvious in the YAML configuration.

### Configuration

```yaml
automations:
  - name: sync-profile-update
    trigger:
      type: record
      table: profiles
      events: [update]
    actions:
      - name: replaceProfile
        type: http
        operator: put
        props:
          url: 'https://api.crm.example/contacts/{{trigger.data.external_id}}'
          headers:
            Authorization: 'Bearer $env.CRM_API_KEY'
          body:
            name: '{{trigger.data.full_name}}'
            email: '{{trigger.data.email}}'
            phone: '{{trigger.data.phone}}'
            updatedAt: '{{trigger.timestamp}}'
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                       | Status |
| ---------------------------------- | ------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-PUT-001 | PUT operator sends a PUT request with the provided body                         | ✅     |
| APP-AUTOMATION-ACTION-HTTP-PUT-002 | PUT operator defaults Content-Type to application/json when body is provided    | ✅     |
| APP-AUTOMATION-ACTION-HTTP-PUT-003 | PUT operator supports template variable substitution in URL, headers, and body  | ✅     |
| APP-AUTOMATION-ACTION-HTTP-PUT-004 | PUT operator response (status, headers, body) is accessible by subsequent steps | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/put.ts`
- **Index**: `src/domain/models/app/automations/actions/http/index.ts`
