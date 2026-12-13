# Portföy Yönetimi (v2.4)

Google Sheets + Google Apps Script tabanlı kişisel portföy takip uygulaması. Ön yüz **React 19 + TypeScript + Vite + Tailwind CSS + PWA** olarak derlenir ve GitHub Pages'te yayınlanır; veriler kullanıcının kendi Google E-Tablosunda kalır.

## Mimari

```
index.html                    Vite giriş HTML'i (sıkı CSP)
src/
  App.tsx                     Ana uygulama durumu ve sekmeler
  types/portfolio.ts          Tip güvenli API sözleşmesi
  lib/
    api.ts                    POST API istemcisi, önbellek ve oturum yönetimi
    analytics.ts              Dönem katkısı, çoklu kurum bölüştürme ve tarihsel USD hesabı
    format.ts                 Para, yüzde, tarih ve CSV kaçış yardımcıları
  components/                 Modüler React bileşenleri (Grafikler, Sekmeler, Modallar)
public/assets/                Yerel PWA ikonları ve erken tema betiği
portfolioHistory.gs           Apps Script web app'i + 15 dk snapshot tetikleyicisi + tablo onarımı
.github/workflows/deploy.yml  GitHub Pages otomatik derleme ve yayınlama akışı
```

## Kurulum & Güncelleme

### 1. Apps Script (`portfolioHistory.gs`)

1. Google E-tablonuzu açın: **Uzantılar → Apps Script**.
2. `portfolioHistory.gs` içeriğini yapıştırıp kaydedin.
3. E-tabloyu yenileyin ve üst menüden **Portföy → Tablo Formüllerini Onar** seçeneğini bir kez çalıştırın:
   - `İşlemler` sayfasındaki boş `H` formüllerini temizler (yeni işlemlerin 101. satıra yazılmasını önler).
   - `Yatırım Fonları`, `Döviz & Altın & Nakit` ve `Dashboard` formüllerini `Satış` / `Nakit Çıkışı` düşecek ve `Silinme` dolu satırları yok sayacak şekilde günceller.
   - `Tarihçe` `C1` kolonunu `USD/TRY` olarak etiketler.
4. **Dağıt → Dağıtımları yönet → Düzenle → Yeni sürüm** diyerek Web App'i güncelleyin.

### 2. Ön yüz (Yerel Geliştirme ve Test)

```bash
npm install
npm run dev         # http://localhost:5173
npm test            # TypeScript + backend testleri + frontend testleri + güvenlik kontrolleri
npm run build       # dist/ içine üretim PWA derlemesi
npm run preview     # dist/ önizleme (http://localhost:4173)
```

### 3. GitHub Pages Yayınlama

Depo ayarlarından **Settings → Pages → Source: GitHub Actions** seçtiğinizde `main` dalına her push'ta `.github/workflows/deploy.yml` otomatik olarak testleri çalıştırır, `dist/` çıktısını üretir ve yayınlar. (İsteğe bağlı olarak `npm run build` sonrası `dist/` içeriğini de manuel yükleyebilirsiniz.)

> **Güvenlik Notu:** Depoyu GitHub'da herkese açık (`public`) tutuyorsanız kişisel verilerinizi içeren `portfolio.xlsx` dosyasını commit etmeyin (`.gitignore` veya yerel yedekte tutun).
