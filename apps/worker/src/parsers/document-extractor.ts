import * as cheerio from 'cheerio';
import ExcelJS from 'exceljs';
import { XMLParser } from 'fast-xml-parser';
import mammoth from 'mammoth';
import Papa from 'papaparse';
import { assertSafePublicUrl } from '@replymate/core';
import type { ExtractedSection } from './heading-chunker';

// Use internal entry directly to avoid pdf-parse's index.js test-file quirk
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (
  buffer: Buffer,
  options?: {
    pagerender?: (pageData: {
      getTextContent: () => Promise<{
        items: Array<{ str?: string; hasEOL?: boolean; transform?: number[] }>;
      }>;
    }) => Promise<string>;
  },
) => Promise<{ text: string; numpages: number }>;

function reconstructPdfPageLines(
  items: Array<{ str?: string; hasEOL?: boolean; transform?: number[] }>,
): string {
  const lines: string[] = [];
  let currentLine = '';
  let lastY: number | null = null;

  for (const item of items) {
    const str = item.str ?? '';
    const y = Array.isArray(item.transform) && typeof item.transform[5] === 'number'
      ? item.transform[5]
      : null;

    if (lastY !== null && y !== null) {
      const yDiff = Math.abs(y - lastY);
      if (yDiff > 2) {
        if (currentLine.trim()) {
          lines.push(currentLine.trim());
        }
        if (yDiff > 18 && lines.length > 0 && lines[lines.length - 1] !== '') {
          lines.push('');
        }
        currentLine = '';
      }
    }

    if (str) {
      if (currentLine && !currentLine.endsWith(' ') && !str.startsWith(' ')) {
        currentLine += ' ';
      }
      currentLine += str;
    }

    if (item.hasEOL) {
      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }
      currentLine = '';
    }

    if (y !== null) {
      lastY = y;
    }
  }

  if (currentLine.trim()) {
    lines.push(currentLine.trim());
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function htmlToHeadingMarkdown(html: string): string {
  const $ = cheerio.load(html);
  $('script, style, noscript, iframe, svg, nav, footer').remove();

  const lines: string[] = [];
  $('h1, h2, h3, h4, h5, h6, p, li, tr').each((_idx, el) => {
    const tag = el.tagName?.toLowerCase();
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (!text) return;

    if (tag === 'h1') lines.push(`\n# ${text}`);
    else if (tag === 'h2') lines.push(`\n## ${text}`);
    else if (tag === 'h3') lines.push(`\n### ${text}`);
    else if (tag === 'h4' || tag === 'h5' || tag === 'h6') lines.push(`\n#### ${text}`);
    else if (tag === 'li') lines.push(`- ${text}`);
    else if (tag === 'tr') {
      const cells = $(el)
        .find('th, td')
        .map((_i, c) => $(c).text().replace(/\s+/g, ' ').trim())
        .get()
        .filter(Boolean);
      if (cells.length > 0) lines.push(cells.join(' | '));
    } else {
      lines.push(text);
    }
  });

  if (lines.length > 0) {
    return lines.join('\n\n');
  }
  return $.text().replace(/\s+/g, ' ').trim();
}

export async function extractDocumentSections(params: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  sourceName: string;
}): Promise<ExtractedSection[]> {
  const ext = params.fileName.split('.').pop()?.toLowerCase() ?? '';
  const mime = params.mimeType.toLowerCase();

  if (ext === 'pdf' || mime === 'application/pdf') {
    const pages: ExtractedSection[] = [];
    let pageCounter = 0;

    await pdfParse(params.buffer, {
      pagerender: async (pageData) => {
        pageCounter += 1;
        const pageNum = pageCounter;
        const content = await pageData.getTextContent();
        const pageText = reconstructPdfPageLines(content.items);
        if (pageText) {
          pages.push({
            sourceName: params.sourceName,
            page: pageNum,
            text: pageText,
          });
        }
        return pageText;
      },
    });

    if (pages.length === 0) {
      throw new Error(
        'No selectable text was found in this PDF. If this is a scanned or image-only PDF, upload a text-based PDF, DOCX, TXT, CSV, or XLSX file.',
      );
    }

    return pages;
  }

  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const htmlResult = await mammoth.convertToHtml({ buffer: params.buffer });
    const markdown = htmlToHeadingMarkdown(htmlResult.value);
    return [{ sourceName: params.sourceName, text: markdown }];
  }

  if (ext === 'csv' || mime.includes('csv')) {
    const csvText = params.buffer.toString('utf8');
    const parsed = Papa.parse<Record<string, string>>(csvText, {
      header: true,
      skipEmptyLines: true,
    });
    const rows = parsed.data.map((row, idx) => {
      const pairs = Object.entries(row)
        .filter(([, val]) => val !== undefined && String(val).trim() !== '')
        .map(([k, v]) => `${k.trim()}: ${String(v).trim()}`);
      return `Row ${idx + 1}: ${pairs.join(' | ')}`;
    });
    return [{ sourceName: params.sourceName, text: `# ${params.sourceName}\n\n${rows.join('\n')}` }];
  }

  if (
    ext === 'xlsx' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(params.buffer as unknown as ArrayBuffer);
    const sections: ExtractedSection[] = [];

    workbook.eachSheet((worksheet) => {
      const headers: string[] = [];
      const lines: string[] = [`# ${worksheet.name}`];

      worksheet.eachRow((row, rowNumber) => {
        const values = (row.values as unknown[]).slice(1).map((cell) => {
          if (cell && typeof cell === 'object' && 'text' in cell) {
            return String((cell as { text: unknown }).text ?? '').trim();
          }
          return String(cell ?? '').trim();
        });

        if (rowNumber === 1) {
          headers.push(...values);
          return;
        }

        const pairs = values
          .map((val, colIdx) => {
            if (!val) return null;
            const colName = headers[colIdx] || `Col ${colIdx + 1}`;
            return `${colName}: ${val}`;
          })
          .filter(Boolean);

        if (pairs.length > 0) {
          lines.push(`Row ${rowNumber - 1}: ${pairs.join(' | ')}`);
        }
      });

      if (lines.length > 1) {
        sections.push({
          sourceName: `${params.sourceName} (${worksheet.name})`,
          text: lines.join('\n'),
        });
      }
    });

    return sections;
  }

  // Plain TXT / MD
  return [{ sourceName: params.sourceName, text: params.buffer.toString('utf8') }];
}

