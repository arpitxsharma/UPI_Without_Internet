import { createApp } from './app.js';

const PORT = Number.parseInt(process.env.PORT ?? '4000', 10);
const { app, deps } = createApp();

app.listen(PORT, '0.0.0.0', () => {
  const keyPreview = deps.serverKey.getPublicKeyBase64().slice(0, 28);
  console.log(`[UPI-Offline-Mesh] Server listening on http://localhost:${PORT}`);
  console.log(`[UPI-Offline-Mesh] RSA-2048 public key fingerprint: ${keyPreview}...`);
});
