import astroHandler from '@astrojs/cloudflare/entrypoints/server';
import { runScheduled } from './scheduled';

export default {
  fetch: astroHandler.fetch,
  async scheduled(
    controller: ScheduledController,
    env: Cloudflare.Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(runScheduled(controller, env, (p) => ctx.waitUntil(p)));
  },
} satisfies ExportedHandler<Cloudflare.Env>;
