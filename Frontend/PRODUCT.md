# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
A single owner-operator, the developer of the app, for personal and non-commercial use. They start large scrapes of Turkish real-estate listing sites, then analyse what was collected. They work on a desktop browser. Phone layout only needs to stay unbroken.

## Product Purpose
Emlak Scraper collects listings from EmlakJet and HepsiEmlak into one PostgreSQL database. It then turns them into:
- price and density analysis by province, district, category and listing type;
- Excel exports;
- input for the owner's own buying and investment research.

It is also a software and portfolio project. Success means two things. Starting a correct scrape takes seconds. The collected data is fresh and trustworthy enough to act on.

## Operating Context
- Scrapes are infrequent and broad: a few times a month, usually all of Turkey or many provinces. A single run takes hours.
- Scraping runs in a Celery worker in the background. The owner may leave the page while it runs, and a progress panel follows them across pages.
- One scrape runs at a time. The start action is blocked while a task is unfinished.
- Results are read on the Sonuçlar page through a map, a table and charts, and exported to Excel.

## Capabilities and Constraints
- Platforms:
  - EmlakJet: Konut, Arsa, İşyeri, Turistik Tesis.
  - HepsiEmlak: Konut, Arsa, İşyeri, Devremülk.
- Scrape parameters:
  - listing type (satılık / kiralık);
  - category and optional subcategory, loaded from the API;
  - provinces and districts picked on a Turkey map; leaving them empty scrapes all 81 provinces;
  - a maximum page count, or "Tüm Sayfaları Tara".
- Task states: queued, running, completed, failed or timed out, cancelled. A running task can be stopped.
- On opening the scraper page, the owner wants to see four things:
  - the status of the active scrape;
  - how fresh the data is for each platform and category;
  - a one-click way to reuse the previous scrape's settings;
  - a fast path to start.

  Reusing the previous settings and showing per-category freshness are requested, not yet built.
- Stack: Next.js 16, Tailwind v4, React Query, motion. All interface copy is in Turkish.

## Brand Commitments
- The product name is "Emlak Scraper". There is no logo asset beyond the current house icon.
- The UI language is Turkish.
- The owner's standing interaction rule: a dropdown list opens flush against its trigger with no gap, and is as wide as the trigger.

## Evidence on Hand
Real scraped data is in the database: about 19k listings at the last check. There are no testimonials, customers or metrics to show, and none should be invented.

## Product Principles
- The tool serves one expert user. Prefer direct, dense, legible controls over onboarding or persuasion.
- State must be honest: what is running, what was last collected, and when.
- Long-running work must never be lost or hidden, and starting a duplicate must be impossible.
- Fewer steps to a correct scrape beats more screens.
