# Portföy Yönetimi

Google Sheets + Google Apps Script tabanlı kişisel portföy takip uygulaması. Ön yüz statik HTML/PWA olarak GitHub Pages'te yayınlanır; veriler kullanıcının Google E-Tablosunda kalır.

## Mimari

```
index.html              Uygulama kabuğu (login, sekmeler, modallar)
assets/app.js           Tüm ön yüz mantığı ve API istemcisi
assets/init.js          Erken tema + service worker kaydı
assets/tailwind.css     Derlenmiş Tailwind çıktısı (CDN yok)
assets/chart.umd.js     Sabitlenmiş Chart.js kopyası (CDN yok)
sw.js                   PWA service worker (uygulama kabuğu önbelleği)
manifest.json           PWA manifesti (yerel ikonlar)
portfolioHistory.gs     Apps Script web app'i + snapshot tetikleyicisi
```

### Google Sheets sekmeleri

| Sekme | Görev |
|---|---|
| `Dashboard` | Toplam değer, varlık dağılımı, hedef oranlar, saklama özeti |
| `Yatırım Fonları` | Fon lot, maliyet, fiyat, piyasa değeri |
| `Döviz & Altın & Nakit` | Döviz, altın ve nakit blokları |
| `İşlemler` | A–J: tarih, sınıf, kod, ad, tür, miktar, birim fiyat, toplam, kurum, not |
| `Piyasa Verileri` | USD/EUR/GBP kurları (formül veya statik değer) |
| `Tarihçe` | A–J: tarih, toplam, boş, altın, fon, döviz, nakit, net akış, organik getiri, fon haritası |

### İşlemler sayfasına otomatik eklenen denetim kolonları

Backend ilk çalıştığında `İşlemler` sayfasında uygun boş üçlü kolonu bulur ve şu başlıkları ekler:

