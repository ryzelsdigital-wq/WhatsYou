import { PrismaClient } from '@prisma/client';
import { requireTenantId } from './tenant-context';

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

/**
 * Builds a safe PostgreSQL `to_tsquery` OR expression from word tokens so multi-word
 * customer questions match relevant document chunks even when not all words appear together.
 */
function buildFlexibleOrTsQuery(queryText: string): string | null {
  const tokens = queryText
    .toLowerCase()
    .match(/[\p{L}\p{N}]{2,}/gu);
  if (!tokens || tokens.length === 0) return null;
  const unique = Array.from(new Set(tokens)).slice(0, 12);
  return unique.join(' | ');
}

/**
 * Tenant-scoped hybrid vector + PostgreSQL FTS search over DocumentChunk.
 * Combines top vector candidates and top FTS candidates, filters strictly by tenantId
 * from AsyncLocalStorage, and enforces a minimum similarity threshold.
 */
export async function searchTenantKnowledgeChunks(
  rawPrisma: PrismaClient,
  params: HybridSearchParams,
): Promise<HybridSearchResult[]> {
  const tenantId = requireTenantId();
  const limit = Math.min(Math.max(params.limit ?? 6, 1), 20);
  const minSimilarity = params.minVectorSimilarity ?? 0.45;
  const vectorLiteral = `[${params.queryEmbedding.join(',')}]`;
  const orTsQuery = buildFlexibleOrTsQuery(params.queryText);

  const rows = await rawPrisma.$queryRaw<
    Array<{
      chunkId: string;
      documentId: string;
      sourceName: string;
      content: string;
      metadata: Record<string, unknown> | null;
      vectorScore: number;
      textScore: number;
      combinedScore: number;
    }>
  >`
    WITH vec_candidates AS (
      SELECT dc.id
      FROM "DocumentChunk" dc
      INNER JOIN "Document" d
        ON d.id = dc."documentId" AND d."tenantId" = ${tenantId}
      WHERE dc."tenantId" = ${tenantId}
        AND d.status = 'READY'
        AND dc.embedding IS NOT NULL
      ORDER BY dc.embedding <=> ${vectorLiteral}::vector ASC
      LIMIT 25
    ),
    fts_candidates AS (
      SELECT dc.id
      FROM "DocumentChunk" dc
      INNER JOIN "Document" d
        ON d.id = dc."documentId" AND d."tenantId" = ${tenantId}
      WHERE dc."tenantId" = ${tenantId}
        AND d.status = 'READY'
        AND ${orTsQuery !== null}
        AND dc."contentTsv" @@ to_tsquery('simple', ${orTsQuery ?? ''})
      ORDER BY ts_rank_cd(dc."contentTsv", to_tsquery('simple', ${orTsQuery ?? ''})) DESC
      LIMIT 25
    ),
    candidate_ids AS (
      SELECT id FROM vec_candidates
      UNION
      SELECT id FROM fts_candidates
    ),
    scored AS (
      SELECT
        dc.id AS "chunkId",
        dc."documentId",
        d.title AS "sourceName",
        dc.content,
        dc.metadata,
        COALESCE((1 - (dc.embedding <=> ${vectorLiteral}::vector))::double precision, 0) AS "vectorScore",
        CASE
          WHEN ${orTsQuery !== null}
            THEN COALESCE(ts_rank_cd(dc."contentTsv", to_tsquery('simple', ${orTsQuery ?? ''}))::double precision, 0)
          ELSE 0
        END AS "textScore"
      FROM candidate_ids c
      INNER JOIN "DocumentChunk" dc
        ON dc.id = c.id AND dc."tenantId" = ${tenantId}
      INNER JOIN "Document" d
        ON d.id = dc."documentId" AND d."tenantId" = ${tenantId}
    )
    SELECT
      "chunkId",
      "documentId",
      "sourceName",
      content,
      metadata,
      "vectorScore",
      "textScore",
      (("vectorScore" * 0.75) + (LEAST("textScore", 1.0) * 0.25)) AS "combinedScore"
    FROM scored
    WHERE "vectorScore" >= ${minSimilarity} OR ("vectorScore" >= (${minSimilarity} * 0.65) AND "textScore" >= 0.03)
    ORDER BY "combinedScore" DESC
    LIMIT ${limit};
  `;

  return rows;
}
