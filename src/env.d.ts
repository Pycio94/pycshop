/// <reference types="astro/client" />

declare module 'virtual:pycshop-cms-snapshot' {
  import type { SanityImageConfig } from './lib/cms/media';
  import type { CmsCatalog } from './lib/cms/schemas';

  export const cmsSnapshot: CmsCatalog;
  export const sanityImageConfig: SanityImageConfig | undefined;
  export const cmsSource: 'sanity' | 'fixtures';
}
