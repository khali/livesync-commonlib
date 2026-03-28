/**
 * Tests for fetchChunksFromDB — the helper introduced to fix the
 * "Method not implemented" crash in DirectFileManipulator.$$getReplicator.
 *
 * Background: when a document change arrives in the CouchDB _changes feed,
 * some of its chunk documents (leaves) may not yet be present if the upload
 * is still in progress. Previously, the bridge called $$getReplicator() which
 * threw unconditionally, crashing the Deno process. fetchChunksFromDB retries
 * against CouchDB directly instead.
 *
 * These tests use a lightweight mock so no live CouchDB is required.
 */

import { assertEquals, assertRejects } from "jsr:@std/assert";
import { fetchChunksFromDB, type ChunkFetchDB } from "./fetchChunksFromDB.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type FakeRow =
    | { id: string; doc: Record<string, unknown> }   // found
    | { id: string; error: string; reason: string };  // missing

/** Build a mock ChunkFetchDB whose allDocs returns `rows` immediately. */
function makeDB(rows: FakeRow[]): ChunkFetchDB {
    return {
        async allDocs(_opts) {
            return { rows };
        },
    };
}

/** Build a mock DB that first returns `emptyRounds` empty responses, then `then`. */
function makeRetryDB(emptyRounds: number, then: FakeRow[]): ChunkFetchDB {
    let calls = 0;
    return {
        async allDocs(_opts) {
            calls++;
            if (calls <= emptyRounds) return { rows: [] };
            return { rows: then };
        },
    };
}

/** Build a mock DB that throws for `errorRounds` rounds, then returns `then`. */
function makeErrorDB(errorRounds: number, then: FakeRow[]): ChunkFetchDB {
    let calls = 0;
    return {
        async allDocs(_opts) {
            calls++;
            if (calls <= errorRounds) throw new Error("connection refused");
            return { rows: then };
        },
    };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

Deno.test("returns chunks when all are present on first attempt", async () => {
    const chunkA = { _id: "chunk-a", data: "hello" };
    const chunkB = { _id: "chunk-b", data: "world" };
    const db = makeDB([
        { id: "chunk-a", doc: chunkA },
        { id: "chunk-b", doc: chunkB },
    ]);

    const result = await fetchChunksFromDB(db, ["chunk-a", "chunk-b"], { maxAttempts: 3, baseDelayMs: 0 });

    assertEquals(result, [chunkA, chunkB]);
});

Deno.test("returns false when no chunks found after all retries", async () => {
    const db = makeDB([]); // always empty

    const result = await fetchChunksFromDB(db, ["chunk-x"], { maxAttempts: 3, baseDelayMs: 0 });

    assertEquals(result, false);
});

Deno.test("returns false when rows only contain error entries (missing docs)", async () => {
    const db = makeDB([
        { id: "chunk-missing", error: "not_found", reason: "missing" },
    ]);

    const result = await fetchChunksFromDB(db, ["chunk-missing"], { maxAttempts: 3, baseDelayMs: 0 });

    assertEquals(result, false);
});

Deno.test("retries and succeeds when chunks arrive on second attempt (race condition)", async () => {
    const chunkC = { _id: "chunk-c", data: "late" };
    // First call returns nothing; second call returns the chunk.
    const db = makeRetryDB(1, [{ id: "chunk-c", doc: chunkC }]);

    const result = await fetchChunksFromDB(db, ["chunk-c"], { maxAttempts: 3, baseDelayMs: 0 });

    assertEquals(result, [chunkC]);
});

Deno.test("retries and succeeds after transient database errors", async () => {
    const chunkD = { _id: "chunk-d", data: "recovered" };
    // First call throws; second call succeeds.
    const db = makeErrorDB(1, [{ id: "chunk-d", doc: chunkD }]);

    const result = await fetchChunksFromDB(db, ["chunk-d"], { maxAttempts: 3, baseDelayMs: 0 });

    assertEquals(result, [chunkD]);
});

Deno.test("returns false when database throws on every attempt", async () => {
    const db: ChunkFetchDB = {
        async allDocs(_opts) {
            throw new Error("always fails");
        },
    };

    const result = await fetchChunksFromDB(db, ["chunk-e"], { maxAttempts: 3, baseDelayMs: 0 });

    assertEquals(result, false);
});

Deno.test("returns partial results when only some chunks are present", async () => {
    const chunkF = { _id: "chunk-f", data: "partial" };
    const db = makeDB([
        { id: "chunk-f", doc: chunkF },
        { id: "chunk-missing", error: "not_found", reason: "missing" },
    ]);

    const result = await fetchChunksFromDB(db, ["chunk-f", "chunk-missing"], { maxAttempts: 2, baseDelayMs: 0 });

    // Returns what it found — ChunkFetcher will emit EVENT_MISSING_CHUNK_REMOTE
    // for the ones still absent.
    assertEquals(result, [chunkF]);
});

Deno.test("does not retry if maxAttempts is 1", async () => {
    let callCount = 0;
    const db: ChunkFetchDB = {
        async allDocs(_opts) {
            callCount++;
            return { rows: [] };
        },
    };

    await fetchChunksFromDB(db, ["chunk-g"], { maxAttempts: 1, baseDelayMs: 0 });

    assertEquals(callCount, 1);
});

Deno.test("passes correct chunk IDs to allDocs", async () => {
    let capturedKeys: string[] = [];
    const db: ChunkFetchDB = {
        async allDocs(opts) {
            capturedKeys = opts.keys;
            return { rows: [] };
        },
    };

    await fetchChunksFromDB(db, ["id-1", "id-2", "id-3"], { maxAttempts: 1, baseDelayMs: 0 });

    assertEquals(capturedKeys, ["id-1", "id-2", "id-3"]);
});