- `İşlem ID` — istemci tarafından üretilen tekilleştirme kimliği
- `Oluşturulma` — kaydın gerçek oluşturulma zamanı (nakit akışı hesabında kullanılır)
- `Silinme` — yumuşak silme zamanı (dolu ise kayıt API'de görünmez)

Mevcut A–J kolonları değişmez. Başka verilerin üzerine yazılmaz; uygun boş kolon yoksa yeni kolon eklenir.

Ayrıca ilk yazma işleminde `İşlem Günlüğü` adlı denetim sekmesi oluşturulur (zaman, eylem, kullanıcı, detay).

## Kurulum

### 1. Apps Script

1. E-tabloyu açın: **Uzantılar → Apps Script**.
2. `portfolioHistory.gs` içeriğini editöre yapıştırın (mevcut kodu yedekleyin).
3. **Proje Ayarları → Komut dosyası özellikleri** altında `PF_API_TOKEN` anahtarını en az 16 karakterlik rastgele bir şifreyle tanımlayın.
   - Alternatif: `setupScriptProperties()` fonksiyonunu bir kez çalıştırın.
4. **Dağıt → Yeni dağıtım → Web uygulaması**:
   - Çalıştır: **Ben (kullanıcı)**
   - Erişim: GitHub Pages gibi farklı bir alan adından kullanacaksanız **Herkes** seçilmelidir. "Yalnızca ben" seçeneği Google oturumu/CORS nedeniyle statik ön yüzden çalışmaz.
   - Bu durumda tek kapı API şifresidir: en az 16 karakterlik, tahmin edilemeyen bir şifre kullanın ve sızma şüphesinde hemen değiştirin.
5. Dağıtım URL'sini (`https://script.google.com/macros/s/.../exec`) kaydedin.
6. Tetikleyiciyi kurmak için editörde `installTriggers()` fonksiyonunu bir kez çalıştırın. Bu, `portfolioHistory` fonksiyonunu 15 dakikada bir çalıştırır (kurlar taze kalır). `Tarihçe`'ye günde 8-12 kayıt yazılır: hafta içi her 2 saatlik dilimde en az bir kayıt, anlamlı değişimde en fazla 4 ek kayıt; hafta sonu 1, gece 00:00-08:00 arası 0.
7. E-tabloyu yenileyin; **Portföy** menüsünden kurları elle güncelleyebilirsiniz.

> Not: `appsscript.json` yalnızca saat dilimi, çalışma zamanı ve OAuth kapsamlarını tanımlar. Web uygulaması erişim ayarını değiştirmez.

### 2. Ön yüz

```bash
npm install
npm run build       # ikonlar + Tailwind + Chart.js kopyası
npm run serve       # http://localhost:4173
```

GitHub Pages'e yüklerken depo kökünü yayınlayın. `index.html`, `assets/`, `sw.js`, `manifest.json` birlikte bulunmalıdır.

### 3. Giriş

1. Uygulama URL'sini ve API şifresini girin.
2. Varsayılan olarak şifre yalnızca sekme oturumunda tutulur. Kişisel cihazınızda "Bu cihazda hatırla" seçeneğini işaretleyebilirsiniz.
3. Ayarlar menüsünden bağlantıyı kesebilir veya yerel önbelleği temizleyebilirsiniz.

## API sözleşmesi

Tüm çağrılar `POST` ve `Content-Type: text/plain;charset=utf-8` gövdesiyle yapılır (CORS preflight yok).

```json
{ "token": "...", "action": "get" }
{ "token": "...", "action": "add", "clientId": "uuid", "payload": { ... } }
{ "token": "...", "action": "delete", "rowNum": 42 }
```

Başarılı yanıt:

```json
{ "ok": true, "totalValue": 0, "...": "..." }
```

Hata yanıtı:

```json
{ "ok": false, "error": "INVALID_QTY", "code": "INVALID_QTY", "message": "..." }
```

- GET istekleri tamamen reddedilir; API şifresi yalnızca POST gövdesinde kabul edilir.
- `clientId` tekilleştirme sağlar; aynı kimlikle gelen tekrar istek ikinci kez yazılmaz.
- Silme yumuşaktır; satır fiziksel olarak silinmez, `Silinme` kolonuna zaman yazılır.

## Veri doğruluğu notları

- **Nakit akışı:** Snapshot, `Oluşturulma` zamanı penceresini kullanır. Aynı gün snapshot sonrası girilen nakit hareketi kaçmaz. Eski kayıtlarda oluşturulma zamanı yoksa değer tarihi gün sonu kabul edilir.
- **Formüller:** `Piyasa Verileri` sayfasındaki hücrelerde formül varsa canlı kur yazılmaz; yalnızca formülsüz statik hücreler güncellenir.
- **Maliyet:** İşlem geçmişinde maliyet yoksa uydurma ortalama maliyet kullanılmaz; kâr/zarar "bilinmiyor" kalır.
- **Tarihçe:** 400 satır sınırı kaldırıldı. Snapshot sıklığı günde 8-12 kayıtla sınırlıdır (hafta sonu 1, gece 0); eski kayıtlar günlük, iki yıldan eskiler haftalık toplanır ve akış toplamları korunur.
- **Katkı analizi:** Günlük/haftalık/aylık görünümde alım/satım tutarları performanstan arındırılır; yeni alınan varlık "kâr" gibi görünmez.

## Güvenlik

- API şifresi URL'ye yazılmaz; tüm istekler POST gövdesindedir.
- Şifre varsayılan olarak `sessionStorage`'da tutulur. "Hatırla" seçilirse `localStorage`'a yazılır.
- Eski sürümden kalan `localStorage` şifresi ilk açılışta oturum belleğine taşınır ve `localStorage`'dan silinir.
- Tüm dinamik HTML değerleri kaçırılır; satır içi olay işleyicileri kaldırılmıştır. CSP `script-src 'self'` ile sınırlıdır.
- Backend girişleri sınıf/tür/miktar/tarih açısından doğrular, formül enjeksiyonunu temizler ve sabit zamanlı token karşılaştırması yapar.
- Token sızıntısı şüphesinde `PF_API_TOKEN` değerini değiştirin ve tüm cihazlarda yeniden giriş yapın.

## Dağıtım kontrol listesi

1. `npm run build` ve `npm test` çalıştırın.
2. Yeni dağıtımda `sw.js` içindeki `ASSET_VERSION` değerini ve `index.html` içindeki tüm `?v=` sorgularını aynı sürüme getirin.
3. **Önce ön yüzü** GitHub Pages'e yayınlayın; yeni ön yüz tüm çağrıları POST ile yapar.
4. **Sonra** Apps Script kodunu güncelleyip **yeni sürüm** olarak dağıtın. Eski ön yüz GET kullanıyorsa yeni backend bu istekleri reddeder.
5. Uygulamayı açıp verileri bir kez yenileyin; `İşlemler` sayfasında `İşlem ID`, `Oluşturulma`, `Silinme` başlıklarının oluştuğunu doğrulayın.
6. İlk işlemden sonra `İşlem Günlüğü` sekmesinin oluştuğunu kontrol edin.

Service worker eski kabuğu önbellekte tuttuğu için sürüm artırılmazsa güncelleme gecikebilir.

## Geliştirme komutları

```bash
npm run build       # ikon + CSS + Chart.js
npm run check       # sözdizimi ve statik güvenlik kontrolleri
npm test            # backend birim testleri + statik kontroller
npm run serve       # yerel önizleme
```

## Bilinen sınırlamalar

- Kimlik doğrulama tek bir API şifresine dayanır; kullanıcı bazlı yetkilendirme yoktur.
- Google Sheets formülleri ve sayfa düzeni bu deponun dışında yönetilir.
- `İşlemler` sayfasındaki yumuşak silme, satırı fiziksel olarak kaldırmaz. Tamamen temizlemek isterseniz `Silinme` dolu satırları elle silebilirsiniz.
- Organik getiri, harici nakit akışlarından arındırılmış **tutarsal** kâr/zarardır; yüzde bazlı gerçek TWR eğrisi ayrı bir geliştirmedir.
