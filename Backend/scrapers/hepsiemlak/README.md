# HepsiEmlak Scraper

`scrapling_scraper.py` tek bir modda calisir: Scrapling Spider + `FetcherSession` (nazik: 2 es zamanli istek, 1 sn gecikme).

- Sayfa engellenirse (HTTP 403/429 vb. veya Cloudflare challenge sayfasi) Spider ayni istegi otomatik olarak `AsyncStealthySession` (Patchright) ile tekrar dener.
- Spider disindaki istekler (ilk sayfa, toplam sayfa sayisi) once `FetcherSession`, engellenirse tek seferlik `StealthySession` ile alinir.
- Alt kategoriler `subcategories.json` dosyasindan okunur.
