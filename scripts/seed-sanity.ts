import { APPENDIX_C_RAW_CATALOG } from '../src/lib/cms/fixtures.ts';
import { parseCmsCatalog } from '../src/lib/cms/schemas.ts';

const projectId = process.env.SANITY_PROJECT_ID?.trim();
const dataset = process.env.SANITY_DATASET?.trim() || 'production';
const token = process.env.SANITY_WRITE_TOKEN?.trim();
const dryRun = process.argv.includes('--dry-run');

function buildMutations() {
  const catalog = parseCmsCatalog(APPENDIX_C_RAW_CATALOG);
  const mutations: Array<{ createOrReplace: Record<string, unknown> }> = [];

  for (const drop of catalog.drops) {
    mutations.push({
      createOrReplace: {
        _id: drop.id,
        _type: 'drop',
        number: drop.number,
        title: drop.title,
        slug: { _type: 'slug', current: drop.slug },
        opensAt: drop.opensAt,
        closesAt: drop.closesAt,
        announceAt: drop.announceAt,
        maxItemsPerOrder: drop.maxItemsPerOrder,
        holdMinutes: drop.holdMinutes,
        isArchived: drop.isArchived,
      },
    });
  }

  for (const product of catalog.products) {
    mutations.push({
      createOrReplace: {
        _id: product.id,
        _type: 'product',
        title: product.title,
        slug: { _type: 'slug', current: product.slug },
        drop: { _type: 'reference', _ref: product.dropId },
        position: product.position,
        shortStory: product.shortStory,
        specs: product.specs.map((item, idx) => ({
          _key: `spec-${idx + 1}`,
          label: item.label,
          value: item.value,
        })),
        variants: product.variants.map((variant) => ({
          _key: variant.key,
          sku: variant.sku,
          label: variant.label,
          pricePln: variant.pricePln,
          editionSize: variant.editionSize,
          maxPerOrder: variant.maxPerOrder,
          parcelSize: variant.parcelSize,
          weightG: variant.weightG,
          linkedPhotoKey: variant.linkedPhotoKey,
          isActive: variant.isActive,
        })),
      },
    });
  }

  for (const project of catalog.projects) {
    mutations.push({
      createOrReplace: {
        _id: project.id,
        _type: 'project',
        title: project.title,
        slug: { _type: 'slug', current: project.slug },
        year: project.year,
        summary: project.summary,
      },
    });
  }

  for (const page of catalog.pages) {
    mutations.push({
      createOrReplace: {
        _id: page.id,
        _type: 'page',
        title: page.title,
        slug: { _type: 'slug', current: page.slug },
        body: [...page.body],
        seoDescription: page.seoDescription,
      },
    });
  }

  return mutations;
}

const mutations = buildMutations();

if (dryRun) {
  console.log(`Dry run: prepared ${mutations.length} Sanity mutations for dataset "${dataset}".`);
  process.exit(0);
}

if (!projectId || !token) {
  console.error(
    'Missing SANITY_PROJECT_ID or SANITY_WRITE_TOKEN. Pass --dry-run to preview mutations.',
  );
  process.exit(1);
}

const url = `https://${projectId}.api.sanity.io/v2025-01-01/data/mutate/${dataset}`;
const response = await fetch(url, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({ mutations }),
});

if (!response.ok) {
  console.error(`Sanity mutation failed (${response.status}): ${await response.text()}`);
  process.exit(1);
}

console.log(`Seeded ${mutations.length} Appendix C documents into ${projectId}/${dataset}.`);
