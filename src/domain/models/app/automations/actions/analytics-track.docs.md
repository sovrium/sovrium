# Analytics Events

> Emit a named event with properties from a running automation, for metrics, digests and other sinks.

Use when the person asks: "count sign-ups by plan", "record an event each time an order ships", "send me a daily summary of what happened".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
analytics: true # required by analytics steps
tables:
  - name: members
    fields: [{ id: 1, name: plan, type: single-line-text }]
automations:
  - name: track-signup
    trigger: { type: record, table: members, events: [create] }
    actions:
      - name: trackSignup
        type: analytics
        operator: track
        props:
          event: user.signed_up
          properties:
            userId: '{{trigger.record.id}}'
            plan: '{{trigger.record.plan}}'
```

<!-- sovrium:options AnalyticsTrackActionSchema -->

## Constraints

- `event` names the event; `properties` carries its values.
- Refused at validation without `analytics` enabled: "Analytics actions require analytics configuration to be enabled".
- An in-app or email notification to a person is a `notification` step (see **Notification Actions**), of a kind declared under `notifications`.
- A daily summary is an event, a `digest/collect`, and a `cron` automation that releases the batch and sends it.

## Prove it live

Add a member: the run history shows the `trackSignup` step with the `user.signed_up` event and its `plan`.
