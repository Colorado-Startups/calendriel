import type { BuildDocument } from "../../src/lib/types.ts";

export interface EventStore {
  getSnapshot: () => Promise<BuildDocument | null>;
  putSnapshot: (doc: BuildDocument) => Promise<void>;
}

export class MemoryEventStore implements EventStore {
  private doc: BuildDocument | null;

  constructor(initial: BuildDocument | null = null) {
    this.doc = initial;
  }

  async getSnapshot(): Promise<BuildDocument | null> {
    return this.doc;
  }

  async putSnapshot(doc: BuildDocument): Promise<void> {
    this.doc = doc;
  }
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function verifyHmacSignature({
  secret,
  timestampHeader,
  signatureHeader,
  rawBody,
  nowMs = Date.now(),
  maxSkewSeconds = 300,
}: {
  secret: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  rawBody: string;
  nowMs?: number;
  maxSkewSeconds?: number;
}): Promise<{ ok: boolean; reason?: string }> {
  if (!secret) return { ok: false, reason: "sync secret not configured" };
  const ts = Number(timestampHeader ?? "");
  if (!Number.isInteger(ts) || ts <= 0) return { ok: false, reason: "invalid timestamp" };
  if (Math.abs(Math.floor(nowMs / 1000) - ts) > maxSkewSeconds) {
    return { ok: false, reason: "timestamp outside replay window" };
  }
  const sigHex = String(signatureHeader ?? "").replace(/^sha256=/i, "");
  const provided = hexToBytes(sigHex);
  if (!provided) return { ok: false, reason: "malformed signature" };

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expectedBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`${ts}.${rawBody}`));
  const expected = new Uint8Array(expectedBuf);
  return constantTimeEqualBytes(provided, expected)
    ? { ok: true }
    : { ok: false, reason: "signature mismatch" };
}
