# Upgrade to 0.48: form keys removed

> The form keys Sovrium 0.48 removes: redirect delays, anti-spam settings and busy-time calendar refresh are now the same on every app.

Use when the person asks: "antiSpam is refused on my form", "delaySeconds is refused", "how many answers can one visitor send now?".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: forms

| Removed                                                               | Replace with                                                                                                                                                                                    |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forms[].onSuccess.delaySeconds` (a redirect's, an ending's included) | Nothing: a redirect leaves as soon as the answer is accepted, its `toast` shown on the page it lands on; a redirect to another site beside a `toast` waits a fixed two seconds. Delete the key. |
| `forms[].antiSpam` (`honeypot`, `rateLimit`)                          | Nothing: every form carries the honeypot and takes at most 10 answers per visitor address (a signed-in visitor is counted on her account) and 1000 in all per 60 seconds. Delete the key.       |
| `forms[].fields[].busyTimes.refresh`                                  | Nothing: each of the host's calendars is read again every five minutes, and whenever a visitor confirms a time. Delete the key.                                                                 |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.
