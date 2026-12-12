export interface Account {
  vpa: string;
  holderName: string;
  balance: number;
  version: number;
}

export interface PaymentInstruction {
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

export type TransactionStatus = 'SETTLED' | 'REJECTED';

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
  status: TransactionStatus;
  reason: string | null;
}

export type IngestOutcome = 'SETTLED' | 'REJECTED' | 'DUPLICATE_DROPPED' | 'INVALID';

export interface IngestResult {
  outcome: IngestOutcome;
  packetHash: string;
  reason: string | null;
  transactionId: number | null;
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
