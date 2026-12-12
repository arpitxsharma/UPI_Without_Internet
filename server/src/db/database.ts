import { DatabaseSync } from 'node:sqlite';
import { sha256Hex } from '../crypto/hybridCrypto.js';
import type { Account, Transaction, TransactionStatus } from '../models/types.js';

export interface AccountRow {
  vpa: string;
  holder_name: string;
  balance_paise: number;
  pin_hash: string;
  version: number;
}

interface TransactionRow {
  id: number;
  packet_hash: string;
  sender_vpa: string;
  receiver_vpa: string;
  amount_paise: number;
  signed_at: string;
  settled_at: string;
  bridge_node_id: string;
  hop_count: number;
  status: TransactionStatus;
  reason: string | null;
}

/**
 * In-memory SQLite ledger (Node 24 native node:sqlite).
 * Stores monetary balances in integer paise to eliminate floating-point drift,
 * enforces a UNIQUE constraint on transactions.packet_hash as defense-in-depth,
 * and tracks a version column on accounts for optimistic locking.
 */
export class LedgerDatabase {
  readonly db: DatabaseSync;

  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename);
    this.initSchema();
    this.seedDefaultAccounts();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        vpa TEXT PRIMARY KEY,
        holder_name TEXT NOT NULL,
        balance_paise INTEGER NOT NULL,
        pin_hash TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        packet_hash TEXT NOT NULL UNIQUE,
        sender_vpa TEXT NOT NULL,
        receiver_vpa TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        signed_at TEXT NOT NULL,
        settled_at TEXT NOT NULL,
        bridge_node_id TEXT NOT NULL,
        hop_count INTEGER NOT NULL,
        status TEXT NOT NULL,
        reason TEXT
      );
    `);
  }

  seedDefaultAccounts(): void {
    const countRow = this.db.prepare('SELECT COUNT(*) as cnt FROM accounts').get() as { cnt: number };
    if (countRow.cnt > 0) return;

    const defaultPinHash = sha256Hex('1234');
    const insert = this.db.prepare(
      'INSERT INTO accounts (vpa, holder_name, balance_paise, pin_hash, version) VALUES (?, ?, ?, ?, 0)'
    );

    const seeds: Array<[string, string, number]> = [
      ['alice@demo', 'Alice', 500000], // ₹5000.00
      ['bob@demo', 'Bob', 100000],     // ₹1000.00
      ['carol@demo', 'Carol', 250000], // ₹2500.00
      ['dave@demo', 'Dave', 50000],    // ₹500.00
    ];

    for (const [vpa, name, paise] of seeds) {
      insert.run(vpa, name, paise, defaultPinHash);
    }
  }

  resetAccountsAndTransactions(): void {
    this.db.exec('DELETE FROM transactions; DELETE FROM accounts;');
    this.seedDefaultAccounts();
  }

  listAccounts(): Account[] {
    const rows = this.db
      .prepare('SELECT vpa, holder_name, balance_paise, version FROM accounts ORDER BY vpa')
      .all() as unknown as AccountRow[];

    return rows.map((row) => ({
      vpa: row.vpa,
      holderName: row.holder_name,
      balance: row.balance_paise / 100,
      version: row.version,
    }));
  }

  getAccountRow(vpa: string): AccountRow | undefined {
    return this.db
      .prepare('SELECT vpa, holder_name, balance_paise, pin_hash, version FROM accounts WHERE vpa = ?')
      .get(vpa) as unknown as AccountRow | undefined;
  }

  listTransactions(limit = 20): Transaction[] {
    const rows = this.db
      .prepare('SELECT * FROM transactions ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as TransactionRow[];

    return rows.map((row) => ({
      id: row.id,
      packetHash: row.packet_hash,
      senderVpa: row.sender_vpa,
      receiverVpa: row.receiver_vpa,
      amount: row.amount_paise / 100,
      signedAt: row.signed_at,
      settledAt: row.settled_at,
      bridgeNodeId: row.bridge_node_id,
      hopCount: row.hop_count,
      status: row.status,
      reason: row.reason,
    }));
  }
}
