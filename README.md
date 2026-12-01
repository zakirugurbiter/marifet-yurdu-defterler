# Marifet Yurdu Defterler

Özel Marifet Erzurum Yükseköğrenim Erkek Öğrenci Yurdu için Android uygulaması:
öğrenci listesi, yoklama, kurum gün sonu raporu, öğrenci kayıt defteri, nöbet defteri,
kahvaltı / akşam yemeği menüsü ve boş formlar (disiplin, ziyaretçi, denetim). Bütün
defterler tek dokunuşla PDF olarak alınıp yazdırılabilir.

## Telefona kurma

1. Bu sayfanın sağındaki **Releases** bölümünden en son sürümün `.apk` dosyasını telefonda indirin.
2. Dosyayı açın. Android "bilinmeyen uygulamalar" izni isterse, indirdiğiniz tarayıcıya izin verin.
3. Uygulama açılınca **Ayarlar → Yedekten geri yükle** ile yedek dosyanızı seçin.

Güncelleme çıktığında uygulama bildirim gösterir; bildirime ya da uygulamadaki
"İndir ve kur" düğmesine dokunup yeni APK'yı kurmanız yeterlidir. Veriler silinmez.

## Bilgisayarda kullanma

https://zakirugurbiter.github.io/marifet-yurdu-defterler/ adresini Chrome ya da Edge ile açın.
Adres çubuğundaki "Uygulamayı yükle" simgesiyle (ya da Ayarlar → Bilgisayara kur) masaüstüne kurabilirsiniz.
Ayarlar → GitHub'a otomatik yedek bölümünden aynı anahtarla bağlanınca telefonla aynı verileri kullanır.

## Veriler nerede?

* Veriler telefonda tutulur ve her değişiklikte otomatik kaydedilir.
* Ayarlar → **GitHub'a otomatik yedek** bölümünden bağlanılırsa veriler ayrıca sizin **gizli (private)**
  GitHub deponuza (`marifet-veri.json`) otomatik yedeklenir. Herkese açık depoya bağlanmayı uygulama reddeder.
* Ayrıca `Belgeler/MarifetYurdu/otomatik-yedek.json` dosyasına otomatik yedek alınır.
* **Bu depoda hiçbir öğrenci bilgisi yoktur.**

## Yeni sürüm çıkarmak

`package.json` içindeki `version` değerini artırıp (`1.0.0` → `1.0.1`) `main` dalına
gönderin. GitHub Actions APK'yı derler ve yeni bir Release açar.

APK imzası için deponun **Settings → Secrets and variables → Actions** bölümünde iki sır gerekir:

* `ANDROID_KEYSTORE_BASE64` – imza anahtarının base64 hali
* `ANDROID_KEYSTORE_PASSWORD` – imza anahtarının şifresi

İmza anahtarını kaybetmeyin: farklı anahtarla imzalanmış APK eski sürümün üzerine kurulamaz.
