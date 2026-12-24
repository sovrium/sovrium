# Upgrade to 0.48: AI sampling, email trigger and health check keys removed

> The sampling keys of classifying AI steps and fields, the inbound email trigger limits and the instance health timeout Sovrium 0.48 removes or moves to the server.

Use when the person asks: "trigger.limits is refused on my email trigger", "how big can an incoming email be now?", "timeoutMs is refused on instance/health", "temperature is refused on my classify step".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points, and set the server variable instead.

```bash
SOVRIUM_EMAIL_INBOUND_MAX_BYTES=20971520 SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS=5000 sovrium start app.yaml
```

## Upgrading from 0.47 to 0.48: email triggers

| Removed                                                                        | Replace with                                                                                                                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `trigger.limits.messageBytes` on an email trigger                              | `SOVRIUM_EMAIL_INBOUND_MAX_BYTES` on the server, 1 KiB to 25 MiB (10 MiB when unset), the same for every email trigger. Delete the key.                      |
| `trigger.limits.attachmentBytes` on an email trigger                           | `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES` on the server, 1 KiB to 25 MiB (5 MiB when unset). Delete the key.                                              |
| `trigger.limits.perSenderPerHour`, `trigger.limits.perDay` on an email trigger | Nothing: one sender starts at most 20 runs an hour and an automation at most 500 a day from mail, on every app. Delete the keys; the attachment count stays. |

## Upgrading from 0.47 to 0.48: instance health checks

| Removed                                        | Replace with                                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `props.timeoutMs` on an `instance/health` step | `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` on the server, 100 to 60000 milliseconds (10000 when unset). Delete the key. |

## Upgrading from 0.47 to 0.48: sampling

| Removed                                                                                                                                              | Replace with                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `props.temperature`, `props.maxTokens` on an `ai` `classify` or `extract` step                                                                       | Nothing: the step is always asked with temperature 0 and an answer budget sized from what it asks for, so the same input gets the same answer. Only `ai/generate` takes them. |
| `tables[].fields[].temperature`, `tables[].fields[].maxTokens` on an `ai-categorize`, `ai-extract`, `ai-sentiment`, `ai-tag` or `ai-translate` field | Nothing: the field is always asked with temperature 0 and an answer budget sized from what it asks for. Only `ai-generate` and `ai-summary` take them.                        |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.
