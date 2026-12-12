import type { MeshPacket } from '../crypto/clientHybridCrypto';

export interface Account {
  vpa: string;
  holderName: string;
  balance: number;
  version: number;
}

export interface Transaction {
  id: number;
  packetHash: string;
  senderVpa: string;
  receiverVpa: string;
  amount: number;
  signedAt: string;
  settledAt: string;
  bridgeNodeId: string;
  hopCount: number;
  status: 'SETTLED' | 'REJECTED';
  reason: string | null;
}

export interface VirtualDeviceState {
  deviceId: string;
  hasInternet: boolean;
  packetCount: number;
  packetIds: string[];
  packets: Array<{
    packetId: string;
    ttl: number;
    createdAt: number;
    ciphertextPreview: string;
  }>;
}

export interface MeshStateResponse {
  devices: VirtualDeviceState[];
  idempotencyCacheSize: number;
}

export interface ServerKeyResponse {
  publicKey: string;
  algorithm: string;
  hybridScheme: string;
}

export interface IngestResult {
  outcome: 'SETTLED' | 'REJECTED' | 'DUPLICATE_DROPPED' | 'INVALID';
  packetHash: string;
  reason: string | null;
  transactionId: number | null;
}

export interface FlushResponse {
  uploadsAttempted: number;
  results: Array<{
    bridgeNode: string;
    packetId: string;
    outcome: IngestResult['outcome'];
    reason: string;
    transactionId: number;
  }>;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getServerKey: () => requestJson<ServerKeyResponse>('/api/server-key'),
  getAccounts: () => requestJson<Account[]>('/api/accounts'),
  getTransactions: () => requestJson<Transaction[]>('/api/transactions'),
  getMeshState: () => requestJson<MeshStateResponse>('/api/mesh/state'),

  demoSend: (payload: {
    senderVpa: string;
    receiverVpa: string;
    amount: number;
    pin: string;
    ttl?: number;
    startDevice?: string;
  }) =>
    requestJson<{
      packetId: string;
      ttl: number;
      createdAt: number;
      ciphertext: string;
      ciphertextPreview: string;
      injectedAt: string;
    }>('/api/demo/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  injectPacket: (packet: MeshPacket, startDevice = 'phone-alice') =>
    requestJson<{
      packetId: string;
      ttl: number;
      createdAt: number;
      ciphertextPreview: string;
      injectedAt: string;
    }>('/api/mesh/inject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packet, startDevice }),
    }),

  runGossip: () =>
    requestJson<{ transfers: number; deviceCounts: Record<string, number> }>('/api/mesh/gossip', {
      method: 'POST',
    }),

  setDeviceConnectivity: (deviceId: string, hasInternet: boolean) =>
    requestJson<VirtualDeviceState>('/api/mesh/device-connectivity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, hasInternet }),
    }),

  flushBridges: () =>
    requestJson<FlushResponse>('/api/mesh/flush', {
      method: 'POST',
    }),

  resetMesh: (options?: { resetLedger?: boolean; resetDevices?: boolean }) => {
    const params = new URLSearchParams();
    if (options?.resetLedger) params.set('resetLedger', 'true');
    if (options?.resetDevices) params.set('resetDevices', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return requestJson<{ status: string }>(`/api/mesh/reset${qs}`, { method: 'POST' });
  },

  bridgeIngest: (packet: MeshPacket, bridgeNodeId = 'manual-bridge-tab', hopCount = 1) =>
    requestJson<IngestResult>('/api/bridge/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Node-Id': bridgeNodeId,
        'X-Hop-Count': String(hopCount),
      },
      body: JSON.stringify(packet),
    }),
};
