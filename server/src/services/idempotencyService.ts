/**
 * In-memory idempotency cache (local equivalent of Redis `SET key NX EX <ttl>`).
 *
 * Contract:
 *   - `claim(packetHash)` atomically checks & inserts. Returns `true` only for
 *     the very first caller within the TTL window, and `false` for all duplicates.
 *   - Runs BEFORE RSA decryption so duplicate bridge uploads never waste CPU
 *     or risk double-debiting the sender.
 */
export class IdempotencyService {
  private readonly seen = new Map<string, number>();

  constructor(private readonly ttlMs = 86_400_000) {}

  claim(packetHash: string): boolean {
    this.evictExpired();
    if (this.seen.has(packetHash)) {
      return false;
    }
    this.seen.set(packetHash, Date.now());
    return true;
  }

  size(): number {
    return this.seen.size;
  }

  evictExpired(): void {
    const cutoff = Date.now() - this.ttlMs;
    for (const [hash, timestamp] of this.seen.entries()) {
      if (timestamp < cutoff) {
        this.seen.delete(hash);
      }
    }
  }

  clear(): void {
    this.seen.clear();
  }
}
