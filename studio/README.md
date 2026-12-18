# pycshop Sanity Studio

Hosted editorial Studio for `pycshop` (`SPEC.md` §§1.1 D8, 3.1, 7.3 M2).

## Local Setup

```bash
cd studio
pnpm install
cp .env.example .env # fill SANITY_STUDIO_PROJECT_ID and SANITY_STUDIO_DATASET
pnpm dev
```

## Deploy Hosted Studio (`*.sanity.studio`)

```bash
cd studio
pnpm deploy
```

## GitHub Staging Rebuild Webhook

1. In Sanity Manage -> API -> Webhooks, create a webhook on document create/update/delete.
2. Target URL: `https://api.github.com/repos/Pycio94/pycshop/dispatches`
3. Method: `POST`
4. Header: `Authorization: Bearer <fine-grained PAT with Contents: Read and write>`, `Accept: application/vnd.github+json`
5. Body: `{"event_type": "sanity-change"}`
