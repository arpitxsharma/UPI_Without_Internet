# UPI Offline Mesh — Proof of Concept

An independent, full-stack Proof of Concept (POC) demonstrating **offline UPI-style payments routed through a simulated device-to-device mesh network**, built with **React, TypeScript, Node.js, Express, native SQLite (`node:sqlite`), and Web Crypto / Node `crypto`**.

Inspired by the architecture of [perryvegehan/UPI_Without_Internet](https://github.com/perryvegehan/UPI_Without_Internet), this implementation explores how a sender with zero internet connectivity can sign and encrypt a payment intent locally, hop it across nearby offline phones, and have it settle **at most once** when any device regains 4G/internet connectivity.

> **Important Disclaimer (Simulation vs. Real UPI):**  
> This application is an **educational Proof of Concept**, not a real payment rail. It uses simulated Virtual Payment Addresses (VPAs), an in-memory SQLite ledger, and a software mesh simulator. It **does not** move real money, connect to NPCI or any bank core, or provide real UPI Lite hardware-wallet guarantees.

---

## Table of Contents

1. [Project Overview & Objectives](#project-overview--objectives)
2. [Problem Statement](#problem-statement)
3. [How the Offline Payment Workflow Works](#how-the-offline-payment-workflow-works)
4. [Security & Distributed Systems Concepts Used](#security--distributed-systems-concepts-used)
5. [Architecture & Project Structure](#architecture--project-structure)
6. [Technologies Used](#technologies-used)
7. [Installation & Setup](#installation--setup)
8. [Running & Testing with Two Users / Devices](#running--testing-with-two-users--devices)
9. [API Reference](#api-reference)
10. [Automated Tests](#automated-tests)
11. [Limitations & Production Roadmap](#limitations--production-roadmap)

---

## Project Overview & Objectives

- **Demonstrate offline payment initiation:** Create and encrypt a `PaymentInstruction` in the browser with **zero network calls** using a previously cached RSA-2048 public key.
- **Demonstrate untrusted intermediary forwarding:** Allow nearby devices in a simulated mesh to gossip opaque `MeshPacket` payloads without reading or modifying the amount, sender, receiver, or PIN.
- **Guarantee exactly-once settlement:** Ensure that even if multiple bridge devices simultaneously upload the same payment packet upon regaining internet access, the backend settles it **once** and drops duplicates.
- **Verify failure & tampering defenses:** Reject tampered ciphertexts, stale packets, wrong UPI PINs, and insufficient balances cleanly while recording an auditable transaction ledger.

---

## Problem Statement

Standard UPI apps require an active internet connection on the payer's phone at the moment of payment to reach the PSP/NPCI/bank servers. In dead zones—such as basements, underground metro stations, rural areas, or crowded venues with congested cell towers—the payer cannot reach the backend even though nearby people or devices may walk outside into 4G coverage moments later.

If we allow encrypted payment instructions to hop across nearby phones until a "bridge" device reaches the internet, three core engineering challenges arise:
1. **Confidentiality & Integrity:** Strangers' phones carry your packet—how do you prevent them from reading or altering the payment?
2. **Duplicate Storms:** Multiple bridges may carry the same packet and upload it concurrently—how do you prevent double-debiting?
3. **Replay Attacks:** An attacker could capture and re-submit an old ciphertext days later—how do you reject stale replays while still allowing two legitimate ₹100 payments?

---

## How the Offline Payment Workflow Works

1. **Public Key Pre-Caching (Online Setup):**  
   When the client app first loads while online, it fetches `GET /api/server-key` (an SPKI DER Base64 RSA-2048 public key) and caches it in `localStorage`.
2. **Offline Payment Creation (Zero Internet):**  
   The sender chooses Sender VPA, Receiver VPA, Amount (₹), and 4-digit UPI PIN (demo PIN: `1234`). Even with **Offline Sender Mode** enabled (or browser network disconnected), the browser uses the Web Crypto API (`crypto.subtle`) to build a `PaymentInstruction`:
   - `senderVpa`, `receiverVpa`, `amount`, `pinHash` (`SHA-256` of PIN), `nonce` (random UUID), and `signedAt` (epoch ms).
   - It encrypts the JSON payload using **Hybrid Encryption (RSA-OAEP + AES-256-GCM)** and wraps it in a `MeshPacket` (`packetId`, `ttl: 5`, `createdAt`, `ciphertext`).
3. **Device-to-Device Gossip (Simulated BLE/Wi-Fi Direct Mesh):**  
   Each **Gossip Round** copies held packets between nearby virtual devices (`phone-alice`, `phone-stranger1..3`, `phone-bridge`), decrementing `ttl` by 1 per hop and skipping devices that already hold `packetId`.
4. **Bridge Upload & Ingestion (`POST /api/bridge/ingest`):**  
   Any virtual device with `hasInternet = true` (or a second user/tab acting as a bridge) uploads its held packets concurrently to `/api/bridge/ingest`.
5. **Backend Verification & Settlement Pipeline:**
   - **Hash:** Compute `SHA-256(ciphertext)` as the canonical idempotency key.
   - **Idempotency Gate:** Atomically claim the hash in `IdempotencyService`. Duplicates return `DUPLICATE_DROPPED` before spending CPU on RSA decryption.
   - **Decrypt & Authenticate:** RSA-OAEP unwraps the 256-bit AES key; AES-256-GCM decrypts and verifies the 128-bit authentication tag. Any 1-bit tampering returns `INVALID (decryption_failed)`.
   - **Freshness Check:** Rejects packets older than 24 hours (`stale_packet`) or >5 minutes in the future (`future_dated`).
   - **Atomic Settlement:** Runs `BEGIN IMMEDIATE` in SQLite, verifies VPA existence, `pinHash`, and sufficient balance, updates balances with optimistic `version` checks, and inserts an immutable `transactions` row (`SETTLED` or `REJECTED`).

---

## Security & Distributed Systems Concepts Used

- **Hybrid Encryption (`RSA-OAEP-SHA256` + `AES-256-GCM`):**  
  RSA-2048 can encrypt only ~190 bytes with OAEP-SHA256, whereas JSON payloads exceed that. Therefore, each packet generates a fresh 256-bit AES key, encrypts the JSON with AES-256-GCM (12-byte random IV + 16-byte auth tag), and encrypts only the 32-byte AES key with the server's RSA public key:
  ```
  [ 256B RSA-OAEP encrypted AES key ][ 12B GCM IV ][ AES-GCM ciphertext + 16B tag ]
  ```
- **Ciphertext-Hash Idempotency:**  
  Intermediaries can rewrite outer routing fields (`packetId`, `ttl`), so the server hashes the **ciphertext** rather than `packetId`. Legitimate duplicate deliveries share byte-identical ciphertexts and collide on the same `SHA-256` hash. A `UNIQUE` index on `transactions.packet_hash` provides database-level defense-in-depth.
- **Nonce + Timestamp Replay Defense:**  
  Including a random `nonce` inside the encrypted payload guarantees two legitimate ₹100 transfers produce distinct ciphertexts/hashes, while `signedAt` bounds the replay window.

---

## Architecture & Project Structure

```
┌──────────────────────────────────────────────────────────────────────┐
│                   SENDER DEVICE (Browser / Offline)                  │
│  PaymentInstruction { senderVpa, receiverVpa, amount, pinHash,       │
│                       nonce, signedAt }                              │
│         │                                                            │
│         ▼ Web Crypto (cached RSA-2048 SPKI + AES-256-GCM)            │
│  MeshPacket { packetId, ttl, createdAt, ciphertext }                 │
└────────────────────────────────┬─────────────────────────────────────┘
                                 │ Mesh gossip (TTL decrements)
                                 ▼
      ┌─────────────┐      ┌─────────────┐      ┌──────────────┐
      │ stranger-1  │ ───▶ │ stranger-2  │ ───▶ │ phone-bridge │ (4G)
      └─────────────┘      └─────────────┘      └──────┬───────┘
                                                       │ HTTP POST
                                                       ▼
┌──────────────────────────────────────────────────────────────────────┐
│                  NODE.JS / EXPRESS BACKEND (:4000)                   │
│  POST /api/bridge/ingest                                             │
│   ├─ [1] SHA-256(ciphertext)                                         │
│   ├─ [2] IdempotencyService.claim(hash) ──▶ DUPLICATE_DROPPED        │
│   ├─ [3] HybridCryptoService.decrypt()  ──▶ INVALID (tampered)       │
│   ├─ [4] Freshness check (<= 24h)       ──▶ INVALID (stale_packet)   │
│   └─ [5] SettlementService (SQLite Tx)  ──▶ SETTLED / REJECTED       │
└──────────────────────────────────────────────────────────────────────┘
```

### Directory Layout

```
UPI_Without_Internet/
├── package.json                          # Root scripts (dev, build, start, test)
├── README.md
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   │   ├── index.ts                      # Express server bootstrap (port 4000)
│   │   ├── app.ts                        # Express app factory + static client serving
│   │   ├── crypto/
│   │   │   ├── serverKeyHolder.ts        # Ephemeral RSA-2048 keypair generator
│   │   │   └── hybridCrypto.ts           # RSA-OAEP + AES-256-GCM + SHA-256 helpers
│   │   ├── db/
│   │   │   └── database.ts               # Native node:sqlite (:memory:) schema & seeds
│   │   ├── models/
│   │   │   └── types.ts                  # Shared domain interfaces
│   │   ├── services/
│   │   │   ├── idempotencyService.ts     # Atomic hash claim cache with TTL eviction
│   │   │   ├── settlementService.ts      # Transactional debit/credit + optimistic lock
│   │   │   ├── bridgeIngestionService.ts # Full ingestion & validation pipeline
│   │   │   ├── meshSimulatorService.ts   # VirtualDevice gossip mesh simulator
│   │   │   └── demoService.ts            # Server-side packet creation helper
│   │   └── routes/
│   │       └── api.ts                    # REST API routes
│   └── tests/
│       └── offlineMesh.test.ts           # 7 automated backend & WebCrypto tests
└── client/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts                    # Dev server (port 5173) + /api proxy
    ├── index.html
    └── src/
        ├── main.tsx
        ├── App.tsx                       # Main dashboard, polling, offline outbox
        ├── styles.css                    # Responsive minimal UI styling
        ├── crypto/
        │   └── clientHybridCrypto.ts     # Browser Web Crypto hybrid encryption
        ├── api/
        │   └── client.ts                 # Typed REST client
        └── components/
            ├── PaymentComposer.tsx       # Step 1: Compose, validate, offline encrypt
            ├── MeshVisualizer.tsx        # Step 2 & 3: Devices, gossip, bridge flush
            ├── PacketLab.tsx             # Two-device relay, tamper & replay lab
            ├── AccountsTable.tsx         # Account balances table
            ├── LedgerTable.tsx           # Transaction history table
            └── ActivityLog.tsx           # Timestamped execution log
```

---

## Technologies Used

- **Frontend:** React 19, TypeScript, Vite 6, Browser Web Crypto API (`crypto.subtle`)
- **Backend:** Node.js (v24+), Express 4, TypeScript, `node:crypto`, `node:sqlite` (`DatabaseSync`)
- **Testing:** Node.js built-in test runner (`node:test` + `tsx --test`)

---

## Installation & Setup

### Prerequisites
- **Node.js v22.5+ / v24+** (uses native `node:sqlite` and `node:crypto` — no external database or C++ build tools required).
- **npm**

### 1. Install Dependencies

```bash
npm run install:all
```
*(Installs root, `server/`, and `client/` dependencies.)*

### 2. Start Development Servers

```bash
npm run dev
```

- **Frontend (React + Vite):** http://localhost:5173
- **Backend (Express API):** http://localhost:4000

*(Alternatively, run `npm run build` followed by `npm start` to serve both API and built React UI from http://localhost:4000.)*

---

## Running & Testing with Two Users / Devices

### Option A: Single-Browser Mesh Simulation (Quickest)
1. Open http://localhost:5173.
2. **Step 1:** Select `alice@demo` → `bob@demo`, amount `500`, PIN `1234`, and click **Encrypt & Inject ₹500 into Mesh**. `phone-alice` holds 1 packet.
3. **Step 2:** Click **Run Gossip Round (Hop)**. All 5 devices now hold the packet (`TTL 4`).
4. *(Optional Multi-Bridge Test)* Click **Simulate 4G** on `phone-stranger1` so two bridges are online.
5. **Step 3:** Click **Bridges Upload to Backend**. Observe one `SETTLED` result (and `DUPLICATE_DROPPED` if multiple bridges were online), updated balances, and the new Transaction History row.

### Option B: True Two-User / Offline-Tab Relay Test
Demonstrates genuine offline encryption with **zero network calls** on the sender tab:
1. Open **Tab 1 (Sender)** and **Tab 2 (Receiver / Bridge)** at http://localhost:5173.
2. Wait 1 second on Tab 1 so the status pill shows **`✓ RSA Key Cached`**.
3. On **Tab 1**, enable **Offline Sender Mode (Zero Network Call)** — or open Chrome DevTools → **Network → Offline** on Tab 1.
4. Fill in `alice@demo` → `bob@demo`, ₹`250`, PIN `1234`, and click **Create Offline Packet (₹250)**.
   - Check the Network tab: **zero HTTP requests** are made. The packet is encrypted locally in the browser and stored in the Offline Sender Outbox.
5. Click **Copy Packet JSON** on Tab 1.
6. Switch to **Tab 2 (Online Bridge)**, paste the JSON into **Two-Device Relay & Security Verification**, and click **Upload as Bridge**.
7. Observe Tab 2 settle the transaction (`✓ SETTLED`), update `alice@demo` and `bob@demo` balances, and try clicking **Upload as Bridge** again or **Flip 1 Byte & Upload** to verify **`DUPLICATE_DROPPED`** and **`INVALID (decryption_failed)`**!

### Failure Scenarios to Try
- **Wrong UPI PIN:** Enter `9999` → settles as `REJECTED (invalid_pin)` without changing balances.
- **Insufficient Balance:** Send ₹`2000` from `dave@demo` (balance ₹500) → settles as `REJECTED (insufficient_balance)`.
- **Tampered Ciphertext:** Click **Flip 1 Byte & Upload** in the Verification panel → rejected as `INVALID (decryption_failed)`.

---

## API Reference

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Server health check |
| `GET` | `/api/server-key` | Server's RSA-2048 SPKI public key (Base64) |
| `POST` | `/api/demo/send` | Server-side helper: encrypts & injects a packet into the mesh |
| `POST` | `/api/mesh/inject` | Injects a client-encrypted `MeshPacket` into a virtual device |
| `GET` | `/api/mesh/state` | Current virtual devices, held packets, and idempotency cache size |
| `POST` | `/api/mesh/gossip` | Runs one gossip hop round across all mesh devices |
| `POST` | `/api/mesh/device-connectivity` | Toggles `hasInternet` on a virtual device |
| `POST` | `/api/mesh/flush` | Online bridge devices concurrently upload held packets to `/api/bridge/ingest` |
| `POST` | `/api/mesh/reset` | Clears mesh & idempotency cache (`?resetLedger=true&resetDevices=true` for full reset) |
| `POST` | `/api/bridge/ingest` | Production-style ingestion endpoint for bridge nodes |
| `GET` | `/api/accounts` | Lists VPA accounts and balances |
| `GET` | `/api/transactions` | Lists latest 20 ledger transactions |

---

## Automated Tests

Run the automated backend, cryptography, concurrency, and WebCrypto interoperability suite:

```bash
npm test
```

Covered test cases (`server/tests/offlineMesh.test.ts`):
1. RSA-OAEP + AES-256-GCM encryption/decryption round-trip.
2. Rejection of tampered ciphertext (`INVALID` / `decryption_failed`).
3. Concurrent 3-bridge delivery idempotency (1 `SETTLED`, 2 `DUPLICATE_DROPPED`, single debit).
4. Replay protection rejecting stale packets (>24 hours old).
5. `REJECTED` ledger recording for insufficient balance and invalid UPI PIN.
6. Mesh gossip propagation and TTL decrement.
7. End-to-end WebCrypto SPKI interoperability with `/api/bridge/ingest`.

---

## Limitations & Production Roadmap

### Inherent Conceptual Limitations
1. **No Offline Balance Proof (IOU Risk):** Because the sender is completely offline, neither the receiver nor intermediate devices can verify that the sender's account holds sufficient funds. If the sender's account is empty when a bridge uploads the packet, settlement becomes `REJECTED`. *(Real-world **UPI Lite** solves this using an on-device pre-funded hardware/secure-element wallet.)*
2. **Offline Double-Spend Risk:** A malicious offline sender with ₹500 could sign two separate packets (with different nonces) to two merchants. Whichever reaches the backend first settles; the second is `REJECTED`.
3. **Real-World BLE Constraints:** Android/iOS background Bluetooth Low Energy (BLE) throttling makes automatic multi-hop stranger-to-stranger GATT connections difficult without OS-level support.

### What Would Change in Production
| POC Component | Production Equivalent |
|---|---|
| In-memory SQLite (`node:sqlite`) | PostgreSQL / distributed ACID database with read replicas |
| In-memory `Map` idempotency cache | Distributed Redis (`SET key NX EX 86400`) |
| Ephemeral RSA-2048 keypair on boot | Private key inside HSM / KMS (AWS KMS, HashiCorp Vault); signed key rotation |
| Software `MeshSimulatorService` | Native Android/iOS BLE GATT or Wi-Fi Direct transport |
| Local `accounts` table | NPCI / Sponsor Bank core CBS & real UPI PIN HSM verification |
| Open `/api/bridge/ingest` | Mutual TLS (mTLS), signed bridge attestations, and rate limiting |
