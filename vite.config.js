import { defineConfig } from 'vite';

// Quick tunnels (cloudflared / ngrok) get random hostnames; allow the tunnel
// domains so a phone can reach the dev/preview server over HTTPS.
const TUNNEL_HOSTS = ['.trycloudflare.com', '.ngrok-free.app', '.ngrok.io', '.loca.lt'];

export default defineConfig({
  server: {
    port: 5174,
    host: true,
    allowedHosts: TUNNEL_HOSTS,
  },
  preview: {
    host: true,
    allowedHosts: TUNNEL_HOSTS,
  },
  build: {
    // three.js dominates the bundle: keep it in one long-lived vendor chunk so
    // game-code deploys do not invalidate it and it downloads in parallel.
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
});
