import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig({
  worker: ({ mode }) => {
    const isProduction = mode === 'production';
    const isStaging = mode === 'staging';
    const environment = isProduction ? 'production' : isStaging ? 'staging' : 'local';

    return {
      name: isProduction ? 'pyclab' : 'pycshop-staging',
      compatibilityDate: '2026-12-16',
      entrypoint: './src/worker/entrypoint.ts',
      env: {
        DB: bindings.d1(
          isProduction
            ? {
                name: 'pyclab-prod',
                ...(process.env.PROD_D1_DATABASE_ID ? { id: process.env.PROD_D1_DATABASE_ID } : {}),
              }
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
