import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import type { Plugin, ResolvedConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import { generateServiceWorker } from './scripts/generate-sw.mjs';

function kertasSwPlugin(): Plugin {
  let outDir = '';
  let rootDir = '';
  return {
    name: 'kertas-generate-sw',
    apply: 'build',
    enforce: 'post',
    configResolved(config: ResolvedConfig) {
      rootDir = config.root;
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const cfAssetsDir = path.resolve(rootDir, '.cloudflare/output/v1/workers/default/assets');
      const targetDir = fs.existsSync(cfAssetsDir) ? cfAssetsDir : outDir;
      if (targetDir && fs.existsSync(targetDir)) {
        generateServiceWorker(targetDir);
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ...(process.env.VITEST ? [] : [cloudflare(), kertasSwPlugin()]),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
