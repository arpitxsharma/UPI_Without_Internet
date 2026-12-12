import { Router } from 'express';
import { ServerKeyHolder } from '../crypto/serverKeyHolder.js';
import { LedgerDatabase } from '../db/database.js';
import type { MeshPacket } from '../models/types.js';
import { BridgeIngestionService } from '../services/bridgeIngestionService.js';
import { DemoService } from '../services/demoService.js';
import { IdempotencyService } from '../services/idempotencyService.js';
import { MeshSimulatorService } from '../services/meshSimulatorService.js';

export interface AppDependencies {
  serverKey: ServerKeyHolder;
  ledger: LedgerDatabase;
  idempotency: IdempotencyService;
  bridge: BridgeIngestionService;
  mesh: MeshSimulatorService;
  demo: DemoService;
}

export function createApiRouter(deps: AppDependencies): Router {
  const router = Router();
  const { serverKey, ledger, idempotency, bridge, mesh, demo } = deps;

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  router.get('/server-key', (_req, res) => {
    res.json({
      publicKey: serverKey.getPublicKeyBase64(),
      algorithm: 'RSA-2048 / OAEP-SHA256',
      hybridScheme: 'RSA-OAEP encrypts an AES-256-GCM session key',
    });
  });

  router.post('/demo/send', (req, res) => {
    const { senderVpa, receiverVpa, amount, pin, ttl, startDevice } = req.body ?? {};
    if (
      typeof senderVpa !== 'string' ||
      typeof receiverVpa !== 'string' ||
      typeof amount !== 'number' ||
      !Number.isFinite(amount) ||
      typeof pin !== 'string'
    ) {
      res.status(400).json({ error: 'senderVpa, receiverVpa, numeric amount, and pin are required' });
      return;
    }

    const effectiveTtl = typeof ttl === 'number' && ttl >= 0 ? Math.floor(ttl) : 5;
    const deviceId = typeof startDevice === 'string' && startDevice.trim() ? startDevice.trim() : 'phone-alice';

    try {
      const packet = demo.createPacket(senderVpa, receiverVpa, amount, pin, effectiveTtl);
      mesh.inject(deviceId, packet);
      res.json({
        packetId: packet.packetId,
        ttl: packet.ttl,
        createdAt: packet.createdAt,
        ciphertext: packet.ciphertext,
        ciphertextPreview: `${packet.ciphertext.slice(0, 64)}...`,
        injectedAt: deviceId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(400).json({ error: message });
    }
  });

  router.post('/mesh/inject', (req, res) => {
    const { packet, startDevice } = (req.body ?? {}) as { packet?: MeshPacket; startDevice?: string };
    if (
      !packet ||
      typeof packet.packetId !== 'string' ||
      typeof packet.ttl !== 'number' ||
      typeof packet.createdAt !== 'number' ||
      typeof packet.ciphertext !== 'string'
    ) {
      res.status(400).json({ error: 'Valid MeshPacket (packetId, ttl, createdAt, ciphertext) is required' });
      return;
    }

    const deviceId = typeof startDevice === 'string' && startDevice.trim() ? startDevice.trim() : 'phone-alice';
    try {
      mesh.inject(deviceId, packet);
      res.json({
        packetId: packet.packetId,
        ttl: packet.ttl,
        createdAt: packet.createdAt,
        ciphertextPreview: `${packet.ciphertext.slice(0, 64)}...`,
        injectedAt: deviceId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(400).json({ error: message });
    }
  });

  router.get('/mesh/state', (_req, res) => {
    res.json({
      devices: mesh.getDevices().map((d) => d.toState()),
      idempotencyCacheSize: idempotency.size(),
    });
  });

  router.post('/mesh/gossip', (_req, res) => {
    const result = mesh.gossipOnce();
    res.json(result);
  });

  router.post('/mesh/device-connectivity', (req, res) => {
    const { deviceId, hasInternet } = req.body ?? {};
    if (typeof deviceId !== 'string' || typeof hasInternet !== 'boolean') {
      res.status(400).json({ error: 'deviceId (string) and hasInternet (boolean) are required' });
      return;
    }
    try {
      const updated = mesh.setDeviceInternet(deviceId, hasInternet);
      res.json(updated.toState());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(404).json({ error: message });
    }
  });

  router.post('/mesh/flush', async (_req, res) => {
    const uploads = mesh.collectBridgeUploads();
    const results = await Promise.all(
      uploads.map(async (upload) => {
        const hopCount = Math.max(0, 5 - upload.packet.ttl);
        const r = bridge.ingest(upload.packet, upload.bridgeNodeId, hopCount);
        return {
          bridgeNode: upload.bridgeNodeId,
          packetId: upload.packet.packetId.slice(0, 8),
          outcome: r.outcome,
          reason: r.reason ?? '',
          transactionId: r.transactionId ?? -1,
        };
      })
    );

    res.json({
      uploadsAttempted: uploads.length,
      results,
    });
  });

  router.post('/mesh/reset', (req, res) => {
    mesh.resetMesh();
    idempotency.clear();
    if (req.query.resetDevices === 'true') {
      mesh.resetAllDevicesToDefault();
    }
    if (req.query.resetLedger === 'true') {
      ledger.resetAccountsAndTransactions();
    }
    res.json({ status: 'mesh and idempotency cache cleared' });
  });

  router.post('/bridge/ingest', (req, res) => {
    const packet = req.body as MeshPacket;
    const bridgeNodeId = req.header('X-Bridge-Node-Id') ?? 'unknown';
    const hopHeader = Number.parseInt(req.header('X-Hop-Count') ?? '0', 10);
    const hopCount = Number.isFinite(hopHeader) ? hopHeader : 0;

    const result = bridge.ingest(packet, bridgeNodeId, hopCount);
    res.json(result);
  });

  router.get('/accounts', (_req, res) => {
    res.json(ledger.listAccounts());
  });

  router.get('/transactions', (_req, res) => {
    res.json(ledger.listTransactions(20));
  });

  return router;
}
