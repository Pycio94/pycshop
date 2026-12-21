# Drop Management Guide (`pyclab.pl`)

Step-by-step instructions for creating, previewing, publishing, running, and archiving drops in **Sanity Studio** (project `wbbjqt44`) and **`https://pyclab.pl/admin`**.

> **Quick note about legal pages:** You do **not** need a new drop to verify your updated legal pages (`/regulamin`, `/polityka-prywatnosci`, `/cookies`, `/dostawa-i-zwroty`). Just run **Promote to Production** (`main` → `PROMOTE`) and **Deploy Production** (`production`), then open those URLs directly on `https://pyclab.pl`.

---

## Step 0 — One-time cleanup before your first real drop

Open your Sanity Studio (`studio/` hosted URL or `pnpm --dir studio dev` locally):

1. **Update `Site Settings`:**
   - Set **Brand name** to `pyclab`.
   - Update **Default SEO title** / **Default SEO description** to say `pyclab` (not `pycshop`).
   - Make sure **Hero cover photo** has a long edge `>= 2000 px` and Polish **alt text**.
   - Click **Publish**.
2. **Retire the M12 test drop (`Drop #01 — Test Stripe`):**
   - Open `Drop #01 — Test Stripe`.
   - Either **Unpublish** it (recommended so it doesn't appear in `/archiwum`) or toggle **Show in archive (`isArchived`) = ON** and publish it.
   - _(Two non-archived drops may **never** have overlapping time windows — retiring the test drop prevents sync errors.)_

---

## Step 1 — Create the `Drop` document

In Sanity Studio, click **Drop → Create**:

| Field                                                    | Required | Rules & Example                                                                                                    |
| -------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| **Drop number** (`number`)                               | Yes      | Integer `>= 0` (e.g. `1`).                                                                                         |
| **Drop title (Polish)** (`title`)                        | Yes      | `3–80` chars (e.g. `Drop #01 — Zimowa Seria`).                                                                     |
| **Slug** (`slug`)                                        | Yes      | Click **Generate** (lowercase letters, digits, dashes only; e.g. `drop-01-zimowa-seria`).                          |
| **Opens at (UTC ISO)** (`opensAt`)                       | Yes      | Exact start time **in UTC**. See timezone cheat sheet below!                                                       |
| **Closes at (UTC ISO)** (`closesAt`)                     | No       | Must be strictly later than `opensAt`. Leave empty to stay open until sold out or closed manually.                 |
| **Waitlist alert time (UTC ISO)** (`announceAt`)         | No       | When cron automatically queues the opening email to confirmed waitlist subscribers (e.g. 15 min before `opensAt`). |
| **Max items per order across drop** (`maxItemsPerOrder`) | Yes      | Integer `1–20` (default `3`).                                                                                      |
| **Checkout hold length (minutes)** (`holdMinutes`)       | Yes      | Integer `3–30` (default `10`).                                                                                     |
| **Show in archive (ended drop)** (`isArchived`)          | No       | Leave **OFF** for an upcoming or live drop.                                                                        |

### Timezone cheat sheet (Poland → UTC)

- **Winter (CET, UTC+1):** subtract **1 hour**. Example: `18:00` Polish time = **`17:00 UTC`**.
- **Summer (CEST, UTC+2):** subtract **2 hours**. Example: `18:00` Polish time = **`16:00 UTC`**.

_(Keep it as a **Draft** for now — staging previews Drafts automatically!)_

---

## Step 2 — Create each `Product` document

In Sanity Studio, click **Product → Create** for each design in the drop:

### General fields

- **Product title (Polish)** (`title`): `2–80` chars (e.g. `Mikołaj`).
- **Slug** (`slug`): click **Generate** (lowercase + dashes, e.g. `mikolaj-crash`).
- **Drop** (`drop`): pick the Drop you just created in Step 1.
- **Order in drop** (`position`): `1`, `2`, `3`, … (controls order on the home page).
- **Short story / description (Polish)** (`shortStory`): up to `600` chars.
- **Specifications** (`specs`, optional): `{ label, value }` rows (e.g. `Materiał` / `Matowe PLA`, `Wymiary` / `122×122 mm`).
- **SEO title / description override** (`seoTitle` `<= 70`, `seoDescription` `<= 160`): optional.

### Photos (`photos`, required — at least 1)

- Ordered for both the home-page **Reel** and the product **Gallery**.
- **Minimum resolution:** longest edge **must be `>= 2000 px`** (builds fail if smaller!).
- **Alt text:** **required in Polish** for every photo unless `isDecorative` is ON.
- Optional `caption` and Sanity **hotspot / crop** (used for `1200×630` social share previews).

### Videos (`videos`, optional)

- Short loops only: **`<= 3 MB`** (`3,145,728` bytes) and **`<= 8 seconds`**.
- Requires a `>= 2000 px` **poster** photo.
- If `isDecorative` is **OFF**, a Polish `textAlternative` is required.

### Variants (`variants`, required — at least 1)

| Field                                   | Required | Rules & Tips                                                                                                           |
| --------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| **SKU** (`sku`)                         | Yes      | **Unique across entire catalog.** Uppercase letters, digits, dashes only (`^[A-Z0-9-]+$`, e.g. `D01-MIKOLAJ-STD-MAG`). |
| **Variant label (Polish)** (`label`)    | Yes      | Up to `80` chars (e.g. `Standard · Magnes 10×2 mm`).                                                                   |
| **Price (PLN, gross)** (`pricePln`)     | Yes      | Positive number, max 2 decimal places (e.g. `49` or `49.99`). Converted server-side to integer grosz (`4900`).         |
| **Edition size** (`editionSize`)        | Yes      | Integer `>= 0` (total physical pieces printed for this variant).                                                       |
| **Max per order** (`maxPerOrder`)       | Yes      | Integer `>= 1` (limit for this variant in a single order).                                                             |
| **InPost parcel size** (`parcelSize`)   | Yes      | Pick `XS`, `A`, `B`, or `C` (see table below).                                                                         |
| **Weight (grams)** (`weightG`)          | Yes      | Positive integer (e.g. `45`).                                                                                          |
| **Linked photo key** (`linkedPhotoKey`) | No       | Optional Sanity photo `_key` to switch the Reel/Gallery photo when this variant is selected.                           |
| **Active for sale** (`isActive`)        | Yes      | Keep **ON** (turning OFF soft-deactivates it on next sync without breaking past orders).                               |

### InPost parcel size cheat table (server-enforced rates)

| Size                   | Max dimensions    | Max weight             | Paczkomat 24/7 | Kurier     |
| ---------------------- | ----------------- | ---------------------- | -------------- | ---------- |
| **`XS`** (Mini Paczka) | `4 × 23 × 40 cm`  | `3,000 g` (total cart) | `11,99 zł`     | `14,99 zł` |
| **`A`**                | `8 × 38 × 64 cm`  | `25,000 g`             | `16,99 zł`     | `19,99 zł` |
| **`B`**                | `19 × 38 × 64 cm` | `25,000 g`             | `18,99 zł`     | `22,99 zł` |
| **`C`**                | `41 × 38 × 64 cm` | `25,000 g`             | `20,99 zł`     | `25,99 zł` |

_(If any item in a cart is larger than `XS` or total cart weight exceeds `3,000 g`, the server automatically bumps the shipment to at least **`A`**. Paczkomat 24/7 is **free** from **`200,00 zł`** subtotal.)_

---

## Step 3 — Preview safely on **staging**

1. **Do not click Publish yet** — leave the new Drop and Products as **Drafts**.
2. Saving a draft triggers Sanity's `sanity-change` webhook → GitHub **`Deploy Staging`** rebuilds automatically in ~1 minute.
3. Open **`https://pycshop-staging.krepiec15.workers.dev`** on your phone:
   - Check photos, cropping, Polish text, prices, variants, and `/produkty/<slug>`.
   - Check `/regulamin`, `/polityka-prywatnosci`, `/cookies`, `/dostawa-i-zwroty`.

---

## Step 4 — Publish to **`https://pyclab.pl`** (production)

1. In Sanity Studio, click **Publish** on:
   - `Site Settings` (if changed)
   - the **Drop** document
   - every **Product** document in the drop
2. In GitHub → **Actions**:
   - If code also changed since the last prod deploy: run **`Promote to Production`** (`main`, type **`PROMOTE`**).
   - Run **`Deploy Production`** on **`Branch: production`**.
   - _(Production builds **never** include Sanity drafts — only published documents are built and synced into `pyclab-prod`.)_
3. Verify on **`https://pyclab.pl`**:
   - If `opensAt` is in the future, the home page shows **„Wkrótce start”** with a live countdown (buy buttons stay disabled until `opensAt`).
   - Open `https://pyclab.pl/admin/stock` and verify edition counts match your printed stock.

---

## Step 5 — During the drop (`https://pyclab.pl/admin`)

- **Opening:** happens **automatically** on the server at `opensAt` — no deploy needed.
- **If anything looks wrong:** open `/admin/stock` and click **„Wstrzymaj sprzedaż”** (Pause sales) first, investigate second.
- **Stock correction:** use `/admin/stock` (requires a written reason; database `CHECK` prevents dropping below `sold + reserved`).
- **Fulfilment:** open `/admin/orders/<id>` → **Oznacz jako spakowane** → create label in InPost Manager Paczek / Mobile using the copy block → enter tracking number → **Nadaj przesyłkę** (queues the Polish `order_shipped` email automatically).

---

## Step 6 — Close & archive the drop

1. Once sold out or past `closesAt`, the drop automatically behaves as `sold_out` / `closed` (no new holds accepted).
2. Run `check-invariants` or check `/admin` to confirm `sold` + `reserved` match orders.
3. In Sanity Studio, open the finished **Drop** → toggle **Show in archive (`isArchived`) = ON** → **Publish**.
4. Run **`Deploy Production`** (`Branch: production`) — the drop and its products move cleanly to **`https://pyclab.pl/archiwum`**.

---

## Troubleshooting common errors

| Error                                                | Why it happened                             | Fix                                                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `Photo long edge must be >= 2000 px`                 | Uploaded image is too small                 | Re-export at `>= 2000 px` on the longest side and re-upload.                                                                               |
| `SKU "..." already exists`                           | Duplicate SKU across two products           | Give each variant a globally unique `UPPERCASE-DASH` SKU.                                                                                  |
| `Overlapping drop windows`                           | Two non-archived drops overlap in time      | Unpublish or set `isArchived = true` on the old drop, or adjust `opensAt`/`closesAt`.                                                      |
| `Catalog sync refused: drop already open`            | Editing price/edition size after `opensAt`  | **Freeze guard:** only override intentionally via GitHub **`Deploy Production`** → `allow_live_catalog_changes = true` + written `reason`. |
| `Refusing to deploy production while a drop is LIVE` | Pipeline blocks deploys during active sales | Wait until paused/closed, or manually run **`Deploy Production`** with `force_live_deploy = true` + written `reason`.                      |
| `Video exceeds 3 MB / 8 s`                           | Video too large or too long                 | Re-encode to short muted H.264/MP4 (`<= 3 MB`, `<= 8 s`).                                                                                  |