async function fetchPublicSafe(rawUrl: string): Promise<{ body: string; contentType: string; finalUrl: string }> {
  let currentUrl = rawUrl;
  for (let redirects = 0; redirects < 4; redirects++) {
    await assertSafePublicUrl(currentUrl);
    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'User-Agent': 'ReplyMateBot/1.0 (+https://replymate.local)',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`Redirect without location at ${currentUrl}`);
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${currentUrl}`);
    }

    const contentType = res.headers.get('content-type') ?? '';
    const body = await res.text();
    return { body, contentType, finalUrl: currentUrl };
  }
  throw new Error('Too many HTTP redirects.');
}

async function collectSitemapUrls(sitemapUrl: string, maxPages: number, visited = new Set<string>()): Promise<string[]> {
  if (visited.has(sitemapUrl) || visited.size > 20) return [];
  visited.add(sitemapUrl);

  const { body } = await fetchPublicSafe(sitemapUrl);
  const parser = new XMLParser({ ignoreAttributes: true });
  const parsed = parser.parse(body) as {
    urlset?: { url?: Array<{ loc?: string }> | { loc?: string } };
    sitemapindex?: { sitemap?: Array<{ loc?: string }> | { loc?: string } };
  };

  const results: string[] = [];

  if (parsed.sitemapindex?.sitemap) {
    const subs = Array.isArray(parsed.sitemapindex.sitemap)
      ? parsed.sitemapindex.sitemap
      : [parsed.sitemapindex.sitemap];
    for (const sub of subs) {
      if (results.length >= maxPages) break;
      if (sub.loc) {
        const nested = await collectSitemapUrls(sub.loc, maxPages - results.length, visited);
        results.push(...nested);
      }
    }
  }

  if (parsed.urlset?.url) {
    const urls = Array.isArray(parsed.urlset.url) ? parsed.urlset.url : [parsed.urlset.url];
    for (const entry of urls) {
      if (results.length >= maxPages) break;
      if (entry.loc && (entry.loc.startsWith('http://') || entry.loc.startsWith('https://'))) {
        results.push(entry.loc);
      }
    }
  }

  return results.slice(0, maxPages);
}

export async function crawlWebSource(params: {
  sourceUrl: string;
  crawlSitemap: boolean;
  maxPages: number;
  sourceName: string;
}): Promise<ExtractedSection[]> {
  const cap = Math.min(Math.max(params.maxPages, 1), 50);
  let targetUrls: string[] = [];

  if (params.crawlSitemap) {
    const candidateSitemap = params.sourceUrl.toLowerCase().includes('.xml')
      ? params.sourceUrl
      : `${new URL(params.sourceUrl).origin}/sitemap.xml`;
    try {
      targetUrls = await collectSitemapUrls(candidateSitemap, cap);
    } catch {
      // Fall back to direct URL if sitemap is unavailable
      targetUrls = [params.sourceUrl];
    }
    if (targetUrls.length === 0) {
      targetUrls = [params.sourceUrl];
    }
  } else {
    targetUrls = [params.sourceUrl];
  }

  const sections: ExtractedSection[] = [];
  for (const url of targetUrls.slice(0, cap)) {
    try {
      const { body, contentType, finalUrl } = await fetchPublicSafe(url);
      const isHtml = contentType.includes('html') || body.trimStart().startsWith('<');
      const text = isHtml ? htmlToHeadingMarkdown(body) : body;
      const $ = isHtml ? cheerio.load(body) : null;
      const pageTitle = $ ? $('title').text().trim() : '';

      if (text.trim().length > 0) {
        sections.push({
          sourceName: pageTitle || params.sourceName,
          url: finalUrl,
          text,
        });
      }
    } catch {
      // Skip individual failed crawl URLs while retaining healthy pages
    }
  }

  return sections;
}

