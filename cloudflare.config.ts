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
        DB: bindings.d1({
          name: isProduction ? 'pycshop-prod' : 'pycshop-staging',
        }),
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
