import { LedgerDatabase } from '../db/database.js';
import type { PaymentInstruction, Transaction, TransactionStatus } from '../models/types.js';

export interface SettlementOutcome {
  transaction: Transaction;
  rejectedReason: string | null;
}

/**
 * Executes atomic debit/credit + immutable ledger insertion inside a single
 * SQLite transaction, with optimistic version checks on both accounts as
 * defense-in-depth alongside the idempotency cache and UNIQUE packet_hash index.
 */
export class SettlementService {
  constructor(private readonly ledger: LedgerDatabase) {}

  settle(
    instruction: PaymentInstruction,
    packetHash: string,
    bridgeNodeId: string,
    hopCount: number
  ): SettlementOutcome {
    if (!Number.isFinite(instruction.amount) || instruction.amount <= 0) {
      throw new Error('Amount must be positive');
    }

    if (instruction.senderVpa === instruction.receiverVpa) {
      throw new Error('Sender and receiver VPA cannot be identical');
    }

    const amountPaise = Math.round(instruction.amount * 100);
    if (amountPaise <= 0) {
      throw new Error('Amount must be at least ₹0.01');
    }

    const signedAtIso = new Date(instruction.signedAt).toISOString();
    const settledAtIso = new Date().toISOString();

    this.ledger.db.exec('BEGIN IMMEDIATE');
    try {
      const sender = this.ledger.getAccountRow(instruction.senderVpa);
      if (!sender) {
        throw new Error(`Unknown sender VPA: ${instruction.senderVpa}`);
      }

      const receiver = this.ledger.getAccountRow(instruction.receiverVpa);
      if (!receiver) {
        throw new Error(`Unknown receiver VPA: ${instruction.receiverVpa}`);
      }

      if (sender.pin_hash !== instruction.pinHash) {
        const tx = this.insertTransaction(
          packetHash,
          instruction,
          amountPaise,
          signedAtIso,
          settledAtIso,
          bridgeNodeId,
          hopCount,
          'REJECTED',
          'invalid_pin'
        );
        this.ledger.db.exec('COMMIT');
        return { transaction: tx, rejectedReason: 'invalid_pin' };
      }

      if (sender.balance_paise < amountPaise) {
        const tx = this.insertTransaction(
          packetHash,
          instruction,
          amountPaise,
          signedAtIso,
          settledAtIso,
          bridgeNodeId,
          hopCount,
          'REJECTED',
          'insufficient_balance'
        );
        this.ledger.db.exec('COMMIT');
        return { transaction: tx, rejectedReason: 'insufficient_balance' };
      }

      const debitResult = this.ledger.db
        .prepare(
          'UPDATE accounts SET balance_paise = balance_paise - ?, version = version + 1 WHERE vpa = ? AND version = ?'
        )
        .run(amountPaise, sender.vpa, sender.version);

      if (debitResult.changes !== 1) {
        throw new Error(`Optimistic lock conflict on sender ${sender.vpa}`);
      }

      const creditResult = this.ledger.db
        .prepare(
          'UPDATE accounts SET balance_paise = balance_paise + ?, version = version + 1 WHERE vpa = ? AND version = ?'
        )
        .run(amountPaise, receiver.vpa, receiver.version);

      if (creditResult.changes !== 1) {
        throw new Error(`Optimistic lock conflict on receiver ${receiver.vpa}`);
      }

      const tx = this.insertTransaction(
        packetHash,
        instruction,
        amountPaise,
        signedAtIso,
        settledAtIso,
        bridgeNodeId,
        hopCount,
        'SETTLED',
        null
      );

      this.ledger.db.exec('COMMIT');
      return { transaction: tx, rejectedReason: null };
    } catch (error) {
      this.ledger.db.exec('ROLLBACK');
      throw error;
    }
  }

  private insertTransaction(
    packetHash: string,
    instruction: PaymentInstruction,
    amountPaise: number,
    signedAtIso: string,
    settledAtIso: string,
    bridgeNodeId: string,
    hopCount: number,
    status: TransactionStatus,
    reason: string | null
  ): Transaction {
    const result = this.ledger.db
      .prepare(
        `INSERT INTO transactions (
          packet_hash, sender_vpa, receiver_vpa, amount_paise,
          signed_at, settled_at, bridge_node_id, hop_count, status, reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        packetHash,
        instruction.senderVpa,
        instruction.receiverVpa,
        amountPaise,
        signedAtIso,
        settledAtIso,
        bridgeNodeId,
        hopCount,
        status,
        reason
      );

    return {
      id: Number(result.lastInsertRowid),
      packetHash,
      senderVpa: instruction.senderVpa,
      receiverVpa: instruction.receiverVpa,
      amount: amountPaise / 100,
      signedAt: signedAtIso,
      settledAt: settledAtIso,
      bridgeNodeId,
      hopCount,
      status,
      reason,
    };
  }
}
