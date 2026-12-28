import { expect, test } from 'vitest'
import { comingStart, dateRange, dayLabel, isoWeek, localDate, shortDay } from './dates'

test('days are labelled by weekday and day of the month, across a month end', () => {
  expect(dayLabel('2026-10-26', 0)).toBe('Mon 26')
  expect(dayLabel('2026-10-26', 5)).toBe('Sat 31')
  expect(dayLabel('2026-10-26', 6)).toBe('Sun 1')
  expect(dayLabel('2026-12-31', 1)).toBe('Fri 1')
})

test('a range in one month names the month once', () => {
  expect(dateRange('2026-09-21', 7)).toBe('Mon 21 – Sun 27 Sep')
  expect(dateRange('2026-10-21', 1)).toBe('Wed 21 Oct')
})

test('a range across two months names both', () => {
  expect(dateRange('2026-10-26', 7)).toBe('Mon 26 Oct – Sun 1 Nov')
  expect(dateRange('2026-12-28', 7)).toBe('Mon 28 Dec – Sun 3 Jan')
})

test('the local date is the browser clock’s day, not the UTC one', () => {
  expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  expect(localDate(new Date(2026, 10, 30, 0, 1))).toBe('2026-11-30')
  expect(localDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
})

test('ISO weeks start on Monday; week 1 holds the first Thursday', () => {
  expect(isoWeek(new Date(2026, 8, 21))).toBe(39)
  expect(isoWeek(new Date(2026, 0, 1))).toBe(1)
  expect(isoWeek(new Date(2027, 0, 1))).toBe(53)
  expect(isoWeek(new Date(2024, 11, 30))).toBe(1)
})

test.each([
  ['2026-12-21', '2026-12-23', '2026-12-28'], // Monday, opened on Wednesday
  ['2026-12-16', '2026-12-23', '2026-12-23'], // the same weekday: today
  ['2026-12-23', '2026-12-23', '2026-12-23'],
  ['2027-01-04', '2026-12-23', '2027-01-04'], // still to come
  ['2026-12-25', '2026-12-30', '2027-01-01'], // across the year
  ['2026-03-23', '2026-03-30', '2026-03-30'], // across a clock change
  ['2025-01-06', '2026-12-23', '2026-12-28'], // long ago
])('a plan start of %s, seen on %s, comes to %s', (start, today, expected) => {
  expect(comingStart(start, today)).toBe(expected)
})

test('a moment’s day has its year only when that is not this year', () => {
  const now = new Date(2026, 11, 28)
  expect(shortDay('2026-12-20T12:00:00Z', 'en', now)).toBe('20 Dec')
  expect(shortDay('2025-12-20T12:00:00Z', 'en', now)).toBe('20 Dec 2025')
})
