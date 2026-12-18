import type { APIRoute } from 'astro';
import { getArchiveData, getCmsCatalog } from '../lib/cms/queries';
import { buildSitemapXml } from '../lib/seo/structured-data';

export const prerender = true;

export const GET: APIRoute = async ({ site }) => {
  const siteUrl = site?.toString() ?? 'https://pycshop-staging.krepiec15.workers.dev';
  const catalog = await getCmsCatalog();
  const { endedProducts, projects } = await getArchiveData();

  const paths = [
    '/',
    '/archiwum',
    '/o-mnie',
    '/regulamin',
    '/polityka-prywatnosci',
    '/cookies',
    '/dostawa-i-zwroty',
    ...catalog.products.map((product) => `/produkty/${product.slug}`),
    ...endedProducts.map((product) => `/archiwum/${product.slug}`),
    ...projects.map((project) => `/archiwum/${project.slug}`),
  ];

  const xml = buildSitemapXml(siteUrl, paths);

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
};
