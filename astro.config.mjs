import cloudflare from '@astrojs/cloudflare';
import preact from '@astrojs/preact';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { cmsSnapshotPlugin } from './src/lib/cms/vite-snapshot-plugin.ts';

export default defineConfig({
  output: 'static',
  session: false,
  adapter: cloudflare({
    imageService: 'passthrough',
    experimental: {
      headersAndRedirectsDevModeSupport: true,
    },
  }),
  integrations: [preact()],
  vite: {
    plugins: [tailwindcss(), cmsSnapshotPlugin()],
  },
});
