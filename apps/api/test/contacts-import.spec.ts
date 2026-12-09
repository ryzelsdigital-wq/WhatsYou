import { describe, expect, it } from 'vitest';
import { normalizePhone } from '@replymate/shared';
import { mapHeaders, parseCsv } from '../src/modules/contacts/csv';

describe('Contact phone numbers', () => {
  it.each([
    ['+92 300 1234567', '923001234567'],
    ['0300-1234567', '923001234567'],
    ['00971 50 123 4567', '971501234567'],
    ['923001234567', '923001234567'],
    ['(0300) 123 4567', '923001234567'],
    ['۰۳۰۰۱۲۳۴۵۶۷', '923001234567'],
    ['+1 (415) 555-0100', '14155550100'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(['', 'abc', '12345', 'call me', '+92 300 12345678901234'])('rejects "%s"', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

describe('CSV import reading', () => {
  it('reads quoted fields, commas in names and Windows line endings', () => {
    const rows = parseCsv('﻿Name,Phone,Tags\r\n"Khan, Ali",0300 1234567,"VIP; Lahore"\r\nSara,+923331112222,\r\n\r\n');
    expect(rows).toEqual([
      ['Name', 'Phone', 'Tags'],
      ['Khan, Ali', '0300 1234567', 'VIP; Lahore'],
      ['Sara', '+923331112222', ''],
    ]);
  });

  it('reads semicolon files and escaped quotes', () => {
    expect(parseCsv('name;mobile\n"Said ""Bhai""";03001234567')).toEqual([
      ['name', 'mobile'],
      ['Said "Bhai"', '03001234567'],
    ]);
  });

  it('recognises common column names', () => {
    expect(mapHeaders(['First Name', 'Last_Name', 'WhatsApp Number', 'Labels', 'City'])).toEqual({
      firstName: 0,
      lastName: 1,
      phone: 2,
      tags: 3,
      city: 4,
    });
    expect(mapHeaders(['Customer Name', 'Mobile', 'Notes'])).toEqual({ name: 0, phone: 1, notes: 2 });
  });
});
