# Dates, Addresses & Other Answers

> Questions that store a time, a duration, a date range, a postal address, a location, a colour, formatted text or a hashed password.

Use when the person asks: "ask for check-in and check-out dates", "ask the delivery address with suggestions", "how long did the cleaning take?", "let them share their location", "a brand colour picker".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: stays
    fields:
      - { id: 1, name: check_in, type: date }
      - { id: 2, name: check_out, type: date }
      - { id: 3, name: cleaning_time, type: duration }
forms:
  - id: 1
    name: booking
    title: Your stay
    submitTo: { table: stays }
    fields:
      - {
          kind: table-field,
          column: check_in,
          rangeEnd: check_out,
          label: Your stay,
          required: true,
        }
      - { kind: table-field, column: cleaning_time, label: Cleaning time } # hours and minutes, stored in seconds
      - { kind: standalone, name: quiet_from, inputType: time, label: Quiet hours start } # HH:MM
      - kind: standalone
        name: shipping_address
        inputType: address
        address: { autocomplete: true, countries: [fr, be] } # suggestions need GEOCODER_URL
      - { kind: standalone, name: spot, inputType: location } # { latitude, longitude }
```

<!-- sovrium:options FormAddressSchema -->

## Constraints

- `duration` stores whole seconds (1 h 30 min is `5400`); a JSON duration is whole minutes in seconds, 0 to 35,999,940.
- `date-range` stores `{ start, end }`; on a table field, `rangeEnd` writes the end into a second `date` column no other field asks.
- Refused: a range missing one date or ending before it starts; a standalone range mapped into one column (ask it as a table field with `rangeEnd`); a range read by a condition, a calculation or a quote.
- `address` asks street, city, postal code and country and stores one object in a `json` column; without the operator's `GEOCODER_URL`, the parts are typed.
- `location` comes from the device's « Use my location ».
- `color` stores `#rrggbb`. `rich-text` takes bold, italic, links and lists, cleaned of scripts and images.
- `password` hides the answer and stores only a one-way hash in a `writeOnly` text column. Nothing checks an answer against it: never use it to sign anyone in.

## Prove it live

Pick 3 to 5 May on `/forms/booking`: the new stay has `check_in` 3 May and `check_out` 5 May.
