import { describe, expect, it } from 'vitest';
import { normalizeLink } from '../src/parsers/document-extractor';

const origin = 'https://www.diamondpaints.com';
const base = `${origin}/`;

describe('Website crawler link rules', () => {
  it.each([
    ['/collections/interior', 'https://www.diamondpaints.com/collections/interior'],
    ['/products/weather-shield?variant=123&utm_source=x', 'https://www.diamondpaints.com/products/weather-shield'],
    ['/?gad_source=1&gclid=abc', 'https://www.diamondpaints.com'],
    ['/pages/contact#form', 'https://www.diamondpaints.com/pages/contact'],
  ])('keeps %s', (href, expected) => {
    expect(normalizeLink(href, base, origin)).toBe(expected);
  });

  it.each(['/cart', '/account/login', '/checkout', 'https://facebook.com/diamond', '/cdn/logo.png', 'mailto:hi@x.com', '/search?q=red'])(
    'skips %s',
    (href) => {
      expect(normalizeLink(href, base, origin)).toBeNull();
    },
  );
});
