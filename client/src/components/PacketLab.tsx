import { useEffect, useState } from 'react';
import { tamperCiphertext, type MeshPacket } from '../crypto/clientHybridCrypto';

interface PacketLabProps {
  latestPacket: MeshPacket | null;
  isBusy: boolean;
  onDirectIngest: (packet: MeshPacket, bridgeNodeId: string, label: string) => Promise<void>;
}

export function PacketLab({ latestPacket, isBusy, onDirectIngest }: PacketLabProps) {
  const [packetJson, setPacketJson] = useState('');
  const [bridgeNodeId, setBridgeNodeId] = useState('bridge-user-2');
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    if (latestPacket) {
      setPacketJson(JSON.stringify(latestPacket, null, 2));
      setParseError(null);
    } else {
      setPacketJson('');
      setParseError(null);
    }
  }, [latestPacket]);

  const parsePacket = (): MeshPacket | null => {
    try {
      const parsed = JSON.parse(packetJson) as MeshPacket;
      if (!parsed.packetId || typeof parsed.ciphertext !== 'string') {
        setParseError('JSON must contain packetId, ttl, createdAt, and ciphertext.');
        return null;
      }
      setParseError(null);
      return parsed;
    } catch {
      setParseError('Invalid JSON payload.');
      return null;
    }
  };

  const handleUpload = async () => {
    const pkt = parsePacket();
    if (!pkt) return;
    await onDirectIngest(pkt, bridgeNodeId.trim() || 'bridge-user-2', 'Manual Bridge Upload');
  };

  const handleTamperUpload = async () => {
    const pkt = parsePacket();
    if (!pkt) return;
    const tampered: MeshPacket = {
      ...pkt,
      ciphertext: tamperCiphertext(pkt.ciphertext),
    };
    await onDirectIngest(tampered, 'malicious-relay', 'Tampered Ciphertext Test');
  };

  return (
    <section className="card" aria-labelledby="lab-heading">
      <div className="card-header">
        <h2 id="lab-heading" className="card-title">
          Two-Device Relay &amp; Security Verification
        </h2>
        <span className="muted">Direct POST to <code className="mono">/api/bridge/ingest</code></span>
      </div>

      <p className="muted" style={{ marginBlockStart: 0 }}>
        To test two users/devices: create an offline packet in Tab 1, copy its JSON, paste it into Tab 2 below, and upload as an online Bridge. You can also test AES-GCM tamper detection or replay idempotency.
      </p>

      <div className="form-row" style={{ marginBlockEnd: '0.75rem' }}>
        <div className="field">
          <label htmlFor="manual-bridge-id">Bridge Node Identifier</label>
          <input
            id="manual-bridge-id"
            name="bridgeNodeId"
            type="text"
            className="input-control"
            value={bridgeNodeId}
            onChange={(e) => setBridgeNodeId(e.target.value)}
          />
        </div>
      </div>

      <div className="field" style={{ marginBlockEnd: '0.75rem' }}>
        <label htmlFor="packet-json-input">Encrypted MeshPacket JSON</label>
        <textarea
          id="packet-json-input"
          name="packetJson"
          className="textarea-control"
          placeholder='{"packetId":"...","ttl":5,"createdAt":1730000000000,"ciphertext":"..."}'
          value={packetJson}
          onChange={(e) => {
            setPacketJson(e.target.value);
            setParseError(null);
          }}
        />
        {parseError && (
          <div className="error-msg" style={{ display: 'block' }}>
            <span role="img" aria-label="Error">⚠</span> {parseError}
          </div>
        )}
      </div>

      <div className="btn-group">
        <button type="button" className="btn btn-success" disabled={isBusy || !packetJson.trim()} onClick={handleUpload}>
          Upload as Bridge (or Test Replay)
        </button>
        <button type="button" className="btn btn-danger" disabled={isBusy || !packetJson.trim()} onClick={handleTamperUpload}>
          Flip 1 Byte &amp; Upload (Tamper Test)
        </button>
      </div>
    </section>
  );
}
