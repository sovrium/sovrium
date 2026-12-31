# HTTP Operator: delete

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/delete.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-DELETE: HTTP DELETE Convenience Operator

**As a** developer,
**I want to** use a `delete` operator preconfigured for DELETE requests,
**so that** I can remove resources on external APIs with explicit intent in my configuration.

### Overview

The `delete` operator is a convenience wrapper preconfigured with `method: DELETE`. It supports an optional `body` field since some APIs accept a body with DELETE requests (e.g., bulk deletion payloads), but does not require one. This makes destructive intent immediately visible in the automation YAML.

### Configuration

```yaml
automations:
  - name: cascade-delete-to-crm
    trigger:
      type: record
      table: contacts
      events: [delete]
    actions:
      - name: removeFromCrm
        type: http
        operator: delete
        props:
          url: 'https://api.crm.example/contacts/{{trigger.data.external_id}}'
          headers:
            Authorization: 'Bearer $env.CRM_API_KEY'
```

```yaml
automations:
  - name: bulk-cleanup
    trigger:
      type: cron
      expression: '0 3 * * 0'
    actions:
      - name: purgeExpired
        type: http
        operator: delete
        props:
          url: https://api.storage.example/objects/expired
          headers:
            Authorization: 'Bearer $env.STORAGE_KEY'
          body:
            olderThanDays: 90
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                         | Status |
| ------------------------------------- | --------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-DELETE-001 | DELETE operator sends a DELETE request to the configured URL                      | ✅     |
| APP-AUTOMATION-ACTION-HTTP-DELETE-002 | DELETE operator supports an optional body for APIs that accept it                 | ✅     |
| APP-AUTOMATION-ACTION-HTTP-DELETE-003 | DELETE operator supports template variable substitution in URL, headers, and body | ✅     |
| APP-AUTOMATION-ACTION-HTTP-DELETE-004 | DELETE operator response (status, headers, body) is accessible by next steps      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/delete.ts`
- **Index**: `src/domain/models/app/automations/actions/http/index.ts`
