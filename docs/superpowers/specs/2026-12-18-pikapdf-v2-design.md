# PikaPDF v2 — Tasarım

Tarih: 2026-12-18
Durum: Onay bekliyor

## Amaç ve neden

PikaPDF, PDF'leri tamamen yerel olarak (internet yok, hesap yok, limit yok) sıkıştıran bir masaüstü uygulaması. Mevcut sürüm (Electron + Ghostscript, tek dosya) yalnızca geliştiricinin makinesinde çalışıyor. v2'nin amacı **herkese açık dağıtılabilir**, modern–minimal, toplu iş yapabilen bir sürüm.

Kullanıcı: PDF'i e-posta/form yükleme sınırına sığdırmak isteyen sıradan biri. Uygulamayı indirir, dosyaları bırakır, kaydeder. Teknik bilgi gerektirmemeli.

## Hedefler

1. **Her makinede çalışan paket**: macOS (Apple Silicon + Intel) ve Windows x64; Ghostscript bağımlılıklarıyla birlikte gömülü, Homebrew veya ayrı kurulum gerekmez.
2. **Tek isim**: her yerde "PikaPDF" (productName, appId, pencere başlığı, DMG/installer adı, package.json `name`).
3. **Toplu sıkıştırma**: çok dosya / klasör bırakma, kuyruk, paralel iş, dosya başına ilerleme.
4. **Daha iyi sıkıştırma kontrolü**: üç hazır seviye + gelişmiş ayarlar.
5. **Modern, minimal arayüz** (seçilen yön: "A · Açık ve sakin").

## Hedef dışı

