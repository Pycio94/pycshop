import { fetchCmsCatalog, resolveSanityBuildEnv } from './client.ts';
import type { SanityImageConfig } from './media.ts';
import type { CmsCatalog } from './schemas.ts';

interface BuildSnapshotPlugin {
  name: string;
  configResolved: (config: { mode: string }) => void;
  resolveId: (id: string) => string | undefined;
  load: (id: string) => Promise<string | undefined>;
}

const VIRTUAL_MODULE_ID = 'virtual:pycshop-cms-snapshot';
const RESOLVED_VIRTUAL_MODULE_ID = `\0${VIRTUAL_MODULE_ID}`;

interface CmsSnapshotPayload {
  catalog: CmsCatalog;
  imageConfig: SanityImageConfig | undefined;
  source: 'sanity' | 'fixtures';
}

/**
 * Loads and Zod-validates CMS content once in Node.js during build, exposing only
 * public frozen JSON to Astro/Workers runtime without bundling tokens or Sanity fetchers.
 */
export function cmsSnapshotPlugin(): BuildSnapshotPlugin {
  let mode = 'development';
  let snapshotPromise: Promise<CmsSnapshotPayload> | null = null;

  async function loadSnapshot(): Promise<CmsSnapshotPayload> {
    const cfg = resolveSanityBuildEnv(mode);
    const catalog = await fetchCmsCatalog(cfg);
    const imageConfig: SanityImageConfig | undefined = cfg.projectId
      ? { projectId: cfg.projectId, dataset: cfg.dataset ?? 'production' }
      : undefined;
    const source: 'sanity' | 'fixtures' = cfg.projectId ? 'sanity' : 'fixtures';
    return { catalog, imageConfig, source };
  }

  return {
    name: 'pycshop-cms-snapshot',
    configResolved(config) {
      mode = config.mode;
    },
    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) {
        return RESOLVED_VIRTUAL_MODULE_ID;
      }
      return undefined;
    },
    async load(id) {
      if (id !== RESOLVED_VIRTUAL_MODULE_ID) {
        return undefined;
      }
      if (!snapshotPromise) {
        snapshotPromise = loadSnapshot().catch((err) => {
          snapshotPromise = null;
          throw err;
        });
      }
      const snapshot = await snapshotPromise;
      return [
        `export const cmsSnapshot = ${JSON.stringify(snapshot.catalog)};`,
        `export const sanityImageConfig = ${snapshot.imageConfig ? JSON.stringify(snapshot.imageConfig) : 'undefined'};`,
        `export const cmsSource = ${JSON.stringify(snapshot.source)};`,
      ].join('\n');
    },
  };
}
