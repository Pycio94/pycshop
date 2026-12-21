import process from 'node:process';
import cloudflare from '@astrojs/cloudflare';
import preact from '@astrojs/preact';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { cmsSnapshotPlugin } from './src/lib/cms/vite-snapshot-plugin.ts';
import { cspHeadersIntegration } from './src/lib/security/astro-csp-headers.ts';

export default defineConfig({
  site: process.env.SITE_URL || 'https://pycshop-staging.krepiec15.workers.dev',
  output: 'static',
  session: false,
  adapter: cloudflare({
    imageService: 'passthrough',
    experimental: {
      headersAndRedirectsDevModeSupport: true,
    },
  }),
  integrations: [preact(), cspHeadersIntegration()],
  vite: {
    plugins: [tailwindcss(), cmsSnapshotPlugin()],
  },
});