- Bulut, hesap, telemetri, otomatik güncelleme (v2'de yok).
- PDF düzenleme, birleştirme, bölme, OCR.
- Linux paketi.
- Sayfa önizlemesi.

## Anti-hedefler (çalışsa bile başarısızlık sayılır)

- Sıkıştırılmış dosyanın orijinalden **büyük** olarak kaydedilmesi.
- Kullanıcı onayı olmadan orijinal dosyanın geri dönüşsüz kaybolması.
- Uygulamanın temiz bir makinede (Homebrew'suz Mac, Ghostscript'siz Windows) sıkıştırmada hata vermesi.
- Herhangi bir verinin ağa gitmesi.

## Kısıtlar

- **Lisans**: Ghostscript AGPL. Karar (benim önerim, kullanıcı herkese açık dağıtımı seçti): PikaPDF **AGPL-3.0** lisanslı ve açık kaynak olacak. `package.json` lisansı, `LICENSE` dosyası, uygulama içi "Hakkında" bölümünde Ghostscript/AGPL bildirimi ve kaynak bağlantısı.
- **macOS imzalama (kullanıcı kararı)**: Kullanıcı Apple Developer hesabı açacak; herkese açık macOS sürümü **imzalı ve notarize** çıkar. electron-builder yapılandırması ortam değişkenleriyle (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`, `CSC_LINK`, `CSC_KEY_PASSWORD`) imza + notarization yapar; `hardenedRuntime: true`, gömülü `gs` ayrıca imzalanır (`binaries`/`signIgnore` ayarı), gerekirse entitlements. Hesap onaylanana kadar geliştirme derlemeleri imzasız çalışmaya devam eder; notarization uçtan uca **hesap gelince test edilir** ve sürüm öncesi kabul kriteridir (`spctl -a -vv` ve `xcrun stapler validate` geçmeli; gömülü `gs` hardened runtime altında çalışmalı).
- **Windows imzalama**: v2'de sertifika yok; SmartScreen uyarısı kabul ediliyor (yapılandırma `CSC_LINK` gelirse imzalar).
- **Kaynak kodu ve CI (benim kararım, kullanıcı itiraz etmedi)**: Klasörde `git init` yapılır, iş adım adım commit'lenir. Kod herkese açık bir GitHub deposuna konacak (depoyu kullanıcı açar). GitHub Actions iş akışı hazırlanır: macOS arm64 + x64 ve Windows x64 için Ghostscript hazırlama, paketleme ve temiz makinede gerçek PDF sıkıştırma testi. Depo açılana kadar Windows ve Intel Mac doğrulanmamış sayılır ve böyle raporlanır. Herkese açık sürüm, AGPL gereği kaynak bağlantısı (depo adresi) olmadan çıkmaz.
- Mevcut yığın korunur: Electron (33+), electron-builder, düz HTML/CSS/JS renderer (framework yok), `contextIsolation` + `sandbox` açık.
- Derleme makinesi: Apple Silicon Mac, Xcode kurulu, Homebrew var.

## Yaklaşımlar (Ghostscript gömme)

| | Yaklaşım | Artı | Eksi |
|---|---|---|---|
| **A (seçildi)** | Ghostscript'i kaynaktan derle: macOS arm64 + x86_64, gömülü kaynaklar (ROM fs / `COMPILE_INITS`), Ghostscript'in kendi third-party kütüphaneleriyle; Windows'ta resmi `gswin64c.exe` + `gsdll64.dll` | En hızlı, tamamen kendine yeterli | Tekrarlanabilir bir derleme script'i gerekir |
| B | Ghostscript WebAssembly | Tek dosya, paketleme kolay | 2–3× yavaş, büyük PDF'te bellek sınırı; toplu işte hissedilir |
| C | Homebrew `gs` + dylib'leri relink | Hızlı yama | Kırılgan, bu makinede Intel üretilemez |

Kullanıcı A'yı seçti: toplu sıkıştırmada hız önemli.

## Kararlaştırılanlar

### Paketleme / Ghostscript

- `scripts/build-ghostscript.sh`: belirli bir Ghostscript sürümünü (en güncel kararlı 10.x; sürüm ve SHA256 script'te sabit) indirir, macOS için arm64 ve x86_64 olarak ayrı derler (`-arch x86_64` çapraz derleme), X11/cups/dbus vb. kapalı. Çıktılar `ghostscript/darwin-arm64/gs` ve `ghostscript/darwin-x64/gs`.
- Kabul kriteri: `otool -L` çıktısında yalnızca `/usr/lib` ve `/System` yolları; Homebrew'suz ortamda (`PATH` ve `DYLD_*` temiz, `/opt/homebrew` görünmez kabul) gerçek bir PDF'i `pdfwrite` ile sıkıştırabilmeli; `lipo -info` doğru mimariyi göstermeli.
- `scripts/fetch-ghostscript-win.sh` (veya README talimatı): resmi Windows sürümünden `gswin64c.exe` + `gsdll64.dll` (+ gerekiyorsa `lib/`) `ghostscript/win32-x64/` altına. Kabul: kurulu Ghostscript olmayan Windows'ta çalışması (CI veya VM'de doğrulanır; doğrulanamazsa açıkça raporlanır).
- Ghostscript binary'leri repoya girmez (`.gitignore`), script ile üretilir. `ghostscript/README.md` güncellenir.
- electron-builder: mac hedefleri `dmg` için `arm64` ve `x64` ayrı (her biri kendi `gs`'ini taşır; yanlış mimarinin binary'si pakete girmez). Windows: `nsis` x64.
- `fileAssociations` ile `.pdf` (Birlikte aç) + macOS `open-file` olayı ve Windows'ta argv'den dosya alma; tek instance kilidi (`requestSingleInstanceLock`) — ikinci açılış dosyaları mevcut pencereye ekler.

### Sıkıştırma motoru (main process)

- Seviyeler gelişmiş ayarların hazır karşılıklarıdır:
  - **Hafif** → görseller 300 dpi
  - **Dengeli** (varsayılan) → 150 dpi
  - **Güçlü** → 72 dpi
  Ghostscript argümanları açıkça verilir (renk/gri/mono görseller için `Downsample*`, `*Resolution`, `*DownsampleType=/Bicubic`), yalnızca `PDFSETTINGS`'e bırakılmaz.
- Gelişmiş ayarlar: görsel çözünürlüğü (72 / 150 / 300; özel değer gerekmez), **gri tonlamaya çevir**, **metadata temizle** (Title/Author/Subject/Keywords/Creator boşaltılır, XMP metadata atılır; Producer da pdfmark ile boşaltılmaya çalışılır, Ghostscript kendi değerini yazmakta ısrar ederse o tek alan "Ghostscript" kalır — ek araç eklenmez. Benim kararım).
- Seviye seçimi gelişmiş ayardaki dpi'yi değiştirir; dpi'yi elle değiştirmek seviye göstergesini "Özel" yapar (segmentte hiçbiri seçili görünmez).
- **Kuyruk**: eşzamanlı iş sayısı = `min(3, max(1, cpu sayısı − 1))`. Her iş kendi geçici klasöründe.
- **İlerleme**: `-dQUIET` kullanılmaz; Ghostscript stdout'undaki "Processing pages 1 through N" ve "Page K" satırları parse edilip `{id, page, total}` olarak renderer'a gönderilir. Toplam bilinmiyorsa belirsiz ilerleme çubuğu.
- **İptal**: satırdan çıkarılan veya yeniden başlatılan işin `gs` süreci öldürülür, geçici dosyası silinir.
- **Büyük çıkma kuralı**: çıktı ≥ orijinal ise sonuç atılır, satır "Zaten optimize" durumuna geçer, kaydetmede orijinal kopyalanmaz/üzerine yazılmaz (bu dosya atlanır ve özet mesajda belirtilir).
- Şifreli / bozuk PDF: satır "Hata" durumuna geçer, kısa okunur mesaj (ör. "Şifreli PDF desteklenmiyor"), ayrıntı satır menüsünde "Ayrıntıyı kopyala".
- Uygulama kapanırken tüm `gs` süreçleri sonlandırılır ve geçici klasörler silinir.
- IPC yüzeyi dosya yollarını doğrular: renderer yalnızca main'in kendi verdiği iş id'leri ile işlem yapar; keyfi yol yazma/silme yok.

### Arayüz (seçilen yön A)

```
┌──────────────────────────────────────────┐
│ PikaPDF              3 dosya · −68%      │
│ ┌╌╌╌╌ PDF'leri bırak veya seç ╌╌╌╌┐      │
│ ┌──────────────────────────────────┐     │
│ │ Sözleşme.pdf  12,4→3,1 MB  −75% ⋯│     │
│ │ Sunum.pdf      ▓▓▓▓░░ sayfa 8/14 │     │
│ │ Fatura.pdf     sırada            │     │
│ └──────────────────────────────────┘     │
│ [Hafif|Dengeli|Güçlü]  ⚙︎  [Tümünü kaydet]│
└──────────────────────────────────────────┘
```

- Görsel dil: sıcak gri (stone) tonlar, tek vurgu rengi sarı (`#eab308` civarı), koyu birincil buton, 10–12 px köşe yarıçapı, sistem fontu. Mevcut mor tema tamamen kalkar. Onaylanan taslak: [2026-12-18-pikapdf-v2-mockup.html](2026-12-18-pikapdf-v2-mockup.html) (A kartı; bir parça HTML, sınıfları `pkA` altında).
- Boş durum: pencerenin çoğunu kaplayan bırakma alanı + kısa slogan. Dosya eklenince bırakma alanı ince bir şeride küçülür, liste görünür.
- Klasör bırakılırsa içindeki PDF'ler (alt klasörler dahil, makul bir üst sınırla, ör. 500) eklenir; PDF olmayanlar sessizce atlanır, atlanan sayısı durum satırında belirtilir. Aynı dosya iki kez eklenmez.
- Dosyalar eklendiği anda mevcut ayarlarla otomatik sıkıştırılmaya başlar (ayrı "Sıkıştır" butonu yok).
- Seviye veya gelişmiş ayar değişince listedeki henüz kaydedilmemiş dosyalar yeni ayarla yeniden sıkıştırılır (devam eden işler iptal edilip baştan başlar); kaydedilmiş satırlara dokunulmaz.
- Satır durumları: sırada → sayfa K/N ilerleme → tamam (`önce → sonra`, `−%`) / zaten optimize / hata. Kaydedilen satırda küçük "Kaydedildi" işareti.
- Başlık sağında özet: dosya sayısı ve toplam kazanç.
- Satır ⋯ menüsü: Farklı kaydet…, Finder'da/Gezgin'de göster (kaydedildiyse), Listeden çıkar. Liste altında "Listeyi temizle".
- ⚙︎ açılır panel: Görsel çözünürlüğü, Gri tonlama, Metadata temizle, **Kaydetme yeri**: (•) Orijinalin yanına `ad-pikapdf.pdf` / ( ) Bir klasöre… / ( ) Orijinallerin yerine yaz (açıklama: "Orijinaller Çöp Kutusu'na taşınır").
- **Tümünü kaydet**: tamamlanmış ve kaydedilmemiş tüm dosyaları seçili yere kaydeder. Ad çakışmasında `ad-pikapdf 2.pdf` gibi numaralandırır, asla mevcut bir dosyanın üzerine yazmaz (orijinallerin yerine yazma modu hariç). Orijinallerin yerine yazma: ilk kullanımda bir kez onay diyaloğu; orijinal `shell.trashItem` ile Çöp Kutusu'na, yeni dosya aynı ada.
- Ayarlar (seviye, gelişmiş seçenekler, kaydetme yeri, seçilen klasör) `app.getPath('userData')` altında JSON olarak saklanır.
- Dil: Türkçe + İngilizce, `app.getLocale()`'a göre (tr* → Türkçe, aksi İngilizce). Metinler tek bir sözlük dosyasında.
- Koyu mod: `prefers-color-scheme` ile otomatik, aynı palette koyu karşılıklar.
- Klavye: Cmd/Ctrl+O dosya seç, Cmd/Ctrl+S tümünü kaydet, Backspace/Delete seçili satırı çıkar. Odak görünür, bırakma alanı klavyeyle erişilebilir.
- Pencere: varsayılan ~560×620, yeniden boyutlandırılabilir, min ~460×480.
- "Hakkında": sürüm, AGPL bildirimi, Ghostscript sürümü ve kaynak kodu bağlantısı (bağlantı adresi yapılandırmada; repo adresi henüz yok).

### İsim

`package.json` `name: "pikapdf"`, `productName: "PikaPDF"`, `appId: "app.pikapdf"` (geçici; alan adı netleşince değişebilir), sürüm `2.0.0`.

## Builder'a bırakılanlar

- Ghostscript'in tam sürüm numarası ve configure bayrakları (kabul kriterlerini sağlamak şartıyla).
- Renderer kod organizasyonu (modüller, durum yönetimi) — framework eklenmeden.
- Uygulama simgesi: v2'de basit bir yer tutucu simge (sarı, "P" harfi) yeterli; gerçek simge sonra.
- Test stratejisi: argüman üretimi, ilerleme parse'ı, ad çakışması ve "büyük çıkma" kuralı birim testleriyle; uçtan uca en az bir gerçek PDF ile gs çalıştırma testi.
