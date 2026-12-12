import crypto from 'node:crypto';

/**
 * Holds the server's RSA-2048 keypair in memory for this POC.
 *
 * In production, the private key would live inside an HSM or KMS
 * (e.g., AWS KMS, HashiCorp Vault), while the SPKI public key is
 * distributed to client devices when they are online.
 */
export class ServerKeyHolder {
  private readonly publicKey: crypto.KeyObject;
  private readonly privateKey: crypto.KeyObject;
  private readonly publicKeyBase64: string;

  constructor() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicExponent: 0x10001,
    });
    this.publicKey = publicKey;
    this.privateKey = privateKey;

    const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
    this.publicKeyBase64 = Buffer.from(spkiDer).toString('base64');
  }

  getPublicKey(): crypto.KeyObject {
    return this.publicKey;
  }

  getPrivateKey(): crypto.KeyObject {
    return this.privateKey;
  }

  getPublicKeyBase64(): string {
    return this.publicKeyBase64;
  }
}
