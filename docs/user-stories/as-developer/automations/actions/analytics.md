# Action Type: Analytics

> **Feature Area**: Automations - Analytics Action
> **Schema**: `src/domain/models/app/automations/actions/analytics/index.ts`

## US-AUTOMATIONS-ACTIONS-ANALYTICS: Analytics Action

**As a** developer,
**I want to** configure analytics actions with the `track` operator,
**so that** automations can track custom events for analytics and monitoring.

### Overview

The analytics action enables automations to record custom events in the unified `system.analytics_events` table (see [Unified Events Model](../../analytics/unified-events-model.md)). Each tracked event is stored with `event_type: 'track'` and the supplied event name and properties in the JSONB `properties` column. This is useful for tracking business events (order completed, user upgraded), monitoring automation health, and building dashboards.

**Cross-domain dependency**: This action writes to the unified analytics store. The `analytics` property must be configured in the app schema for events to be persisted.

### Configuration

```yaml
automations:
  - name: track-order-completed
    trigger:
      type: record
      table: orders
      events: [update]
      watchFields: [status]
      condition:
        conditions:
          - field: '{{record.status}}'
            operator: equals
            value: completed
    actions:
      - name: trackEvent
        type: analytics
        operator: track
        props:
          event: order-completed
          properties:
            orderId: '{{trigger.data.id}}'
            total: '{{number trigger.data.total}}'
            currency: '{{trigger.data.currency}}'
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                              | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-ANALYTICS-TRACK-001 | Analytics action tracks custom events                                                  | ✅     |
| APP-AUTOMATION-ACTION-ANALYTICS-TRACK-002 | Analytics `track` action supports optional `properties` object with key-value metadata | ✅     |
| APP-AUTOMATION-ACTION-ANALYTICS-TRACK-003 | Analytics `track` action requires the `event` prop to be a non-empty template string   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/analytics/track.ts`
- **Index**: `src/domain/models/app/automations/actions/analytics/index.ts`
