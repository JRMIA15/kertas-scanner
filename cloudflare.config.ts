import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'kertas-pdf-scanner',
    compatibilityDate: '2026-09-21',
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
});
