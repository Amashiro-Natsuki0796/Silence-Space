/**
 * Unit tests for TimeFormatter.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  formatDate,
  formatLongDate,
  formatStampedLine,
  formatTime,
} from '../TimeFormatter.ts';

describe('formatTime', () => {
  it('zero-pads local HH:mm:ss', () => {
    expect(formatTime(new Date(2026, 0, 5, 9, 3, 4))).toBe('09:03:04');
  });

  it('formats midnight and noon', () => {
    expect(formatTime(new Date(2026, 0, 5, 0, 0, 0))).toBe('00:00:00');
    expect(formatTime(new Date(2026, 0, 5, 12, 30, 59))).toBe('12:30:59');
  });
});

describe('formatDate', () => {
  it('formats YYYY-MM-DD', () => {
    expect(formatDate(new Date(2026, 11, 10, 13, 45, 0))).toBe('2026-12-10');
    expect(formatDate(new Date(2026, 0, 1, 0, 0, 0))).toBe('2026-01-01');
  });
});

describe('formatLongDate', () => {
  it('formats weekday, day month year', () => {
    expect(formatLongDate(new Date(2026, 11, 10, 9, 5, 7))).toBe('Thursday, 10 December 2026');
    expect(formatLongDate(new Date(2026, 0, 5, 12, 0, 0))).toBe('Monday, 5 January 2026');
  });

  it('falls back when Intl is unavailable', () => {
    const original = Intl.DateTimeFormat;
    // Simulate an environment without working Intl formatting.
    const spy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('Intl unavailable');
    });
    try {
      expect(formatLongDate(new Date(2026, 11, 10, 9, 5, 7))).toBe('Thursday, 10 December 2026');
    } finally {
      spy.mockRestore();
      expect(Intl.DateTimeFormat).toBe(original);
    }
  });
});

describe('formatStampedLine', () => {
  it('wraps the message in a bracketed timestamp', () => {
    expect(formatStampedLine(new Date(2026, 0, 5, 9, 3, 4), 'Github login: A')).toBe(
      '[09:03:04] Github login: A',
    );
  });
});
