import crypto from 'node:crypto';
import { HybridCryptoService, sha256Hex } from '../crypto/hybridCrypto.js';
import type { MeshPacket, PaymentInstruction } from '../models/types.js';

/**
 * Simulates an offline sender phone constructing and encrypting a payment packet
 * using the server's RSA public key (cached prior to going offline).
 */
export class DemoService {
  constructor(private readonly cryptoService: HybridCryptoService) {}

  createPacket(
    senderVpa: string,
    receiverVpa: string,
    amount: number,
    pin: string,
    ttl = 5,
    signedAt = Date.now()
  ): MeshPacket {
    const instruction: PaymentInstruction = {
      senderVpa,
      receiverVpa,
      amount,
      pinHash: sha256Hex(pin),
      nonce: crypto.randomUUID(),
      signedAt,
    };

    const ciphertext = this.cryptoService.encrypt(instruction);

    return {
      packetId: crypto.randomUUID(),
      ttl,
      createdAt: Date.now(),
      ciphertext,
    };
  }
}
