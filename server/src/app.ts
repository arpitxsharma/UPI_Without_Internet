import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { HybridCryptoService } from './crypto/hybridCrypto.js';
import { ServerKeyHolder } from './crypto/serverKeyHolder.js';
import { LedgerDatabase } from './db/database.js';
import { createApiRouter, type AppDependencies } from './routes/api.js';
import { BridgeIngestionService } from './services/bridgeIngestionService.js';
import { DemoService } from './services/demoService.js';
import { IdempotencyService } from './services/idempotencyService.js';
import { MeshSimulatorService } from './services/meshSimulatorService.js';
import { SettlementService } from './services/settlementService.js';

export interface AppContext {
  app: express.Express;
  deps: AppDependencies;
}

export function createApp(): AppContext {
  const serverKey = new ServerKeyHolder();
  const cryptoService = new HybridCryptoService(serverKey);
  const ledger = new LedgerDatabase(':memory:');
  const idempotency = new IdempotencyService(86_400_000);
  const settlement = new SettlementService(ledger);
  const bridge = new BridgeIngestionService(cryptoService, idempotency, settlement, 86_400);
  const mesh = new MeshSimulatorService();
  const demo = new DemoService(cryptoService);

  const deps: AppDependencies = {
    serverKey,
    ledger,
    idempotency,
    bridge,
    mesh,
    demo,
  };

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', createApiRouter(deps));

  // Serve built React frontend if present (used by `npm start` in production)
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const clientDistDir = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  return { app, deps };
}
