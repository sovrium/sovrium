# Calendar

A calendar: a month of days to pick one date, a range, or several, inline on the page.

The `calendar` component type of the config.

## Do

- Use when the person asks: "show the bookings on a calendar", "a weekly view of our appointments", "show leave requests from their first to their last day", "mark all-day events".

## Don't

- Refused: a `by` that is not a date or date-and-time detail; with no `by`, the first date detail is used, and an entity without one is refused until a date detail is added.
