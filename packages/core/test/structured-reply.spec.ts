import { describe, expect, it } from 'vitest';
import { expandWithAliases, formatImprovements, parseStructuredReply } from '../src/rag/rag-pipeline.service';

describe('parseStructuredReply', () => {
  it('accepts a normal reply', () => {
    expect(parseStructuredReply({ messages: ['Hi'], handoff: false, handoff_reason: '', confidence: 0.9 })).toMatchObject({
      messages: ['Hi'],
      handoff: false,
      confidence: 0.9,
    });
  });
  it('accepts a single string, text confidence and percentages', () => {
    expect(parseStructuredReply({ messages: 'Hello', handoff: 'false', confidence: '0.8' })).toMatchObject({ messages: ['Hello'], confidence: 0.8 });
    expect(parseStructuredReply({ messages: ['a'], handoff: false, confidence: 85 }).confidence).toBe(0.85);
  });
  it('keeps every message when the model sends more than three', () => {
    const r = parseStructuredReply({ messages: ['a', 'b', 'c', 'd'], handoff: false, confidence: 0.9 });
    expect(r.messages).toEqual(['a', 'b', 'c\nd']);
  });
  it('fills in a missing confidence instead of failing', () => {
    expect(parseStructuredReply({ messages: ['ok'], handoff: false }).confidence).toBe(0.8);
    expect(parseStructuredReply({ messages: ['ok'], handoff: true }).confidence).toBe(0.3);
  });
  it('converts Markdown bold to WhatsApp bold', () => {
    expect(parseStructuredReply({ messages: ['Price is **Rs 4,686**.'], handoff: false, confidence: 1 }).messages).toEqual(['Price is *Rs 4,686*.']);
  });
  it('fails only when there is nothing to send', () => {
    expect(() => parseStructuredReply({ handoff: false })).toThrow();
  });
});

describe('owner improvements', () => {
  const rows = [
    { kind: 'ALIAS', phrase: 'weathershield, weather shield', text: 'Ace Weather Defender (exterior paint)' },
    { kind: 'NOTE', phrase: null, text: 'Always ask for the city before giving a price.' },
  ];
  it('adds what the customer means to the search', () => {
    expect(expandWithAliases('weathershield price', 'Weathershield ka rate?', rows)).toBe('weathershield price Ace Weather Defender (exterior paint)');
    expect(expandWithAliases('gloss enamel', 'gloss enamel', rows)).toBe('gloss enamel');
  });
  it('matches whole words only', () => {
    expect(expandWithAliases('x', 'weathershieldx', rows)).toBe('x');
  });
  it('writes prompt lines', () => {
    expect(formatImprovements(rows)).toBe(
      '- When a customer says "weathershield" or "weather shield", they mean: Ace Weather Defender (exterior paint)\n- Always ask for the city before giving a price.',
    );
    expect(formatImprovements([])).toBe('None');
  });
});
