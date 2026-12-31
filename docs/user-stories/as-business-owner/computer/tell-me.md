# Tell Me on My Computer

> **Feature Area**: Computer - Notifications
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Notify](../../as-developer/automations/actions/computer/notify.md)

## Context

Some events cannot wait until the owner next opens the app: a large order, a payment that failed, a
client who answered. She asks the assistant for it in her own words, and a notice appears on her
screen, like the ones her other applications show.

---

## US-COMPUTER-TELL-ME: Be told on my computer when something important happens

**As a** business owner,
**I want to** see a notice on my computer when something I care about happens in my app,
**so that** I react at once without keeping the app open or watching my inbox.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                                | Status |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN the person asks "tell me on my computer when an order over 500 euros comes in", WHEN the assistant has made the change, THEN it says in one sentence what will happen, and asks no permission card | [ ]    |
| —       | GIVEN that change, WHEN such an order is created, THEN a notice from Sovrium appears on her screen, under her app's name, naming the customer and the amount                                             | [ ]    |
| —       | GIVEN Sovrium has never shown a notice on this computer, WHEN the first one is due, THEN the system asks her once whether Sovrium may show notices, in Sovrium's name                                    | [ ]    |
| —       | GIVEN she refused notices, WHEN one is due, THEN nothing appears, and the app's activity says notices are off and where to turn them back on                                                             | [ ]    |
| —       | GIVEN a burst of events, WHEN many notices are due in a minute, THEN only a few appear and the rest are noted in the app's activity, so her screen is not flooded                                        | [ ]    |
| —       | GIVEN her app put online on a server, WHEN such an order comes in, THEN no notice is attempted, the app keeps working, and its activity says notices only appear in the desktop app                      | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-NOTIFY`; the in-app notifications a member finds inside the app are a different feature (`US-AUTOMATIONS-ACTIONS-NOTIFICATION`).
