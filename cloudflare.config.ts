import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig({
  worker: ({ mode }) => {
    const isProduction = mode === 'production';
    const isStaging = mode === 'staging';
    const environment = isProduction ? 'production' : isStaging ? 'staging' : 'local';

    return {
      name: isProduction ? 'pycshop' : 'pycshop-staging',
      compatibilityDate: '2026-12-16',
      entrypoint: './src/worker/entrypoint.ts',
      env: {
        DB: bindings.d1(
          isProduction
            ? { name: 'pycshop-prod' }
            : { name: 'pycshop-staging', id: 'f28b8211-bd91-400e-bb4e-d2a76c58beda' },
        ),
        ENVIRONMENT: bindings.text(environment),
      },
      triggers: [
        triggers.scheduled({
          schedule: '* * * * *',
        }),
      ],
    };
  },
});
