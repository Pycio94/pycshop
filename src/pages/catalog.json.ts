import type { APIRoute } from 'astro';
import { getCmsCatalog, toStaticDisplayCatalog } from '../lib/cms/queries';

export const prerender = true;

export const GET: APIRoute = async () => {
  const catalog = await getCmsCatalog();
  const displayCatalog = toStaticDisplayCatalog(catalog);

  return new Response(JSON.stringify(displayCatalog), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
