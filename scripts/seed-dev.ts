import { execFileSync } from 'node:child_process';

const STAGING_D1_ID = 'f28b8211-bd91-400e-bb4e-d2a76c58beda';
const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

function run(args: string[]) {
  execFileSync(pnpmCmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      // Seed local dev D1 strictly from Appendix C fixtures.
      SANITY_PROJECT_ID: '',
    },
  });
}

console.log('Applying local D1 migrations...');
run(['exec', 'cf', 'd1', 'migrations', 'apply', STAGING_D1_ID, '--local']);

console.log('Seeding local D1 with Appendix C demo catalog...');
run(['sync:catalog', '--', '--local']);

console.log('Local D1 seed complete.');
