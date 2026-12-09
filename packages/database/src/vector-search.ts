import { Prisma, PrismaClient } from "@prisma/client";
import { requireTenantId } from "./tenant-context";

export interface HybridSearchParams {
  queryText: string;
  queryEmbedding: number[];
  limit?: number;
  minVectorSimilarity?: number;
}

export interface HybridSearchResult {
  chunkId: string;
  documentId: string;
  sourceName: string;
  content: string;
  metadata: Record<string, unknown> | null;
  vectorScore: number;
  textScore: number;
  combinedScore: number;
}

const CANDIDATES_PER_SOURCE = 25;

/** Encodes an embedding as float32 little-endian bytes for the `embedding` column. */
export function encodeEmbedding(vector: number[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(vector.length * 4));
  const view = new DataView(out.buffer);
  for (let i = 0; i < vector.length; i++)
    view.setFloat32(i * 4, vector[i] ?? 0, true);
  return out;
}

export function decodeEmbedding(bytes: Uint8Array): Float32Array {
  // Copy into an aligned buffer so Float32Array can view it safely
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4));
}

function normalize(vec: ArrayLike<number>): Float32Array {
  const out = new Float32Array(vec.length);
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += (vec[i] ?? 0) * (vec[i] ?? 0);
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < vec.length; i++) out[i] = (vec[i] ?? 0) / norm;
  return out;
}

interface TenantVectorIndex {
  version: string;
  ids: string[];
  vectors: Float32Array[]; // unit-normalized
}

// Per-tenant in-memory cache of normalized embeddings, invalidated when chunks change
const vectorCache = new Map<string, TenantVectorIndex>();

async function loadTenantVectors(
  rawPrisma: PrismaClient,
  tenantId: string,
): Promise<TenantVectorIndex> {
  const stats = await rawPrisma.$queryRaw<
    Array<{ cnt: bigint | number; latest: Date | null }>
  >`
    SELECT COUNT(*) AS cnt, MAX(dc.createdAt) AS latest
    FROM DocumentChunk dc
    INNER JOIN Document d ON d.id = dc.documentId AND d.tenantId = ${tenantId}
    WHERE dc.tenantId = ${tenantId} AND d.status = 'READY' AND dc.embedding IS NOT NULL
  `;
  const version = `${Number(stats[0]?.cnt ?? 0)}:${stats[0]?.latest?.getTime() ?? 0}`;
  const cached = vectorCache.get(tenantId);
  if (cached && cached.version === version) return cached;

  const rows = await rawPrisma.$queryRaw<
    Array<{ id: string; embedding: Uint8Array }>
  >`
    SELECT dc.id, dc.embedding
    FROM DocumentChunk dc
    INNER JOIN Document d ON d.id = dc.documentId AND d.tenantId = ${tenantId}
    WHERE dc.tenantId = ${tenantId} AND d.status = 'READY' AND dc.embedding IS NOT NULL
  `;
  const index: TenantVectorIndex = {
    version,
    ids: rows.map((r) => r.id),
    vectors: rows.map((r) => normalize(decodeEmbedding(r.embedding))),
  };
  vectorCache.set(tenantId, index);
  return index;
}

/** Builds a MySQL FULLTEXT natural-language query from word tokens. */
function buildFullTextQuery(queryText: string): string | null {
  const tokens = queryText.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu);
  if (!tokens || tokens.length === 0) return null;
  return Array.from(new Set(tokens)).slice(0, 12).join(" ");
}

/**
 * Tenant-scoped hybrid search over DocumentChunk: cosine similarity on stored
 * embeddings (computed in-process) combined with MySQL FULLTEXT relevance.
 * Filters strictly by tenantId from AsyncLocalStorage and enforces a minimum similarity.
 */
