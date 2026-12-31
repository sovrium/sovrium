# HTTP Operator: get

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/get.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-GET: HTTP GET Convenience Operator

**As a** developer,
**I want to** use a `get` operator preconfigured for GET requests,
**so that** I can fetch data from APIs without specifying the method manually.

### Overview

The `get` operator is a convenience wrapper around the generic `request` operator, preconfigured with `method: GET`. It omits the `body` field since GET requests should not include a request body per HTTP semantics. This simplifies the most common read operation: fetching data from an external endpoint.

### Competitive Context

All major platforms (n8n, Zapier, Make, Retool) use a single generic HTTP module where the method is selected from a dropdown rather than offering separate method-specific actions. Sovrium provides both approaches: the generic `request` operator for power users, and method-specific operators like `get` for simpler, more readable configurations. This aligns with Sovrium's configuration-as-code philosophy where YAML readability matters.

### Configuration

```yaml
automations:
  - name: fetch-exchange-rates
    trigger:
      type: cron
      expression: '0 9 * * *'
    actions:
      - name: getRates
        type: http
        operator: get
        props:
          url: https://api.exchangerate.host/latest?base=EUR
          headers:
            Accept: application/json
```

```yaml
automations:
  - name: check-order-status
    trigger:
      type: record
      table: orders
      events: [update]
    actions:
      - name: checkStatus
        type: http
        operator: get
        props:
          url: 'https://api.shipping.example/track/{{trigger.data.tracking_id}}'
          headers:
            Authorization: 'Bearer $env.SHIPPING_API_KEY'
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                   | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-GET-001 | GET operator sends a GET request to the configured URL                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-HTTP-GET-002 | GET operator does not accept a `body` field (schema validation rejects it)                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-HTTP-GET-003 | GET operator supports template variable substitution in URL and headers                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-HTTP-GET-004 | GET operator response (status, headers, body) is accessible by next steps                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-HTTP-GET-005 | The credential headers of a request read `***` in the run history whichever action sends it (`get`, `post`, `put`, `patch`, `delete`, `request` or `webhook/send`), and are sent as written | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/get.ts`
- **Index**: `src/domain/models/app/automations/actions/http/index.ts`
