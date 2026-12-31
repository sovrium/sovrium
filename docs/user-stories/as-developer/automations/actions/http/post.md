# HTTP Operator: post

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/post.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-POST: HTTP POST Convenience Operator

**As a** developer,
**I want to** use a `post` operator preconfigured for POST requests,
**so that** I can send data to APIs with sensible defaults for content creation.

### Overview

The `post` operator is a convenience wrapper preconfigured with `method: POST`. It defaults `Content-Type` to `application/json` when a `body` is provided and no explicit `Content-Type` header is set. This covers the most common write operation: sending JSON payloads to external APIs for resource creation.

### Configuration

```yaml
automations:
  - name: create-slack-message
    trigger:
      type: record
      table: incidents
      events: [create]
    actions:
      - name: notifySlack
        type: http
        operator: post
        props:
          url: https://hooks.slack.com/services/T00/B00/xxx
          body:
            text: 'New incident: {{trigger.data.title}} (severity: {{trigger.data.severity}})'
```

```yaml
automations:
  - name: sync-contact-to-hubspot
    trigger:
      type: record
      table: contacts
      events: [create]
    actions:
      - name: createContact
        type: http
        operator: post
        props:
          url: https://api.hubapi.com/crm/v3/objects/contacts
          headers:
            Authorization: 'Bearer $env.HUBSPOT_API_KEY'
          body:
            properties:
              email: '{{trigger.data.email}}'
              firstname: '{{trigger.data.first_name}}'
              lastname: '{{trigger.data.last_name}}'
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                               | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-POST-001 | POST operator sends a POST request with the provided body                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-HTTP-POST-002 | POST operator defaults Content-Type to application/json when body is provided                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-HTTP-POST-003 | POST operator allows overriding the default Content-Type via explicit headers                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-HTTP-POST-004 | POST operator supports template variable substitution in URL, headers, and body                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-HTTP-POST-005 | POST operator response (status, headers, body) is accessible by subsequent steps                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-HTTP-POST-006 | A header value a template fills with a number is sent as its text, and body values a template fills keep their number and list types                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-HTTP-POST-007 | Outside a loop, a body value that is exactly one template keeps the type of what it names: a record, a yes/no field, an empty field and a list arrive as an object, a boolean, null and a list, a template naming nothing leaves its key out, and text around a template makes a string | ✅     |
| APP-AUTOMATION-ACTION-HTTP-POST-008 | Outside a loop, a number field a whole template names arrives as a number, while a text field holding only digits arrives as the same text                                                                                                                                              | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/post.ts`
- **Index**: `src/domain/models/app/automations/actions/http/index.ts`
