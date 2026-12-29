# 0021. Hourly leave and work location are records

- Status: accepted
- Date: 2026-12-29
- Builds on [0010](0010-availability-counts-in-measured-time.md)

## Context

Availability knew whole days only. The lead also wants to keep who works on
site or remotely, and leave for part of a day.

## Decision

- **Hourly leave has its own table.** A row in `person_time_off` is a whole day
  off for the overview, the reports, and "away now"; two hours must not be.
- **It does not change measured time.** The day stays a working day; the hours
  are listed and added up.
- **Work location is a usual week plus dates that differ.** Nothing is assumed
  for a person without either: they count as neither on site nor remote.

## Consequences

- The usual week has no history: changing it changes the counts of past periods
  too. Dates that were entered keep their location.
- Subtracting hourly leave from working time would need `WorkingSchedule` to
  know hours per person and day.
