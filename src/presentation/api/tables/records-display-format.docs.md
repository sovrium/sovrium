# Raw and Display Values

> Read records with money, dates, durations and attachments rendered for a human, beside the raw value to calculate with.

Use when the person asks: "show the price with the euro sign", "dates in Paris time from the API", "durations as hours and minutes", "why does the API return a number and not the formatted amount".

## Operation

No operation ships for this yet: add `format=display` to a read. Each formatted field becomes `{ value, displayValue, … }`, so the raw value stays there.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/orders/records?format=display&timezone=Europe/Paris"
```

## Constraints

- Currency: symbol, decimal places and locale grouping.
- Date, date-time and time: the configured format. `?timezone=` overrides the rendering zone, which `displayTimezone` names. A date is a day and names no zone, even when the field declares a `timeZone`.
- Duration: `h:mm`, `h:mm:ss` or decimal hours, per the field.
- Single and multiple attachments: the upload constraints the field declares, where it declares any.
- Other types come back unchanged, and so does a date with no value or one that does not read as a date: it has no display form, so an empty date reads `null`, never today.
- Write back the raw value, never the rendered one.
- The single-record read accepts only `display`: `?format=raw` answers `400` there. Omit the parameter for raw values. On the list endpoint `raw` is accepted and changes nothing.
- Signed attachment URLs appear whatever `format` says.

## Prove it live

The call above answers a currency field as an object holding `value`, the stored number, and `displayValue`, the amount with its symbol; without `format` it answers the number alone.
