import type { MeshPacket, VirtualDeviceState } from '../models/types.js';

export class VirtualDevice {
  private readonly heldPackets = new Map<string, MeshPacket>();

  constructor(
    readonly deviceId: string,
    public hasInternet: boolean
  ) {}

  hold(packet: MeshPacket): boolean {
    if (this.heldPackets.has(packet.packetId)) {
      return false;
    }
    this.heldPackets.set(packet.packetId, { ...packet });
    return true;
  }

  holds(packetId: string): boolean {
    return this.heldPackets.has(packetId);
  }

  getHeldPackets(): MeshPacket[] {
    return Array.from(this.heldPackets.values());
  }

  packetCount(): number {
    return this.heldPackets.size;
  }

  clear(): void {
    this.heldPackets.clear();
  }

  toState(): VirtualDeviceState {
    const packets = this.getHeldPackets();
    return {
      deviceId: this.deviceId,
      hasInternet: this.hasInternet,
      packetCount: packets.length,
      packetIds: packets.map((p) => p.packetId.slice(0, 8)),
      packets: packets.map((p) => ({
        packetId: p.packetId,
        ttl: p.ttl,
        createdAt: p.createdAt,
        ciphertextPreview: `${p.ciphertext.slice(0, 48)}...`,
      })),
    };
  }
}

export interface GossipResult {
  transfers: number;
  deviceCounts: Record<string, number>;
}

export interface BridgeUpload {
  bridgeNodeId: string;
  packet: MeshPacket;
}

/**
 * Simulates an offline Bluetooth/Wi-Fi Direct mesh of nearby phones.
 * Default topology mirrors the reference: 4 offline devices in a basement
 * and 1 bridge node outside with 4G connectivity (plus optional 4G toggle
 * to test multi-bridge duplicate storms directly in the UI).
 */
export class MeshSimulatorService {
  private readonly devices = new Map<string, VirtualDevice>();

  constructor() {
    this.seedDefaultDevices();
  }

  private seedDefaultDevices(): void {
    this.devices.clear();
    const seeds: Array<[string, boolean]> = [
      ['phone-alice', false],
      ['phone-stranger1', false],
      ['phone-stranger2', false],
      ['phone-stranger3', false],
      ['phone-bridge', true],
    ];
    for (const [id, online] of seeds) {
      this.devices.set(id, new VirtualDevice(id, online));
    }
  }

  getDevices(): VirtualDevice[] {
    return Array.from(this.devices.values());
  }

  getDevice(deviceId: string): VirtualDevice | undefined {
    return this.devices.get(deviceId);
  }

  setDeviceInternet(deviceId: string, hasInternet: boolean): VirtualDevice {
    const device = this.devices.get(deviceId);
    if (!device) {
      throw new Error(`Unknown device: ${deviceId}`);
    }
    device.hasInternet = hasInternet;
    return device;
  }

  inject(senderDeviceId: string, packet: MeshPacket): void {
    const device = this.devices.get(senderDeviceId);
    if (!device) {
      throw new Error(`Unknown device: ${senderDeviceId}`);
    }
    device.hold(packet);
  }

  gossipOnce(): GossipResult {
    let transfers = 0;
    const deviceList = this.getDevices();

    // Snapshot held packets before forwarding so one round represents one hop
    const snapshot = new Map<string, MeshPacket[]>();
    for (const d of deviceList) {
      snapshot.set(d.deviceId, d.getHeldPackets().map((p) => ({ ...p })));
    }

    for (const src of deviceList) {
      const pkts = snapshot.get(src.deviceId) ?? [];
      for (const pkt of pkts) {
        if (pkt.ttl <= 0) continue;
        for (const dst of deviceList) {
          if (dst.deviceId === src.deviceId) continue;
          if (dst.holds(pkt.packetId)) continue;
          const forwarded: MeshPacket = {
            packetId: pkt.packetId,
            ttl: pkt.ttl - 1,
            createdAt: pkt.createdAt,
            ciphertext: pkt.ciphertext,
          };
          if (dst.hold(forwarded)) {
            transfers++;
          }
        }
      }
    }

    return {
      transfers,
      deviceCounts: this.snapshotMap(),
    };
  }

  snapshotMap(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const d of this.devices.values()) {
      counts[d.deviceId] = d.packetCount();
    }
    return counts;
  }

  collectBridgeUploads(): BridgeUpload[] {
    const uploads: BridgeUpload[] = [];
    for (const d of this.devices.values()) {
      if (!d.hasInternet) continue;
      for (const pkt of d.getHeldPackets()) {
        uploads.push({ bridgeNodeId: d.deviceId, packet: pkt });
      }
    }
    return uploads;
  }

  resetMesh(): void {
    for (const d of this.devices.values()) {
      d.clear();
    }
  }

  resetAllDevicesToDefault(): void {
    this.seedDefaultDevices();
  }
}
