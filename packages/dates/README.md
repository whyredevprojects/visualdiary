# @workspace/dates

Pure calendar and time-zone helpers shared by Tidemark and Sandglass: local
dates as `"YYYY-MM-DD"` strings, instants as epoch milliseconds, IANA zones
through `Intl`, and a day that rolls over at a configurable local hour
(`DEFAULT_ROLLOVER_HOUR`, 04:00).

- `localDate(instant, zone, rolloverHour?)`, `dayStart` / `dayEnd`: which day an instant belongs to and when that day begins and ends (23 or 25 hours around DST).
- `zonedTimeToUtc(date, "HH:MM", zone)`: wall clock to instant, with Temporal's "compatible" disambiguation in DST gaps and overlaps.
- Calendar maths (`addDays`, `diffDays`, `weekdayOf`, `weekStartOf`, ISO weeks, months).

Consumed as TypeScript source (no build step). An app that imports it adds
`../../packages/dates/src` to the `include` of each tsconfig project that
reaches it, as with `@workspace/accounts`.
