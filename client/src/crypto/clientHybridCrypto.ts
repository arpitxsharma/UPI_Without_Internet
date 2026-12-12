export interface PaymentInstructionPayload {
  senderVpa: string;
  receiverVpa: string;
  amount: number;
  pinHash: string;
  nonce: string;
  signedAt: number;
}

export interface MeshPacket {
  packetId: string;
  ttl: number;
  createdAt: number;
  ciphertext: string;
}

export function isWebCryptoAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.crypto?.subtle);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function sha256HexClient(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await window.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Encrypts a PaymentInstruction completely offline inside the browser using the
 * server's cached SPKI RSA-2048 public key + a per-packet AES-256-GCM session key.
 *
 * Wire format (Base64):
 *   [256B RSA-OAEP-SHA256 encrypted AES key][12B IV][AES-GCM ciphertext + 16B tag]
 */
export async function createEncryptedPacketOffline(params: {
  senderVpa: string;
  receiverVpa: string;
  amount: number;
  pin: string;
  ttl?: number;
  serverPublicKeyBase64: string;
}): Promise<MeshPacket> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API is unavailable in this browser context (requires localhost or HTTPS).');
  }

  const spkiBytes = base64ToBytes(params.serverPublicKeyBase64);
  const rsaPublicKey = await window.crypto.subtle.importKey(
    'spki',
    spkiBytes,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );

  const pinHash = await sha256HexClient(params.pin);
  const now = Date.now();
  const instruction: PaymentInstructionPayload = {
    senderVpa: params.senderVpa,
    receiverVpa: params.receiverVpa,
    amount: params.amount,
    pinHash,
    nonce: window.crypto.randomUUID(),
    signedAt: now,
  };

  const plaintext = new TextEncoder().encode(JSON.stringify(instruction));
  const aesKey = await window.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const encryptedPayload = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, tagLength: 128 },
    aesKey,
    plaintext
  );

  const rawAesKey = await window.crypto.subtle.exportKey('raw', aesKey);
  const encryptedAesKey = await window.crypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsaPublicKey, rawAesKey);

  const combined = new Uint8Array(
    encryptedAesKey.byteLength + iv.byteLength + encryptedPayload.byteLength
  );
  combined.set(new Uint8Array(encryptedAesKey), 0);
  combined.set(iv, encryptedAesKey.byteLength);
  combined.set(new Uint8Array(encryptedPayload), encryptedAesKey.byteLength + iv.byteLength);

  return {
    packetId: window.crypto.randomUUID(),
    ttl: params.ttl ?? 5,
    createdAt: now,
    ciphertext: bytesToBase64(combined),
  };
}

export function tamperCiphertext(base64Ciphertext: string): string {
  const chars = base64Ciphertext.split('');
  const targetIdx = Math.floor(chars.length / 2);
  chars[targetIdx] = chars[targetIdx] === 'A' ? 'B' : 'A';
  return chars.join('');
}