export async function searchTenantKnowledgeChunks(
  rawPrisma: PrismaClient,
  params: HybridSearchParams,
): Promise<HybridSearchResult[]> {
  const tenantId = requireTenantId();
  const limit = Math.min(Math.max(params.limit ?? 6, 1), 20);
  const minSimilarity = params.minVectorSimilarity ?? 0.45;

  // 1) Vector candidates
  const index = await loadTenantVectors(rawPrisma, tenantId);
  const query = normalize(params.queryEmbedding);
  const vectorScores = new Map<string, number>();
  const scored: Array<{ id: string; score: number }> = [];
  for (let i = 0; i < index.ids.length; i++) {
    const vec = index.vectors[i]!;
    const len = Math.min(vec.length, query.length);
    let dot = 0;
    for (let j = 0; j < len; j++) dot += vec[j]! * query[j]!;
    vectorScores.set(index.ids[i]!, dot);
    scored.push({ id: index.ids[i]!, score: dot });
  }
  scored.sort((a, b) => b.score - a.score);
  const candidateIds = new Set(
    scored.slice(0, CANDIDATES_PER_SOURCE).map((s) => s.id),
  );

  // 2) Full-text candidates (scores normalized to 0..1 against the best match)
  const textScores = new Map<string, number>();
  const ftQuery = buildFullTextQuery(params.queryText);
  if (ftQuery) {
    const ftRows = await rawPrisma.$queryRaw<
      Array<{ id: string; score: number }>
    >`
      SELECT dc.id, MATCH(dc.content) AGAINST (${ftQuery} IN NATURAL LANGUAGE MODE) AS score
      FROM DocumentChunk dc
      INNER JOIN Document d ON d.id = dc.documentId AND d.tenantId = ${tenantId}
      WHERE dc.tenantId = ${tenantId}
        AND d.status = 'READY'
        AND MATCH(dc.content) AGAINST (${ftQuery} IN NATURAL LANGUAGE MODE)
      ORDER BY score DESC
      LIMIT ${CANDIDATES_PER_SOURCE}
    `;
    const maxScore = Math.max(0, ...ftRows.map((r) => Number(r.score)));
    for (const row of ftRows) {
      textScores.set(row.id, maxScore > 0 ? Number(row.score) / maxScore : 0);
      candidateIds.add(row.id);
    }
  }

  if (candidateIds.size === 0) return [];

  // 3) Score, filter and load content for the winners only
  const ranked = Array.from(candidateIds)
    .map((id) => {
      const vectorScore = vectorScores.get(id) ?? 0;
      const textScore = textScores.get(id) ?? 0;
      return {
        id,
        vectorScore,
        textScore,
        combinedScore: vectorScore * 0.75 + Math.min(textScore, 1) * 0.25,
      };
    })
    .filter(
      (r) =>
        r.vectorScore >= minSimilarity ||
        (r.vectorScore >= minSimilarity * 0.65 && r.textScore >= 0.03),
    )
    .sort((a, b) => b.combinedScore - a.combinedScore)
    // Fetch extra so duplicate chunks (the same file uploaded twice) can be dropped below
    .slice(0, limit * 2);

  if (ranked.length === 0) return [];

  const details = await rawPrisma.$queryRaw<
    Array<{
      chunkId: string;
      documentId: string;
      sourceName: string;
      content: string;
      metadata: unknown;
    }>
  >`
    SELECT dc.id AS chunkId, dc.documentId AS documentId, d.title AS sourceName, dc.content, dc.metadata
    FROM DocumentChunk dc
    INNER JOIN Document d ON d.id = dc.documentId AND d.tenantId = ${tenantId}
    WHERE dc.tenantId = ${tenantId} AND dc.id IN (${Prisma.join(ranked.map((r) => r.id))})
  `;
  const byId = new Map(details.map((d) => [d.chunkId, d]));
  const seen = new Set<string>();

  return ranked
    .flatMap((r) => {
      const d = byId.get(r.id);
      if (!d) return [];
      // The same text from two copies of a document wastes a slot the model could use
      const key = d.content
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase()
        .slice(0, 400);
      if (seen.has(key)) return [];
      seen.add(key);
      const metadata =
        typeof d.metadata === "string"
          ? (JSON.parse(d.metadata) as Record<string, unknown>)
          : (d.metadata as Record<string, unknown> | null);
      return [
        {
          chunkId: d.chunkId,
          documentId: d.documentId,
          sourceName: d.sourceName,
          content: d.content,
          metadata,
          vectorScore: r.vectorScore,
          textScore: r.textScore,
          combinedScore: r.combinedScore,
        },
      ];
    })
    .slice(0, limit);
}
