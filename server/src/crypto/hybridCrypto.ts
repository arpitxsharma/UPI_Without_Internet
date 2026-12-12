import crypto from 'node:crypto';
import type { PaymentInstruction } from '../models/types.js';
import { ServerKeyHolder } from './serverKeyHolder.js';

const RSA_ENCRYPTED_KEY_BYTES = 256; // 2048-bit RSA output size
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

/**
 * Hybrid encryption (RSA-OAEP-SHA256 + AES-256-GCM).
 *
 * Wire format (before Base64 encoding):
 *   [256 bytes RSA-encrypted AES-256 key][12 bytes GCM IV][AES ciphertext][16 bytes GCM auth tag]
 *
 * This matches Web Crypto's AES-GCM output layout (ciphertext || tag) so the
 * browser frontend and Node.js backend are 100% wire-compatible.
 */
export class HybridCryptoService {
  constructor(private readonly serverKey: ServerKeyHolder) {}

  encrypt(instruction: PaymentInstruction, publicKey: crypto.KeyObject = this.serverKey.getPublicKey()): string {
    const plaintext = Buffer.from(JSON.stringify(instruction), 'utf8');
    const aesKey = crypto.randomBytes(32);
    const iv = crypto.randomBytes(GCM_IV_BYTES);

    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    const aesCiphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const encryptedAesKey = crypto.publicEncrypt(
      {
        key: publicKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      aesKey
    );

    return Buffer.concat([encryptedAesKey, iv, aesCiphertext, authTag]).toString('base64');
  }

  decrypt(base64Ciphertext: string): PaymentInstruction {
    const raw = Buffer.from(base64Ciphertext, 'base64');
    const minLength = RSA_ENCRYPTED_KEY_BYTES + GCM_IV_BYTES + GCM_TAG_BYTES;
    if (raw.length < minLength) {
      throw new Error('Ciphertext too short');
    }

    const encryptedAesKey = raw.subarray(0, RSA_ENCRYPTED_KEY_BYTES);
    const iv = raw.subarray(RSA_ENCRYPTED_KEY_BYTES, RSA_ENCRYPTED_KEY_BYTES + GCM_IV_BYTES);
    const authTag = raw.subarray(raw.length - GCM_TAG_BYTES);
    const aesCiphertext = raw.subarray(RSA_ENCRYPTED_KEY_BYTES + GCM_IV_BYTES, raw.length - GCM_TAG_BYTES);

    const aesKey = crypto.privateDecrypt(
      {
        key: this.serverKey.getPrivateKey(),
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      encryptedAesKey
    );

    if (aesKey.length !== 32) {
      throw new Error('Unexpected AES key length');
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(aesCiphertext), decipher.final()]);

    const parsed = JSON.parse(plaintext.toString('utf8')) as PaymentInstruction;
    if (
      typeof parsed.senderVpa !== 'string' ||
      typeof parsed.receiverVpa !== 'string' ||
      typeof parsed.amount !== 'number' ||
      typeof parsed.pinHash !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.signedAt !== 'number'
    ) {
      throw new Error('Malformed payment instruction');
    }

    return parsed;
  }

  hashCiphertext(base64Ciphertext: string): string {
    return crypto.createHash('sha256').update(base64Ciphertext, 'utf8').digest('hex');
  }
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}
