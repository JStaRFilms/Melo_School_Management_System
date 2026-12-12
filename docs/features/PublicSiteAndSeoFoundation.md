# Public Site and SEO Foundation

**Status:** The public site uses the Forest & Cream design from the reviewed pilot. The live pages are `/`, `/features`, `/pricing`, `/contact` and `/result-week`. The previous homepage is available at `/old`. Its links lead to the current site; it does not host a form or checkout.

Each live page has its own title, description and social metadata. Canonicals and sitemap entries use `https://www.meloschool.com`. The archive is noindexed for all crawlers, including Googlebot, and is never listed in the sitemap. Vercel Preview deployments also emit noindex and omit sitemap entries. For a pilot outside Vercel Preview, set `NEXT_PUBLIC_SITE_URL` to the pilot origin at build time. This does not change the canonical host.

## Goal

Provide a polished public marketing site for SchoolOS in `apps/www` that explains the product, stays mobile-first, and leaves school public websites for the later T20-T23 public-web work.

## Scope Boundary

This feature covers the public marketing surface only:

- homepage
- overview page
- modules page
- packages page
- commercials page
- demo page
- contact page
- metadata, robots, sitemap, and structured data

It does **not** include:

- internal workspace routing or auth
- admissions workflow automation
- school public website runtime
- enquiry form backends
- CRM handoff logic
- marketing-media automation
- admin/teacher/portal changes

## Components

### Client
- `apps/www/app/layout.tsx`
- `apps/www/app/(public)/` holds the live pages and shared public layout.
- `apps/www/app/old/` holds the archived homepage and its styles.
- `apps/www/next.config.js` retains the legacy redirects for `/about`, `/academics`, `/admissions`, `/fees` and `/visit`.
- `apps/www/app/not-found.tsx`
- `apps/www/lib/site.ts`
- `apps/www/lib/site-ui.tsx`

### SEO
- `apps/www/app/robots.ts`
- `apps/www/app/sitemap.ts`
- `apps/www/app/icon.png`
- `apps/www/public/melo-favicon.png`
- `apps/www/public/apple-icon.png`

## Data Flow

1. The app layout injects a product theme through CSS variables so the surface can be rebranded later.
2. Shared product copy, navigation, metadata helpers, and page content arrays live in `apps/www/lib/site.ts`.
3. The homepage renders `SoftwareApplication` structured data. The invoice and report stories show fictional examples and do not call a school backend.
4. The live contact form still sends demo requests through `/api/contact`, including the existing `result-week` campaign label from `/result-week#book-walkthrough`.
5. `robots.ts` allows crawlers to read the noindex tags. `sitemap.ts` lists only the live canonical pages on indexable builds.

## Implemented Outcome

- The homepage shows how a school issues a bill, how a parent pays and how a report reaches the family.
- The pricing page lists ₦2,000 per active student per term or ₦5,000 per active student per year and identifies Managed Collections as a pilot. It does not change contracts, the billing catalog or checkout.
- Metadata is in place for titles, descriptions, canonical URLs, open graph data, and Twitter cards.
- `robots.txt`, `sitemap.xml`, app manifest, Open Graph image, and the Melo logo favicon are generated or served by Next.js.
- The content model stays reusable because product branding, contact details, and copy live in one shared configuration file.

## Regression Checks

Run `python3 apps/www/scripts/check-release.py --port 3100` against a local production build. Add `--non-production` when checking a Preview or pilot build. The contact checks stop before email delivery.

- The public site must remain separate from admin, teacher, portal, and internal platform surfaces.
- Navigation must stay mobile-friendly and easy to scan.
- Copy should stay product-facing rather than school-admissions-facing.
- Public CTAs must not expose `/schools` or internal workspace URLs.
- Future school public website work should stay in the T20-T23 backlog.
