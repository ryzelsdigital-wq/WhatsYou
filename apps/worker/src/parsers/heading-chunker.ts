import { getEncoding, Tiktoken } from 'js-tiktoken';

export interface ExtractedSection {
  text: string;
  sourceName: string;
  page?: number;
  url?: string;
}

export interface ChunkOutput {
  chunkIndex: number;
  content: string;
  tokenCount: number;
  metadata: {
    sourceName: string;
    page?: number;
    url?: string;
    heading?: string;
  };
}

let cachedEncoder: Tiktoken | null = null;
function getEncoder(): Tiktoken {
  if (!cachedEncoder) {
    cachedEncoder = getEncoding('cl100k_base');
  }
  return cachedEncoder;
}

export function countTokens(text: string): number {
  if (!text) return 0;
  return getEncoder().encode(text).length;
}

export function cleanExtractedText(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface HeadingBlock {
  heading?: string;
  body: string;
}

function splitByHeadings(text: string): HeadingBlock[] {
  const lines = text.split('\n');
  const blocks: HeadingBlock[] = [];
  let currentHeading: string | undefined;
  let buffer: string[] = [];

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const body = buffer.join('\n').trim();
      if (body || currentHeading) {
        blocks.push({ heading: currentHeading, body });
      }
      currentHeading = headingMatch[2]!.trim();
      buffer = [line];
    } else {
      buffer.push(line);
    }
  }

  const tail = buffer.join('\n').trim();
  if (tail || currentHeading) {
    blocks.push({ heading: currentHeading, body: tail });
  }

  return blocks.filter((b) => b.body.length > 0);
}

function splitTextWithTokenOverlap(
  text: string,
  heading: string | undefined,
  targetTokens: number,
  overlapTokens: number,
): string[] {
  const enc = getEncoder();
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  const pieces: string[] = [];
  let current = '';

  const pushCurrent = () => {
    const trimmed = current.trim();
    if (!trimmed) return;
    if (heading && !trimmed.startsWith('#')) {
      pieces.push(`## ${heading}\n${trimmed}`);
    } else {
      pieces.push(trimmed);
    }
  };

  for (const para of paragraphs) {
    const candidate = current ? `${current}\n\n${para}` : para;
    if (enc.encode(candidate).length <= targetTokens) {
      current = candidate;
      continue;
    }

    if (current) {
      pushCurrent();
      // Compute token overlap tail from previous chunk
      const prevTokens = enc.encode(current);
      const overlapSlice = prevTokens.slice(Math.max(0, prevTokens.length - overlapTokens));
      const overlapText = enc.decode(overlapSlice).trim();
      const nextWithOverlap = overlapText ? `${overlapText}\n\n${para}` : para;

      if (enc.encode(nextWithOverlap).length <= targetTokens) {
        current = nextWithOverlap;
        continue;
      }
      current = '';
    }

    // Paragraph itself exceeds targetTokens -> split cleanly by token slices
    const paraTokens = enc.encode(para);
    const step = Math.max(100, targetTokens - overlapTokens);
    for (let start = 0; start < paraTokens.length; start += step) {
      const slice = paraTokens.slice(start, start + targetTokens);
      const decoded = enc.decode(slice).trim();
      if (decoded) {
        if (heading && !decoded.startsWith('#')) {
          pieces.push(`## ${heading}\n${decoded}`);
        } else {
          pieces.push(decoded);
        }
      }
      if (start + targetTokens >= paraTokens.length) break;
    }
    current = '';
  }

  if (current) {
    pushCurrent();
  }

  return pieces;
}

/**
 * Splits extracted pages/sections into ~800-token chunks with 100-token overlap,
 * respecting Markdown heading boundaries and preserving source metadata.
 */
export function chunkExtractedSections(
  sections: ExtractedSection[],
  options?: { targetTokens?: number; overlapTokens?: number },
): ChunkOutput[] {
  const targetTokens = options?.targetTokens ?? 800;
  const overlapTokens = options?.overlapTokens ?? 100;
  const chunks: ChunkOutput[] = [];

  for (const section of sections) {
    const cleaned = cleanExtractedText(section.text);
    if (!cleaned) continue;

    const headingBlocks = splitByHeadings(cleaned);
    let pendingText = '';
    let pendingHeading: string | undefined;

    const flushPending = () => {
      if (!pendingText.trim()) return;
      const parts = splitTextWithTokenOverlap(
        pendingText,
        pendingHeading,
        targetTokens,
        overlapTokens,
      );
      for (const part of parts) {
        chunks.push({
          chunkIndex: chunks.length,
          content: part,
          tokenCount: countTokens(part),
          metadata: {
            sourceName: section.sourceName,
            ...(section.page !== undefined ? { page: section.page } : {}),
            ...(section.url !== undefined ? { url: section.url } : {}),
            ...(pendingHeading ? { heading: pendingHeading } : {}),
          },
        });
      }
      pendingText = '';
      pendingHeading = undefined;
    };

    for (const block of headingBlocks) {
      const combined = pendingText ? `${pendingText}\n\n${block.body}` : block.body;
      if (countTokens(combined) <= targetTokens && (!block.heading || !pendingHeading)) {
        pendingText = combined;
        pendingHeading = pendingHeading ?? block.heading;
      } else if (countTokens(combined) <= Math.floor(targetTokens * 0.75)) {
        // Group small consecutive sections together without exceeding ~75% window
        pendingText = combined;
        pendingHeading = pendingHeading ?? block.heading;
      } else {
        flushPending();
        pendingText = block.body;
        pendingHeading = block.heading;
      }
    }

    flushPending();
  }

  return chunks;
}

