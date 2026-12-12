import { useCallback, useEffect, useState } from 'react';
import {
  api,
  type Account,
  type Transaction,
  type VirtualDeviceState,
} from './api/client';
import { ActivityLog } from './components/ActivityLog';
import { AccountsTable } from './components/AccountsTable';
import { LedgerTable } from './components/LedgerTable';
import { MeshVisualizer } from './components/MeshVisualizer';
import { PacketLab } from './components/PacketLab';
import { PaymentComposer, type OutboxItem } from './components/PaymentComposer';
import {
  createEncryptedPacketOffline,
  isWebCryptoAvailable,
  type MeshPacket,
} from './crypto/clientHybridCrypto';

const STORAGE_PUBKEY = 'upi_mesh_server_pubkey';
const STORAGE_OUTBOX = 'upi_mesh_offline_outbox';
const STORAGE_ACCOUNTS = 'upi_mesh_cached_accounts';

function readStoredOutbox(): OutboxItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_OUTBOX);
    return raw ? (JSON.parse(raw) as OutboxItem[]) : [];
  } catch {
    return [];
  }
}

function readStoredAccounts(): Account[] {
  try {
    const raw = localStorage.getItem(STORAGE_ACCOUNTS);
    return raw ? (JSON.parse(raw) as Account[]) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>(() => readStoredAccounts());
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [devices, setDevices] = useState<VirtualDeviceState[]>([]);
  const [idempotencyCacheSize, setIdempotencyCacheSize] = useState(0);

  const [cachedPublicKey, setCachedPublicKey] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_PUBKEY)
  );
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isOfflineMode, setIsOfflineMode] = useState(false);
  const [outbox, setOutbox] = useState<OutboxItem[]>(() => readStoredOutbox());
  const [latestPacket, setLatestPacket] = useState<MeshPacket | null>(null);

  const [isBusy, setIsBusy] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'info' | 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [logs, setLogs] = useState<string[]>([]);

  const webCryptoSupported = isWebCryptoAvailable();

  const appendLog = useCallback((message: string) => {
    const timestamp = new Date().toLocaleTimeString();
    setLogs((prev) => [`[${timestamp}] ${message}`, ...prev].slice(0, 80));
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_OUTBOX, JSON.stringify(outbox));
  }, [outbox]);

  useEffect(() => {
    const onOnline = () => {
      setBrowserOnline(true);
      appendLog('Browser network restored (online).');
    };
    const onOffline = () => {
      setBrowserOnline(false);
      appendLog('Browser went offline — Offline Sender Mode active using cached RSA key.');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [appendLog]);

  const refreshAll = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const [meshState, accs, txs, keyInfo] = await Promise.all([
        api.getMeshState(),
        api.getAccounts(),
        api.getTransactions(),
        api.getServerKey(),
      ]);

      setDevices(meshState.devices);
      setIdempotencyCacheSize(meshState.idempotencyCacheSize);
      setAccounts(accs);
      setTransactions(txs);
      localStorage.setItem(STORAGE_ACCOUNTS, JSON.stringify(accs));

      if (keyInfo.publicKey && keyInfo.publicKey !== cachedPublicKey) {
        localStorage.setItem(STORAGE_PUBKEY, keyInfo.publicKey);
        setCachedPublicKey(keyInfo.publicKey);
      }
    } catch {
      // Server may be unreachable if user disconnected backend to test offline mode
    }
  }, [cachedPublicKey]);

  useEffect(() => {
    refreshAll();
    const timer = window.setInterval(refreshAll, 3000);
    return () => window.clearInterval(timer);
  }, [refreshAll]);

  const handleCreatePayment = async ({
    senderVpa,
    receiverVpa,
    amount,
    pin,
  }: {
    senderVpa: string;
    receiverVpa: string;
    amount: number;
    pin: string;
  }) => {
    setIsBusy(true);
    const offlineSelected = isOfflineMode || !browserOnline;

    try {
      if (offlineSelected) {
        if (!cachedPublicKey) {
          throw new Error('No cached server RSA public key found. Connect briefly once to cache it.');
        }
        const packet = await createEncryptedPacketOffline({
          senderVpa,
          receiverVpa,
          amount,
          pin,
          ttl: 5,
          serverPublicKeyBase64: cachedPublicKey,
        });

        const item: OutboxItem = {
          packet,
          senderVpa,
          receiverVpa,
          amount,
          createdLocalAt: new Date().toLocaleTimeString(),
        };
        setOutbox((prev) => [item, ...prev]);
        setLatestPacket(packet);

        appendLog(
          `[OFFLINE ENCRYPT] Packet ${packet.packetId.slice(0, 8)} encrypted locally in browser (0 network requests) for ₹${amount.toFixed(2)} (${senderVpa} → ${receiverVpa}).`
        );
        setBanner({
          kind: 'warning',
          text: `Offline packet ${packet.packetId.slice(0, 8)} created locally with zero network calls. Relay it to the mesh or copy JSON to a Bridge tab.`,
        });
        return;
      }

      // Standard online simulator mode: encrypt client-side via Web Crypto when available, then inject
      let createdPacket: MeshPacket;
      let injectedAt = 'phone-alice';

      if (webCryptoSupported && cachedPublicKey) {
        createdPacket = await createEncryptedPacketOffline({
          senderVpa,
          receiverVpa,
          amount,
          pin,
          ttl: 5,
          serverPublicKeyBase64: cachedPublicKey,
        });
        const res = await api.injectPacket(createdPacket, injectedAt);
        injectedAt = res.injectedAt;
      } else {
        const res = await api.demoSend({
          senderVpa,
          receiverVpa,
          amount,
          pin,
          ttl: 5,
          startDevice: injectedAt,
        });
        createdPacket = {
          packetId: res.packetId,
          ttl: res.ttl,
          createdAt: res.createdAt,
          ciphertext: res.ciphertext,
        };
      }

      setLatestPacket(createdPacket);
      appendLog(
        `Packet ${createdPacket.packetId.slice(0, 8)} encrypted (RSA-OAEP + AES-256-GCM) & injected at ${injectedAt} (TTL ${createdPacket.ttl}).`
      );
      setBanner({
        kind: 'info',
        text: `Packet ${createdPacket.packetId.slice(0, 8)} injected at ${injectedAt}. Next: Run Gossip Round.`,
      });
      await refreshAll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      appendLog(`ERROR creating payment: ${msg}`);
      setBanner({ kind: 'error', text: msg });
    } finally {
      setIsBusy(false);
    }
  };

  const handleRelayOutboxItem = async (packetId: string) => {
    const target = outbox.find((item) => item.packet.packetId === packetId);
    if (!target) return;

    setIsBusy(true);
    try {
      const res = await api.injectPacket(target.packet, 'phone-alice');
      setOutbox((prev) => prev.filter((item) => item.packet.packetId !== packetId));
      setLatestPacket(target.packet);
      appendLog(
        `Relayed offline packet ${packetId.slice(0, 8)} into mesh device ${res.injectedAt}.`
      );
      setBanner({
        kind: 'info',
        text: `Relayed packet ${packetId.slice(0, 8)} to ${res.injectedAt}. Run gossip or flush bridges next.`,
      });
      await refreshAll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      appendLog(`ERROR relaying outbox packet: ${msg}`);
      setBanner({ kind: 'error', text: msg });
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopyPacket = async (packet: MeshPacket) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(packet, null, 2));
      setLatestPacket(packet);
      appendLog(`Copied encrypted MeshPacket ${packet.packetId.slice(0, 8)} JSON to clipboard.`);
      setBanner({
        kind: 'info',
        text: `Copied packet ${packet.packetId.slice(0, 8)} JSON. Paste it in another tab's Bridge section to relay.`,
      });
    } catch {
      setLatestPacket(packet);
      setBanner({
        kind: 'warning',
        text: 'Clipboard unavailable — packet loaded into the Relay JSON box below.',
      });
    }
  };

  const handleGossip = async () => {
    setIsBusy(true);
    try {
      const res = await api.runGossip();
      appendLog(`Gossip round: ${res.transfers} transfer(s) — ${JSON.stringify(res.deviceCounts)}`);
      setBanner({
        kind: 'info',
        text: `Gossip complete: ${res.transfers} packet transfer(s) across nearby devices.`,
      });
      await refreshAll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      appendLog(`ERROR running gossip: ${msg}`);
      setBanner({ kind: 'error', text: msg });
    } finally {
      setIsBusy(false);
    }
  };

  const handleFlushBridges = async () => {
    setIsBusy(true);
    try {
      const res = await api.flushBridges();
      appendLog(`Bridges attempted ${res.uploadsAttempted} upload(s):`);
      for (const item of res.results) {
        const suffix = item.reason ? ` (${item.reason})` : '';
        appendLog(`  ${item.bridgeNode} • ${item.packetId} → ${item.outcome}${suffix}`);
      }

      if (res.uploadsAttempted === 0) {
        setBanner({
          kind: 'warning',
          text: 'No online bridge devices hold packets yet. Run a Gossip Round first.',
        });
      } else {
        const summary = res.results.map((r) => `${r.bridgeNode}: ${r.outcome}`).join(' | ');
        const hasSettled = res.results.some((r) => r.outcome === 'SETTLED');
        setBanner({
          kind: hasSettled ? 'success' : 'warning',
          text: `Bridge flush complete (${res.uploadsAttempted} upload(s)): ${summary}`,
        });
      }
      await refreshAll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      appendLog(`ERROR flushing bridges: ${msg}`);
      setBanner({ kind: 'error', text: msg });
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleConnectivity = async (deviceId: string, hasInternet: boolean) => {
    setIsBusy(true);
    try {
      await api.setDeviceConnectivity(deviceId, hasInternet);
      appendLog(`Device ${deviceId} is now ${hasInternet ? 'ONLINE (4G Bridge)' : 'OFFLINE'}.`);
      await refreshAll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ kind: 'error', text: msg });
    } finally {
      setIsBusy(false);
    }
  };

  const handleResetMesh = async (fullDemo: boolean) => {
    setIsBusy(true);
    try {
      await api.resetMesh({ resetLedger: fullDemo, resetDevices: fullDemo });
      if (fullDemo) {
        setOutbox([]);
        setLatestPacket(null);
      }
      appendLog(
        fullDemo
          ? 'Full demo reset: balances, transaction ledger, mesh devices, and idempotency cache restored.'
          : 'Mesh devices and idempotency cache cleared.'
      );
      setBanner({
        kind: 'info',
        text: fullDemo ? 'Full demo reset to initial balances and topology.' : 'Mesh and idempotency cache cleared.',
      });
      await refreshAll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ kind: 'error', text: msg });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDirectIngest = async (packet: MeshPacket, bridgeNodeId: string, label: string) => {
    setIsBusy(true);
    try {
      const res = await api.bridgeIngest(packet, bridgeNodeId, 1);
      const suffix = res.reason ? ` (${res.reason})` : '';
      appendLog(`[${label}] ${bridgeNodeId} → ${res.outcome}${suffix} [hash ${res.packetHash.slice(0, 12)}...]`);

      const kind =
        res.outcome === 'SETTLED'
          ? 'success'
          : res.outcome === 'DUPLICATE_DROPPED'
            ? 'warning'
            : 'error';
      setBanner({
        kind,
        text: `${label}: ${res.outcome}${suffix}`,
      });
      await refreshAll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      appendLog(`ERROR in ${label}: ${msg}`);
      setBanner({ kind: 'error', text: msg });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="app-title">UPI Offline Mesh — Proof of Concept</h1>
          <p className="app-subtitle">
            Mesh-routed deferred settlement: encrypt payment intents offline with RSA-2048 + AES-256-GCM, hop across nearby devices, and settle idempotently when a 4G bridge reaches the backend.
          </p>
        </div>
        <div className="status-pills">
          <span className={`pill ${browserOnline ? 'pill-online' : 'pill-offline'}`}>
            {browserOnline ? '● Browser Online' : '○ Browser Offline'}
          </span>
          <span className={`pill ${cachedPublicKey ? 'pill-online' : 'pill-offline'}`}>
            {cachedPublicKey ? '✓ RSA Key Cached' : '⚠ No Cached Key'}
          </span>
        </div>
      </header>

      <div className="poc-banner" role="note">
        <strong>Simulation Notice:</strong> This POC simulates a device-to-device mesh and local SQLite ledger. It does not connect to NPCI, banks, or move real money. Offline packets remain IOUs until a bridge uploads them and the backend verifies balance, PIN, freshness, and idempotency.
      </div>

      {banner && (
        <div className={`status-banner ${banner.kind}`} role="status" aria-live="polite">
          {banner.text}
        </div>
      )}

      <main className="app-shell" style={{ margin: 0, maxWidth: 'none' }}>
        <div className="grid-2">
          <PaymentComposer
            accounts={accounts}
            isOfflineMode={isOfflineMode}
            onToggleOfflineMode={setIsOfflineMode}
            browserOnline={browserOnline}
            hasCachedKey={Boolean(cachedPublicKey)}
            webCryptoSupported={webCryptoSupported}
            outbox={outbox}
            isSubmitting={isBusy}
            onCreatePayment={handleCreatePayment}
            onRelayOutboxItem={handleRelayOutboxItem}
            onCopyPacket={handleCopyPacket}
          />

          <MeshVisualizer
            devices={devices}
            idempotencyCacheSize={idempotencyCacheSize}
            isBusy={isBusy}
            onGossip={handleGossip}
            onFlushBridges={handleFlushBridges}
            onToggleConnectivity={handleToggleConnectivity}
            onResetMesh={handleResetMesh}
          />
        </div>

        <div className="grid-2">
          <AccountsTable accounts={accounts} />
          <PacketLab latestPacket={latestPacket} isBusy={isBusy} onDirectIngest={handleDirectIngest} />
        </div>

        <LedgerTable transactions={transactions} />

        <ActivityLog entries={logs} onClear={() => setLogs([])} />
      </main>
    </div>
  );
}
