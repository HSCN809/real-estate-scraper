# Real Estate Scraper

> 🌍 **Modular real-estate listing scraper for Turkish property portals (EmlakJet, HepsiEmlak) with FastAPI, Celery, PostgreSQL/SQLite, Valkey, Next.js 16, and an optional Go uTLS proxy.**
>
> _(Details in Turkish below.)_

---

This project is supported by Thordata.

<img src="./images/Thordata-Resim.png" width="600"/>

[ThorData Web Scraper](https://www.thordata.com/products/web-scraper/?ls=github&lk=scraping) provides unblockable proxy infrastructure and scraping solutions for reliable, real-time web data extraction at scale. Perfect for AI training data collection, web automation, and large-scale scraping operations that require high performance and stability.

Key Advantages of ThorData:

* **Massive proxy network:** Access to 60M+ ethically sourced residential, mobile, ISP, and datacenter IPs across 190+ countries.
* **Enterprise-grade reliability:** 99.9% uptime with ultra-low latency (<0.5s response time) for uninterrupted data collection.
* **Flexible proxy types:** Choose from residential, mobile (4G/5G), static ISP, or datacenter proxies based on your needs.
* **Cost-effective pricing:** Starting from $1.80/GB for residential proxies with no traffic expiration and pay-as-you-go model.
* **Advanced targeting:** City-level geolocation targeting with automatic IP rotation and unlimited bandwidth Options.
* **Ready-to-use APIs:** 120+ scraper APIs and comprehensive datasets purpose-built for AI and data science workflows.

ThorData is SOC2, GDPR, and CCPA compliant, trusted by 4,000+ enterprises for secure web data extraction.

👉 Learn more: [ThorData](https://www.thordata.com/?ls=EDBORvrR&lk=wb) | [Get Started](https://www.thordata.com/?ls=EDBORvrR&lk=wb)

---

## 📁 Proje Yapısı

```text
real-estate-scraper/
├── Backend/
│   ├── alembic/             # Veritabanı şema migration'ları
│   ├── api/                 # FastAPI endpoint'leri (/api/v1)
│   ├── auth/                # Argon2id + JWT (access/refresh/jti) + CSRF
│   ├── core/                # Konfigürasyon, driver ve görev durumu deposu
│   ├── database/            # SQLAlchemy modelleri, CRUD ve sonuç sorguları
│   ├── go/                  # Opsiyonel Go uTLS proxy servisi
│   ├── scrapers/            # EmlakJet ve HepsiEmlak scraper modülleri
│   ├── tasks/               # Celery scraping görevleri
│   ├── tests/               # Pytest birim ve entegrasyon testleri
│   └── main.py              # FastAPI uygulama giriş noktası
├── Frontend/                # Next.js 16 + React 19 + Tailwind CSS v4 arayüzü
├── docker-compose.yml       # Tüm servis orkestrasyonu
├── requirements-api.txt     # API bağımlılıkları
├── requirements.txt         # Worker ve scraper bağımlılıkları
└── LICENSE                  # MIT Lisansı
```

---

## 🚀 Kurulum ve Çalıştırma

### 1. Ortam Değişkenleri

Örnek dosyadan `.env` oluşturun ve özellikle güvenlik anahtarlarını güncelleyin:

```bash
cp .env.example .env
```

Önemli değişkenler:
- `JWT_SECRET_KEY`: En az 32 karakterli rastgele gizli anahtar (`HS256`/`HS384`/`HS512`)
- `JWT_ALGORITHM`: Varsayılan `HS256`
- `ACCESS_TOKEN_EXPIRE_MINUTES`: Varsayılan `30`
- `REFRESH_TOKEN_EXPIRE_DAYS`: Varsayılan `7`
- `COOKIE_SAMESITE`: Varsayılan `lax`
- `POSTGRES_PASSWORD`, `FLOWER_BASIC_AUTH`, `PROXY_API_KEY`

### 2. Docker Compose ile Çalıştırma (Önerilen)

Geliştirme ortamı (`real-estate-db`, `real-estate-redis` / Valkey 8.1, `real-estate-api`, `real-estate-worker`, `real-estate-flower`, `real-estate-frontend`):

```bash
docker compose --profile dev up --build
```

Üretim benzeri standalone Next.js profili için:

```bash
docker compose --profile prod up --build
```

Varsayılan servis portları (`127.0.0.1` üzerine bağlıdır):
- Frontend: `http://localhost:3000`
- FastAPI API & Docs: `http://localhost:8000` (`/docs`, `/health`)
- Flower: `http://localhost:5555`

### 3. Yerel Geliştirme

**Backend (API + Worker):**

```bash
pip install -r requirements-api.txt
# Tam scraper/worker bağımlılıkları için: pip install -r requirements.txt

cd Backend
alembic upgrade head
uvicorn main:app --reload --port 8000
```

**Frontend:**

```bash
cd Frontend
npm install
npm run dev
```

---

## 🗄️ Veritabanı Migration (Alembic)

```bash
cd Backend
alembic upgrade head        # Şemayı en güncel sürüme taşır
alembic current             # Mevcut revizyonu gösterir
alembic downgrade -1        # Son migration'ı geri alır
```

---

## 🧪 Testler ve Doğrulama

**Backend:**

```bash
cd Backend
pytest -q tests --ignore=tests/test_live_scrape.py --ignore=tests/test_live_smoke.py --ignore=tests/test_live_method_smoke.py
ruff check .
mypy
```

**Frontend:**

```bash
cd Frontend
npm run test
npx tsc --noEmit
npm run lint
npm run build
```

**Go Proxy:**

```bash
cd Backend/go
go test -count=1 -short ./...
```

---

## 📝 Lisans

[MIT License](./LICENSE)
