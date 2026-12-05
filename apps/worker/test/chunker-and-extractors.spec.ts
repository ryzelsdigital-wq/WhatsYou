import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { extractDocumentSections } from '../src/parsers/document-extractor';
import { chunkExtractedSections, countTokens } from '../src/parsers/heading-chunker';

describe('Heading Chunker & Document Extractors', () => {
  it('respects Markdown headings and chunks near ~800 tokens with overlap and metadata', () => {
    const longParagraph = Array.from({ length: 180 }, (_, i) => `Product item ${i} costs $25.`).join(' ');
    const chunks = chunkExtractedSections([
      {
        sourceName: 'Catalog.pdf',
        page: 2,
        text: `# Pricing Overview\n\nWe offer starter and pro plans.\n\n# Detailed Catalog\n\n${longParagraph}`,
      },
    ]);

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0]?.metadata).toMatchObject({
      sourceName: 'Catalog.pdf',
      page: 2,
      heading: 'Pricing Overview',
    });
    expect(chunks[1]?.metadata.heading).toBe('Detailed Catalog');
    for (const c of chunks) {
      expect(countTokens(c.content)).toBeLessThanOrEqual(860);
    }
  });

  it('extracts CSV and XLSX rows with column header context', async () => {
    const csvBuffer = Buffer.from('Item,Price,City\nWidget A,500 PKR,Lahore\nWidget B,900 PKR,Karachi', 'utf8');
    const csvSections = await extractDocumentSections({
      buffer: csvBuffer,
      fileName: 'catalog.csv',
      mimeType: 'text/csv',
      sourceName: 'Catalog CSV',
    });

    expect(csvSections[0]?.text).toContain('Item: Widget A | Price: 500 PKR | City: Lahore');

    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Services');
    sheet.addRow(['Service', 'Fee']);
    sheet.addRow(['Consultation', '1500 PKR']);
    const xlsxBuffer = Buffer.from(await wb.xlsx.writeBuffer());

    const xlsxSections = await extractDocumentSections({
      buffer: xlsxBuffer,
      fileName: 'services.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      sourceName: 'Services Workbook',
    });
    expect(xlsxSections[0]?.text).toContain('Service: Consultation | Fee: 1500 PKR');
  });

  it('splits multi-paragraph documents into granular overlapping chunks at targetTokens=350', () => {
    const sections = Array.from({ length: 4 }, (_, pageIdx) => ({
      sourceName: 'MultiPage.pdf',
      page: pageIdx + 1,
      text: Array.from(
        { length: 8 },
        (__, paraIdx) =>
          `Page ${pageIdx + 1} Paragraph ${paraIdx + 1}: ` +
          'Our enterprise package includes dedicated WhatsApp support, PDF RAG indexing, lead extraction, and custom analytics reporting. '.repeat(3),
      ).join('\n\n'),
    }));

    const chunks = chunkExtractedSections(sections, { targetTokens: 350, overlapTokens: 60 });
    expect(chunks.length).toBeGreaterThanOrEqual(8);
    for (const c of chunks) {
      expect(countTokens(c.content)).toBeLessThanOrEqual(380);
    }
  });
});

