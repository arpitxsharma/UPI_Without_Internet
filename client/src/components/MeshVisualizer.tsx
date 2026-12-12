import type { VirtualDeviceState } from '../api/client';

interface MeshVisualizerProps {
  devices: VirtualDeviceState[];
  idempotencyCacheSize: number;
  isBusy: boolean;
  onGossip: () => Promise<void>;
  onFlushBridges: () => Promise<void>;
  onToggleConnectivity: (deviceId: string, hasInternet: boolean) => Promise<void>;
  onResetMesh: (fullDemo: boolean) => Promise<void>;
}

export function MeshVisualizer({
  devices,
  idempotencyCacheSize,
  isBusy,
  onGossip,
  onFlushBridges,
  onToggleConnectivity,
  onResetMesh,
}: MeshVisualizerProps) {
  const onlineCount = devices.filter((d) => d.hasInternet).length;

  return (
    <section className="card" aria-labelledby="mesh-heading">
      <div className="card-header">
        <h2 id="mesh-heading" className="card-title">
          <span className="step-badge" aria-hidden="true">2</span>
          Mesh Gossip &amp; Bridge Upload
        </h2>
        <span className="muted">
          Idempotency Cache: <strong className="mono">{idempotencyCacheSize}</strong> hash(es)
        </span>
      </div>

      <div className="btn-group" style={{ marginBlockEnd: '1rem' }}>
        <button type="button" className="btn btn-primary" disabled={isBusy} onClick={onGossip}>
          Run Gossip Round (Hop)
        </button>
        <button type="button" className="btn btn-success" disabled={isBusy} onClick={onFlushBridges}>
          <span className="step-badge" aria-hidden="true" style={{ width: '1.35rem', height: '1.35rem', fontSize: '0.75rem' }}>
            3
          </span>
          Bridges Upload to Backend ({onlineCount} Online)
        </button>
        <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={() => onResetMesh(false)}>
          Clear Mesh + Cache
        </button>
        <button type="button" className="btn btn-danger" disabled={isBusy} onClick={() => onResetMesh(true)}>
          Reset Full Demo
        </button>
      </div>

      <p className="muted" style={{ marginBlockStart: 0 }}>
        Toggle 4G on a second device after gossiping to see concurrent multi-bridge idempotency drop duplicates in real time.
      </p>

      <div className="device-list">
        {devices.map((device) => (
          <div key={device.deviceId} className={`device-card ${device.hasInternet ? 'online' : ''}`}>
            <div className="device-top">
              <div className="device-meta">
                <span className="device-name">{device.deviceId}</span>
                <span className={`pill ${device.hasInternet ? 'pill-online' : 'pill-offline'}`}>
                  {device.hasInternet ? '● 4G Bridge' : '○ Offline'}
                </span>
                <span className="muted">{device.packetCount} packet(s)</span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isBusy}
                onClick={() => onToggleConnectivity(device.deviceId, !device.hasInternet)}
              >
                {device.hasInternet ? 'Simulate Offline' : 'Simulate 4G'}
              </button>
            </div>

            {device.packets.length > 0 && (
              <div className="packet-chips">
                {device.packets.map((pkt) => (
                  <span key={pkt.packetId} className="packet-chip" title={pkt.packetId}>
                    {pkt.packetId.slice(0, 8)} (TTL {pkt.ttl})
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
