import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Account } from '../api/client';
import type { MeshPacket } from '../crypto/clientHybridCrypto';

export interface OutboxItem {
  packet: MeshPacket;
  senderVpa: string;
  receiverVpa: string;
  amount: number;
  createdLocalAt: string;
}

interface PaymentComposerProps {
  accounts: Account[];
  isOfflineMode: boolean;
  onToggleOfflineMode: (offline: boolean) => void;
  browserOnline: boolean;
  hasCachedKey: boolean;
  webCryptoSupported: boolean;
  outbox: OutboxItem[];
  isSubmitting: boolean;
  onCreatePayment: (params: {
    senderVpa: string;
    receiverVpa: string;
    amount: number;
    pin: string;
  }) => Promise<void>;
  onRelayOutboxItem: (packetId: string) => Promise<void>;
  onCopyPacket: (packet: MeshPacket) => void;
}

export function PaymentComposer({
  accounts,
  isOfflineMode,
  onToggleOfflineMode,
  browserOnline,
  hasCachedKey,
  webCryptoSupported,
  outbox,
  isSubmitting,
  onCreatePayment,
  onRelayOutboxItem,
  onCopyPacket,
}: PaymentComposerProps) {
  const [senderVpa, setSenderVpa] = useState('alice@demo');
  const [receiverVpa, setReceiverVpa] = useState('bob@demo');
  const [amount, setAmount] = useState('500');
  const [pin, setPin] = useState('1234');
  const [showPin, setShowPin] = useState(false);

  const [touched, setTouched] = useState<{ amount: boolean; pin: boolean; receiver: boolean }>({
    amount: false,
    pin: false,
    receiver: false,
  });
  const [errors, setErrors] = useState<{ amount?: string; pin?: string; receiver?: string }>({});

  const receiverRef = useRef<HTMLSelectElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const pinRef = useRef<HTMLInputElement>(null);

  const accountOptions =
    accounts.length > 0
      ? accounts
      : [
          { vpa: 'alice@demo', holderName: 'Alice', balance: 5000, version: 0 },
          { vpa: 'bob@demo', holderName: 'Bob', balance: 1000, version: 0 },
          { vpa: 'carol@demo', holderName: 'Carol', balance: 2500, version: 0 },
          { vpa: 'dave@demo', holderName: 'Dave', balance: 500, version: 0 },
        ];

  useEffect(() => {
    if (!receiverRef.current) return;
    if (senderVpa === receiverVpa) {
      receiverRef.current.setCustomValidity('Choose a different receiver VPA.');
    } else {
      receiverRef.current.setCustomValidity('');
    }
  }, [senderVpa, receiverVpa]);

  const validateField = (field: 'amount' | 'pin' | 'receiver'): string | undefined => {
    if (field === 'receiver') {
      if (senderVpa === receiverVpa) {
        return 'Receiver VPA must be different from Sender VPA.';
      }
      return undefined;
    }
    if (field === 'amount') {
      const parsed = Number(amount);
      if (!amount.trim() || !Number.isFinite(parsed) || parsed < 1) {
        return 'Enter an amount of at least ₹1.';
      }
      return undefined;
    }
    if (field === 'pin') {
      if (!/^\d{4}$/.test(pin)) {
        return 'Enter a 4-digit numeric UPI PIN (demo PIN is 1234).';
      }
      return undefined;
    }
    return undefined;
  };

  const handleBlur = (field: 'amount' | 'pin' | 'receiver') => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const err = validateField(field);
    setErrors((prev) => ({ ...prev, [field]: err }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    const receiverErr = validateField('receiver');
    const amountErr = validateField('amount');
    const pinErr = validateField('pin');

    setTouched({ receiver: true, amount: true, pin: true });
    setErrors({ receiver: receiverErr, amount: amountErr, pin: pinErr });

    if (receiverErr) {
      receiverRef.current?.focus();
      return;
    }
    if (amountErr) {
      amountRef.current?.focus();
      return;
    }
    if (pinErr) {
      pinRef.current?.focus();
      return;
    }

    await onCreatePayment({
      senderVpa,
      receiverVpa,
      amount: Number(amount),
      pin,
    });
  };

  const effectiveOffline = isOfflineMode || !browserOnline;
  const amountNum = Number(amount);
  const payLabel = Number.isFinite(amountNum) && amountNum > 0 ? `₹${amountNum}` : 'Payment';

  return (
    <section className="card" aria-labelledby="compose-heading">
      <div className="card-header">
        <h2 id="compose-heading" className="card-title">
          <span className="step-badge" aria-hidden="true">1</span>
          Compose &amp; Encrypt Payment
        </h2>
        <span className="muted">Demo PIN: <code className="mono">1234</code></span>
      </div>

      <form className="payment-form" aria-labelledby="compose-heading" onSubmit={handleSubmit} noValidate>
        <div className="form-row">
          <div className="field">
            <label htmlFor="sender-vpa">Sender VPA</label>
            <select
              id="sender-vpa"
              name="senderVpa"
              className="select-control"
              value={senderVpa}
              onChange={(e) => setSenderVpa(e.target.value)}
            >
              {accountOptions.map((a) => (
                <option key={a.vpa} value={a.vpa}>
                  {a.vpa} — ₹{a.balance.toFixed(2)}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="receiver-vpa">Receiver VPA</label>
            <select
              ref={receiverRef}
              id="receiver-vpa"
              name="receiverVpa"
              className={`select-control ${touched.receiver && errors.receiver ? 'user-invalid-fallback' : ''}`}
              value={receiverVpa}
              aria-invalid={touched.receiver && Boolean(errors.receiver) ? 'true' : 'false'}
              aria-describedby={touched.receiver && errors.receiver ? 'receiver-error' : undefined}
              onChange={(e) => {
                setReceiverVpa(e.target.value);
                if (e.target.value !== senderVpa) {
                  setErrors((prev) => ({ ...prev, receiver: undefined }));
                }
              }}
              onBlur={() => handleBlur('receiver')}
            >
              {accountOptions.map((a) => (
                <option key={a.vpa} value={a.vpa}>
                  {a.vpa} ({a.holderName})
                </option>
              ))}
            </select>
            {touched.receiver && errors.receiver && (
              <div id="receiver-error" className="error-msg" style={{ display: 'block' }}>
                <span role="img" aria-label="Error">⚠</span> {errors.receiver}
              </div>
            )}
          </div>
        </div>

        <div className="form-row">
          <div className="field">
            <label htmlFor="pay-amount">Amount (INR ₹)</label>
            <span id="amount-hint" className="field-hint">
              Enter ₹1 or more (e.g., try ₹9999 from dave@demo to test insufficient balance).
            </span>
            <input
              ref={amountRef}
              id="pay-amount"
              name="amount"
              type="text"
              inputMode="decimal"
              required
              pattern="\d+(\.\d{1,2})?"
              enterKeyHint="next"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className={`input-control ${touched.amount && errors.amount ? 'user-invalid-fallback' : ''}`}
              value={amount}
              aria-invalid={touched.amount && Boolean(errors.amount) ? 'true' : 'false'}
              aria-describedby={touched.amount && errors.amount ? 'amount-hint amount-error' : 'amount-hint'}
              onChange={(e) => {
                setAmount(e.target.value);
                setErrors((prev) => ({ ...prev, amount: undefined }));
              }}
              onBlur={() => handleBlur('amount')}
            />
            {touched.amount && errors.amount && (
              <div id="amount-error" className="error-msg" style={{ display: 'block' }}>
                <span role="img" aria-label="Error">⚠</span> {errors.amount}
              </div>
            )}
          </div>

          <div className="field">
            <label htmlFor="upi-pin">4-Digit UPI PIN</label>
            <span id="pin-hint" className="field-hint">
              Demo PIN is 1234. Enter 9999 to test wrong-PIN rejection.
            </span>
            <div className="input-with-action">
              <input
                ref={pinRef}
                id="upi-pin"
                name="pin"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                pattern="\d{4}"
                maxLength={4}
                required
                enterKeyHint="done"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className={`input-control ${touched.pin && errors.pin ? 'user-invalid-fallback' : ''}`}
                value={pin}
                aria-invalid={touched.pin && Boolean(errors.pin) ? 'true' : 'false'}
                aria-describedby={touched.pin && errors.pin ? 'pin-hint pin-error' : 'pin-hint'}
                onChange={(e) => {
                  setPin(e.target.value);
                  setErrors((prev) => ({ ...prev, pin: undefined }));
                }}
                onBlur={() => handleBlur('pin')}
              />
              <button
                type="button"
                className="btn btn-secondary"
                aria-pressed={showPin}
                aria-label={showPin ? 'Hide UPI PIN' : 'Show UPI PIN'}
                onClick={() => setShowPin((v) => !v)}
              >
                {showPin ? 'Hide' : 'Show'}
              </button>
            </div>
            {touched.pin && errors.pin && (
              <div id="pin-error" className="error-msg" style={{ display: 'block' }}>
                <span role="img" aria-label="Error">⚠</span> {errors.pin}
              </div>
            )}
          </div>
        </div>

        <div className="checkbox-row">
          <input
            id="offline-sender-toggle"
            name="offlineMode"
            type="checkbox"
            checked={effectiveOffline}
            disabled={!browserOnline}
            onChange={(e) => onToggleOfflineMode(e.target.checked)}
          />
          <label htmlFor="offline-sender-toggle">
            <strong>Offline Sender Mode (Zero Network Call)</strong>
            <br />
            <span className="muted">
              Encrypts the packet locally in your browser using the cached RSA-2048 public key and queues it in your offline outbox — works even if you disconnect internet or enable DevTools Offline.
            </span>
          </label>
        </div>

        <div className="btn-group">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={isSubmitting || (effectiveOffline && (!hasCachedKey || !webCryptoSupported))}
          >
            {effectiveOffline
              ? `Create Offline Packet (${payLabel})`
              : `Encrypt & Inject ${payLabel} into Mesh`}
          </button>
        </div>
      </form>

      {outbox.length > 0 && (
        <div style={{ marginBlockStart: '1rem' }}>
          <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.9375rem' }}>
            Offline Sender Outbox ({outbox.length})
          </h3>
          <p className="muted" style={{ margin: 0 }}>
            These packets were encrypted offline without calling the server. Relay them into the mesh or copy the JSON to a second Bridge tab.
          </p>
          <div className="outbox-list">
            {outbox.map((item) => (
              <div key={item.packet.packetId} className="outbox-item">
                <div>
                  <div className="mono" style={{ fontWeight: 600 }}>
                    {item.packet.packetId.slice(0, 8)} • ₹{item.amount.toFixed(2)} ({item.senderVpa} → {item.receiverVpa})
                  </div>
                  <div className="muted">Created locally at {item.createdLocalAt}</div>
                </div>
                <div className="btn-group">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onCopyPacket(item.packet)}
                  >
                    Copy Packet JSON
                  </button>
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    disabled={!browserOnline || isSubmitting}
                    onClick={() => onRelayOutboxItem(item.packet.packetId)}
                  >
                    Relay to Mesh
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
