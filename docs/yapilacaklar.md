# Yapılacaklar

Son güncelleme: 30.11.2026. Kaldığımız yer: Scraper sayfası yeni "İmar Planı" tasarım diliyle tek sayfaya indirildi. Değişiklikler henüz commitlenmedi.

## Arka plan

- Yeni görsel dil "İmar Planı" olarak seçildi:
  - Zemin beyaz, mürekkep #1A1A1A, yapı 2px çizgilerle kuruluyor.
  - Her kategorinin bir imar rengi var: konut sarı #F2D649, arsa yeşil #6DAA4F, işyeri kırmızı #D9473A, turizm turuncu #E8893A, devremülk mor #8E6FB5.
  - Tazelik tarama deseniyle gösteriliyor: düz dolgu taze, sık çizgi yaşlanıyor, seyrek çizgi eski, boş hiç taranmamış.
  - Yazı tipi Chivo.
- Yön sözleşmesi `Frontend/.impeccable/surfaces/app-scraper-page-tsx.md` içinde. Ürün bağlamı `Frontend/PRODUCT.md` içinde.
- Seçilen taslak: `Frontend/.impeccable/mocks/decision/model-pick.html`.
- Uygulanan sayfa: `Frontend/components/scraper/ScraperWorkbench.tsx`.

## 1. Yeni tasarımın kalanı

- [ ] **Header.** Ortak üst menü hâlâ koyu, Scraper sayfası ise beyaz. Taslakta header sarı ve altında 2px mürekkep çizgi var. Header bütün sayfalarda ortak olduğu için 2. ve 3. madde ile birlikte yapılmalı.
- [ ] **Harita penceresi** (`Frontend/components/ui/CitySelectionModal.tsx`). Hâlâ eski koyu tasarımda.
- [ ] **Dashboard ve Sonuçlar sayfaları.** Yeni dile taşınmalı.
- [ ] **DESIGN.md ve son tasarım incelemesi.** Yeni dil bütün uygulamaya yayıldıktan sonra yazılacak; yön sözleşmesinin FINISH satırı bunu şart koşuyor.

## 2. Tarama bitince

- [ ] **Worker'ı yeniden başlat:** `docker compose restart real-estate-worker`
  - Neden: `Backend/utils/logger.py` filtresi değişti. "24 yeni, 0 güncellendi" satırları ancak yeniden başlatmadan sonra log paneline gelir.
  - Uyarı: tarama sürerken yeniden başlatmak taramayı keser.
- [ ] **Log panelini canlıda kontrol et.** Scraper sayfasında aktif tarama şeridinin üzerine gel. KAYIT satırları görünmeli. Engel ya da zaman aşımı olursa BOT ve TIMEOUT etiketleri çıkmalı.
- [ ] **Scraper sayfasının denenmemiş akışları:** Taramayı Başlat, "Son ayarları yükle" ve harita seçimi.
- [ ] **E2E testi:** `Frontend/e2e/disposable-user.spec.ts`. Adres `/scraper?platform=hepsiemlak` olarak güncellendi. Test gerçek bir tarama başlatır.
- [ ] **Kullanılmayan backend endpoint'lerini sil:** `/analytics/stats`, `/listings`, `/listings/{id}`, `/cities`, `/cities/{city}/districts`.
  - `/sessions` artık frontend'de kullanılmıyor. Ama oturum tablosu eksik tutuluyor, silmeden önce kararını ver.
  - Silmeden önce `Backend/scripts` içindeki kullanımları kontrol et.

## 3. Kontrol ve commit

- [ ] `Backend/tests/test_emlakjet_modules.py` testlerini çalıştır. İki yeni assert var; pytest henüz çalıştırılmadı çünkü yerelde venv yok.
- [ ] GitNexus `detect_changes` çalıştır. `ClientLayout` için impact analizi yapılmadı.
- [ ] `.gitignore` kararını ver: `Frontend/.impeccable/mocks/` taslakları repoya girmeli mi? `PRODUCT.md` ve `.impeccable/surfaces/` repoda kalabilir.
- [ ] Önerilen commit mesajları:
  - `feat: Scraper tek sayfaya indirildi, imar planı tasarımı uygulandı`
  - `feat: Tarama log panelinde kayıt, bot ve zaman aşımı satırları etiketlendi`
  - `feat: Sayfa kayıt özeti arayüz loglarına aktarılıyor`

## 4. Açık sorular

- [ ] **Profil menüsü** 288px genişlikte. Butonla aynı genişliğe çekilsin mi? İçerik sıkışabilir.
- [ ] **Logo ve avatardaki renk geçişleri** düz renge dönsün mü? Header yeni dile taşınırsa bu soru kendiliğinden çözülür.

## Bilinen notlar

- Veri tazeliği `/sessions` yerine `/results/overview` üzerinden okunuyor. Sebep: oturum tablosunda yalnızca bir kayıt var. Kartlardaki tarih "o kategoriye son ilan eklenen gün" anlamına geliyor.
- "Son ayarları yükle" tarayıcının localStorage'ında tutuluyor. Backend alt kategori yolunu ve sayfa sayısını saklamıyor. İlk başlatmadan sonra görünür.
- Log paneli en fazla 40 satır tutuyor. Her sayfa iki satır yazdığı için panel son 20 sayfayı gösterir.
