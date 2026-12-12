import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { HybridCryptoService, sha256Hex } from '../src/crypto/hybridCrypto.js';
import { ServerKeyHolder } from '../src/crypto/serverKeyHolder.js';
import { LedgerDatabase } from '../src/db/database.js';
import type { MeshPacket, PaymentInstruction } from '../src/models/types.js';
import { BridgeIngestionService } from '../src/services/bridgeIngestionService.js';
import { DemoService } from '../src/services/demoService.js';
import { IdempotencyService } from '../src/services/idempotencyService.js';
import { MeshSimulatorService } from '../src/services/meshSimulatorService.js';
import { SettlementService } from '../src/services/settlementService.js';

describe('UPI Offline Mesh — Backend & Crypto Tests', () => {
  let serverKey: ServerKeyHolder;
  let hybridCrypto: HybridCryptoService;
  let ledger: LedgerDatabase;
  let idempotency: IdempotencyService;
  let settlement: SettlementService;
  let bridge: BridgeIngestionService;
  let demo: DemoService;
  let mesh: MeshSimulatorService;

  beforeEach(() => {
    serverKey = new ServerKeyHolder();
    hybridCrypto = new HybridCryptoService(serverKey);
    ledger = new LedgerDatabase(':memory:');
    idempotency = new IdempotencyService(86_400_000);
    settlement = new SettlementService(ledger);
    bridge = new BridgeIngestionService(hybridCrypto, idempotency, settlement, 86_400);
    demo = new DemoService(hybridCrypto);
    mesh = new MeshSimulatorService();
  });

  it('encrypts and decrypts PaymentInstruction round-trip using RSA-OAEP + AES-256-GCM', () => {
    const original: PaymentInstruction = {
      senderVpa: 'alice@demo',
      receiverVpa: 'bob@demo',
      amount: 123.45,
      pinHash: sha256Hex('1234'),
      nonce: 'nonce-roundtrip-1',
      signedAt: Date.now(),
    };

    const ct = hybridCrypto.encrypt(original, serverKey.getPublicKey());
    const decrypted = hybridCrypto.decrypt(ct);

    assert.equal(decrypted.senderVpa, original.senderVpa);
    assert.equal(decrypted.receiverVpa, original.receiverVpa);
    assert.equal(decrypted.amount, original.amount);
    assert.equal(decrypted.pinHash, original.pinHash);
    assert.equal(decrypted.nonce, original.nonce);
    assert.equal(decrypted.signedAt, original.signedAt);
  });

  it('rejects tampered ciphertext with INVALID (decryption_failed)', () => {
    const packet = demo.createPacket('alice@demo', 'bob@demo', 50, '1234', 5);
    const chars = packet.ciphertext.split('');
    const mid = Math.floor(chars.length / 2);
    chars[mid] = chars[mid] === 'A' ? 'B' : 'A';
    packet.ciphertext = chars.join('');

    const result = bridge.ingest(packet, 'bridge-x', 1);
    assert.equal(result.outcome, 'INVALID');
    assert.equal(result.reason, 'decryption_failed');
  });

  it('settles a packet delivered concurrently by 3 bridge nodes exactly once', async () => {
    const aliceBefore = ledger.getAccountRow('alice@demo')!.balance_paise;
    const bobBefore = ledger.getAccountRow('bob@demo')!.balance_paise;

    const packet = demo.createPacket('alice@demo', 'bob@demo', 100, '1234', 5);

    const results = await Promise.all([
      Promise.resolve().then(() => bridge.ingest(packet, 'bridge-0', 3)),
      Promise.resolve().then(() => bridge.ingest(packet, 'bridge-1', 3)),
      Promise.resolve().then(() => bridge.ingest(packet, 'bridge-2', 3)),
    ]);

    const settledCount = results.filter((r) => r.outcome === 'SETTLED').length;
    const duplicateCount = results.filter((r) => r.outcome === 'DUPLICATE_DROPPED').length;

    assert.equal(settledCount, 1);
    assert.equal(duplicateCount, 2);

    const aliceAfter = ledger.getAccountRow('alice@demo')!.balance_paise;
    const bobAfter = ledger.getAccountRow('bob@demo')!.balance_paise;

    assert.equal(aliceAfter, aliceBefore - 10000);
    assert.equal(bobAfter, bobBefore + 10000);
  });

  it('rejects stale packets outside the 24-hour freshness window', () => {
    const twoDaysAgo = Date.now() - 2 * 86_400 * 1000;
    const packet = demo.createPacket('alice@demo', 'bob@demo', 75, '1234', 5, twoDaysAgo);

    const result = bridge.ingest(packet, 'phone-bridge', 2);
    assert.equal(result.outcome, 'INVALID');
    assert.equal(result.reason, 'stale_packet');
  });

  it('records REJECTED transaction and preserves balances on insufficient balance or wrong PIN', () => {
    const bobBefore = ledger.getAccountRow('bob@demo')!.balance_paise;
    const daveBefore = ledger.getAccountRow('dave@demo')!.balance_paise; // ₹500.00

    // Insufficient balance: dave tries to send ₹2000
    const overdrawPacket = demo.createPacket('dave@demo', 'bob@demo', 2000, '1234', 5);
    const overdrawResult = bridge.ingest(overdrawPacket, 'phone-bridge', 1);
    assert.equal(overdrawResult.outcome, 'REJECTED');
    assert.equal(overdrawResult.reason, 'insufficient_balance');

    // Wrong PIN: alice tries with 9999
    const badPinPacket = demo.createPacket('alice@demo', 'bob@demo', 50, '9999', 5);
    const badPinResult = bridge.ingest(badPinPacket, 'phone-bridge', 1);
    assert.equal(badPinResult.outcome, 'REJECTED');
    assert.equal(badPinResult.reason, 'invalid_pin');

    assert.equal(ledger.getAccountRow('dave@demo')!.balance_paise, daveBefore);
    assert.equal(ledger.getAccountRow('bob@demo')!.balance_paise, bobBefore);
    assert.equal(ledger.listTransactions(10).filter((t) => t.status === 'REJECTED').length, 2);
  });

  it('propagates packets through mesh gossip rounds and decrements TTL', () => {
    const packet = demo.createPacket('alice@demo', 'bob@demo', 250, '1234', 5);
    mesh.inject('phone-alice', packet);

    assert.equal(mesh.getDevice('phone-alice')!.packetCount(), 1);
    assert.equal(mesh.getDevice('phone-bridge')!.packetCount(), 0);

    const round1 = mesh.gossipOnce();
    assert.equal(round1.transfers, 4);
    assert.equal(mesh.getDevice('phone-bridge')!.packetCount(), 1);
    assert.equal(mesh.getDevice('phone-bridge')!.getHeldPackets()[0].ttl, 4);

    // Second round has no new transfers since all devices already hold packetId
    const round2 = mesh.gossipOnce();
    assert.equal(round2.transfers, 0);
  });

  it('interoperates with browser-style WebCrypto SPKI RSA-OAEP + AES-256-GCM encryption via HTTP API', async () => {
    const { app } = createApp();
    const server = app.listen(0);
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const keyRes = await fetch(`${baseUrl}/api/server-key`);
      assert.equal(keyRes.status, 200);
      const { publicKey: spkiBase64 } = (await keyRes.json()) as { publicKey: string };

      // Simulate browser Web Crypto encryption using Node's webcrypto
      const spkiBytes = Buffer.from(spkiBase64, 'base64');
      const rsaPublicKey = await crypto.webcrypto.subtle.importKey(
        'spki',
        spkiBytes,
        { name: 'RSA-OAEP', hash: 'SHA-256' },
        false,
        ['encrypt']
      );

      const pinDigest = await crypto.webcrypto.subtle.digest('SHA-256', new TextEncoder().encode('1234'));
      const pinHash = Buffer.from(pinDigest).toString('hex');

      const instruction: PaymentInstruction = {
        senderVpa: 'alice@demo',
        receiverVpa: 'carol@demo',
        amount: 320,
        pinHash,
        nonce: crypto.randomUUID(),
        signedAt: Date.now(),
      };

      const aesKey = await crypto.webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
      const iv = crypto.webcrypto.getRandomValues(new Uint8Array(12));
      const encryptedContent = await crypto.webcrypto.subtle.encrypt(
        { name: 'AES-GCM', iv, tagLength: 128 },
        aesKey,
        new TextEncoder().encode(JSON.stringify(instruction))
      );
      const rawAesKey = await crypto.webcrypto.subtle.exportKey('raw', aesKey);
      const encryptedAesKey = await crypto.webcrypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsaPublicKey, rawAesKey);

      const combined = new Uint8Array(
        encryptedAesKey.byteLength + iv.byteLength + encryptedContent.byteLength
      );
      combined.set(new Uint8Array(encryptedAesKey), 0);
      combined.set(iv, encryptedAesKey.byteLength);
      combined.set(new Uint8Array(encryptedContent), encryptedAesKey.byteLength + iv.byteLength);

      const packet: MeshPacket = {
        packetId: crypto.randomUUID(),
        ttl: 5,
        createdAt: Date.now(),
        ciphertext: Buffer.from(combined).toString('base64'),
      };

      const ingestRes = await fetch(`${baseUrl}/api/bridge/ingest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Node-Id': 'webcrypto-bridge',
          'X-Hop-Count': '2',
        },
        body: JSON.stringify(packet),
      });

      assert.equal(ingestRes.status, 200);
      const ingestJson = (await ingestRes.json()) as { outcome: string; transactionId: number | null };
      assert.equal(ingestJson.outcome, 'SETTLED');
      assert.ok(ingestJson.transactionId && ingestJson.transactionId > 0);
    } finally {
      server.close();
    }
  });
});
