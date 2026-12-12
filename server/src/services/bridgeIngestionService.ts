import { HybridCryptoService } from '../crypto/hybridCrypto.js';
import type { IngestResult, MeshPacket, PaymentInstruction } from '../models/types.js';
import { IdempotencyService } from './idempotencyService.js';
import { SettlementService } from './settlementService.js';

/**
 * Orchestrates the backend ingestion pipeline for one packet uploaded by a bridge node:
 *   1. Compute SHA-256 of the Base64 ciphertext.
 *   2. Claim the hash in the idempotency gate (drops duplicates immediately).
 *   3. Decrypt with server RSA private key + AES-GCM auth tag verification.
 *   4. Validate freshness (`signedAt` within maxAgeSeconds, guarding replay attacks).
 *   5. Execute atomic ledger settlement (debit, credit, transaction record).
 */
export class BridgeIngestionService {
  constructor(
    private readonly crypto: HybridCryptoService,
    private readonly idempotency: IdempotencyService,
    private readonly settlement: SettlementService,
    private readonly maxAgeSeconds = 86_400
  ) {}

  ingest(packet: MeshPacket, bridgeNodeId = 'unknown', hopCount = 0): IngestResult {
    if (!packet || typeof packet.ciphertext !== 'string' || !packet.ciphertext.trim()) {
      return {
        outcome: 'INVALID',
        packetHash: '?',
        reason: 'missing_ciphertext',
        transactionId: null,
      };
    }

    const packetHash = this.crypto.hashCiphertext(packet.ciphertext);

    // 1. Idempotency gate before spending CPU on RSA decryption
    if (!this.idempotency.claim(packetHash)) {
      return {
        outcome: 'DUPLICATE_DROPPED',
        packetHash,
        reason: null,
        transactionId: null,
      };
    }

    // 2. Hybrid decryption + GCM integrity verification
    let instruction: PaymentInstruction;
    try {
      instruction = this.crypto.decrypt(packet.ciphertext);
    } catch {
      return {
        outcome: 'INVALID',
        packetHash,
        reason: 'decryption_failed',
        transactionId: null,
      };
    }

    // 3. Freshness check (replay protection)
    const ageSeconds = (Date.now() - instruction.signedAt) / 1000;
    if (ageSeconds > this.maxAgeSeconds) {
      return {
        outcome: 'INVALID',
        packetHash,
        reason: 'stale_packet',
        transactionId: null,
      };
    }
    if (ageSeconds < -300) {
      return {
        outcome: 'INVALID',
        packetHash,
        reason: 'future_dated',
        transactionId: null,
      };
    }

    // 4. Atomic ledger settlement
    try {
      const { transaction, rejectedReason } = this.settlement.settle(
        instruction,
        packetHash,
        bridgeNodeId,
        hopCount
      );

      if (transaction.status === 'REJECTED') {
        return {
          outcome: 'REJECTED',
          packetHash,
          reason: rejectedReason,
          transactionId: transaction.id,
        };
      }

      return {
        outcome: 'SETTLED',
        packetHash,
        reason: null,
        transactionId: transaction.id,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        outcome: 'INVALID',
        packetHash,
        reason: `settlement_error: ${message}`,
        transactionId: null,
      };
    }
  }
}
