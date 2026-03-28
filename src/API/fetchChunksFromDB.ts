/**
 * Utility for fetching CouchDB chunks directly from a PouchDB-compatible
 * database, with exponential-backoff retries.
 *
 * Extracted from DirectFileManipulatorV2 so it can be imported and tested
 * without pulling in the entire LiveSync dependency tree.
 */

import { delay } from "octagonal-wheels/promises";

/**
 * Minimal PouchDB-compatible interface required for chunk fetching.
 * Kept intentionally narrow so it is easy to mock in tests.
 */
export interface ChunkFetchDB {
    allDocs(opts: { keys: string[]; include_docs: boolean }): Promise<{ rows: unknown[] }>;
}

/**
 * Fetches the given chunk IDs from `db`, retrying with exponential backoff.
 *
 * In the LiveSync Bridge context the remote database IS the local CouchDB,
 * so missing chunks can be fetched directly without a live replication channel.
 * The retry loop handles the race condition where a document-change notification
 * arrives before all its chunks have finished uploading.
 *
 * @param db          PouchDB/CouchDB-compatible database handle.
 * @param chunkIds    Document IDs of the chunks to fetch.
 * @param maxAttempts How many times to try before giving up (default 5).
 * @param baseDelayMs Base delay in ms; each retry waits baseDelayMs * attempt (default 500).
 * @returns           Array of chunk documents, or `false` if none were found.
 */
export async function fetchChunksFromDB(
    db: ChunkFetchDB,
    chunkIds: string[],
    { maxAttempts = 5, baseDelayMs = 500 }: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<unknown[] | false> {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (attempt > 0) {
            await delay(baseDelayMs * attempt);
        }
        try {
            const result = await db.allDocs({ keys: chunkIds, include_docs: true });
            const chunks = (result.rows as any[])
                .filter((row) => "doc" in row && row.doc != null)
                .map((row) => (row as any).doc);
            if (chunks.length > 0) return chunks;
        } catch (_e) {
            // Transient error — retry
        }
    }
    return false;
}
