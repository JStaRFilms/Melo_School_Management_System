# Public Site and SEO Foundation

**Status:** Implemented. Current pages: /features, /pricing, /contact, /result-week.

## V2 supporting pages

The [Doop paper-register designs](https://doop.design/c/yDCUiwC-AF?page=ig_PIsOFUw) cover `/features`, `/result-week`, and `/contact`. Features opens with a fictional Primary 4 register, then shows [a report handoff](https://doop.design/c/yDCUiwC-AF/proto?frame=bFW4xQ7yz9), [a class roster and student profile](https://doop.design/c/yDCUiwC-AF/proto?frame=toOI7gLt-T), [teaching assignments](https://doop.design/c/yDCUiwC-AF/proto?frame=yWAFcmzW85), and [an academic calendar](https://doop.design/c/yDCUiwC-AF/proto?frame=4ZvJV7ZRJc). The roster and date change are local demos; they never access or update a school record. Branch transfers, admissions preview, and optional billing sit in a short list. Result Week follows one sample report from score entry to certification and separate release. Contact puts the existing demo form before the walkthrough topics on phones.

The three routes in `apps/www/app/` render their copy and examples on the server under the existing public header and footer. Only the shared `ContactForm` sends requests on these pages: it sends the same fields to `/api/contact`, with `campaign: "result-week"` for the walkthrough. The existing `/result-week#book-walkthrough` link still reaches the request section. With JavaScript disabled, the form is hidden and the WhatsApp, phone, and email links remain available. No backend or database changes are needed.

On desktop, Features uses native sticky positioning so the chapter tabs and scenes overlap as the reader scrolls. Narrow screens, reduced-motion mode, and no JavaScript keep the chapters in ordinary page flow. Public route changes use a short CSS page turn in the shared Next.js template. It does not intercept links or replace hash navigation; reduced motion turns it off.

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
- `apps/www/app/page.tsx`
- `apps/www/app/about/page.tsx`
- `apps/www/app/academics/page.tsx`
- `apps/www/app/admissions/page.tsx`
- `apps/www/app/fees/page.tsx`
- `apps/www/app/visit/page.tsx`
- `apps/www/app/contact/page.tsx`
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
3. The homepage renders structured data for the SchoolOS product and provides the core conversion path for prospective buyers.
4. Supporting pages expand the product story across overview, modules, packages, commercials, demo, and contact paths.
5. `robots.ts` and `sitemap.ts` expose a clean public crawl surface with canonical URLs.

## Implemented Outcome

- `apps/www` now renders as the SchoolOS marketing site.
- The homepage communicates the product story, trust signals, module groups, and commercial entry points.
- Supporting pages cover overview, modules, packages, commercials, demo, and contact content.
- Metadata is in place for titles, descriptions, canonical URLs, open graph data, and Twitter cards.
- `robots.txt`, `sitemap.xml`, app manifest, Open Graph image, and the Melo logo favicon are generated or served by Next.js.
- The content model stays reusable because product branding, contact details, and copy live in one shared configuration file.

## Regression Checks

- The public site must remain separate from admin, teacher, portal, and internal platform surfaces.
- Navigation must stay mobile-friendly and easy to scan.
- Copy should stay product-facing rather than school-admissions-facing.
- Public CTAs must not expose `/schools` or internal workspace URLs.
- Future school public website work should stay in the T20-T23 backlog.
