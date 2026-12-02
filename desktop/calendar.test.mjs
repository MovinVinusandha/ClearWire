import assert from "node:assert/strict";
import { test } from "node:test";

const unix = (date) => Date.parse(date) / 1000;

test("Colombo calendar boundaries include local midnight and Monday", async () => {
  process.env.TZ = "Asia/Colombo";
  const { calendarColumns, calendarStart } = await import("./src/calendar.ts?colombo");
  const time = unix("2026-12-02T10:37:00+05:30");
  const hour = calendarColumns("hour", calendarStart("hour", time));
  assert.equal(hour.length, 12);
  assert.equal(hour[0].from, unix("2026-12-02T10:00:00+05:30"));
  assert.equal(hour[11].to, unix("2026-12-02T11:00:00+05:30"));
  assert.deepEqual(hour.find(({ from, to }) => time >= from && time < to), {
    from: unix("2026-12-02T10:35:00+05:30"),
    to: unix("2026-12-02T10:40:00+05:30"),
  });
  assert.equal(calendarStart("day", time), unix("2026-12-01T18:30:00Z"));
  const week = calendarColumns("week", calendarStart("week", time));
  assert.equal(week.length, 7);
  assert.equal(week[0].from, unix("2026-11-30T00:00:00+05:30"));
  for (const [year, length] of [[2024, 29], [2026, 28]]) {
    const february = unix(`${year}-02-12T12:00:00+05:30`);
    assert.equal(calendarColumns("month", calendarStart("month", february)).length, length);
  }
  assert.equal(calendarColumns("year", calendarStart("year", time)).length, 12);
});

test("New York counts actual spring-forward and fall-back hours and distinguishes the repeated hour", async () => {
  process.env.TZ = "America/New_York";
  const { calendarColumns, calendarStart, localTimeLabel } = await import("./src/calendar.ts?new-york");
  const spring = unix("2026-03-08T12:00:00Z");
  assert.equal(calendarColumns("day", calendarStart("day", spring)).length, 23);
  const autumn = unix("2026-11-01T12:00:00Z");
  const day = calendarColumns("day", calendarStart("day", autumn));
  assert.equal(day.length, 25);
  assert.equal(day[1].from, unix("2026-11-01T01:00:00-04:00"));
  assert.equal(day[1].to, day[2].from);
  assert.equal(day[2].from, unix("2026-11-01T01:00:00-05:00"));
  assert.notEqual(localTimeLabel(day[1].from), localTimeLabel(day[2].from));
  const repeated = calendarStart("hour", unix("2026-11-01T01:37:00-05:00"));
  assert.equal(repeated, day[2].from);
  assert.equal(calendarColumns("hour", repeated).length, 12);
});

test("Lord Howe preserves the elapsed portion of a clock hour after a half-hour shift", async () => {
  process.env.TZ = "Australia/Lord_Howe";
  const { calendarColumns, calendarStart } = await import("./src/calendar.ts?lord-howe");
  const time = unix("2026-10-04T02:37:00+11:00");
  const hour = calendarColumns("hour", calendarStart("hour", time));
  assert.equal(hour.length, 6);
  assert.equal(hour[0].from, unix("2026-10-04T02:30:00+11:00"));
  assert.equal(hour[5].to, unix("2026-10-04T03:00:00+11:00"));
});
