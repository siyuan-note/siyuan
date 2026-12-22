<p align="center">
<img alt="SiYuan" src="https://b3log.org/images/brand/siyuan-128.png">
<br>
<em>Düşünceden içgörüye, ajanlarla birlikte</em>
<br><br>
<a title="Derleme Durumu" target="_blank" href="https://github.com/siyuan-note/siyuan/actions/workflows/cd.yml"><img src="https://img.shields.io/github/actions/workflow/status/siyuan-note/siyuan/cd.yml?style=flat-square"></a>
<a title="Sürümler" target="_blank" href="https://github.com/siyuan-note/siyuan/releases"><img src="https://img.shields.io/github/release/siyuan-note/siyuan.svg?style=flat-square&color=9CF"></a>
<a title="İndirme Sayısı" target="_blank" href="https://github.com/siyuan-note/siyuan/releases"><img src="https://img.shields.io/github/downloads/siyuan-note/siyuan/total.svg?style=flat-square&color=blueviolet"></a>
<br>
<a title="Docker Çekimleri" target="_blank" href="https://hub.docker.com/r/b3log/siyuan"><img src="https://img.shields.io/docker/pulls/b3log/siyuan.svg?style=flat-square&color=green"></a>
<a title="Docker Görüntü Boyutu" target="_blank" href="https://hub.docker.com/r/b3log/siyuan"><img src="https://img.shields.io/docker/image-size/b3log/siyuan.svg?style=flat-square&color=ff96b4"></a>
<a title="Görüntülenme Sayısı" target="_blank" href="https://github.com/siyuan-note/siyuan"><img src="https://hits.b3log.org/siyuan-note/siyuan.svg"></a>
<br>
<a title="AGPLv3" target="_blank" href="https://www.gnu.org/licenses/agpl-3.0.txt"><img src="https://img.shields.io/badge/license-AGPLv3-orange.svg?style=flat-square"></a>
<a title="Kod Boyutu" target="_blank" href="https://github.com/siyuan-note/siyuan"><img src="https://img.shields.io/github/languages/code-size/siyuan-note/siyuan.svg?style=flat-square&color=yellow"></a>
<a title="GitHub Pull İstekleri" target="_blank" href="https://github.com/siyuan-note/siyuan/pulls"><img src="https://img.shields.io/github/issues-pr-closed/siyuan-note/siyuan.svg?style=flat-square&color=FF9966"></a>
<br>
<a title="GitHub Commit'leri" target="_blank" href="https://github.com/siyuan-note/siyuan/commits/master"><img src="https://img.shields.io/github/commit-activity/m/siyuan-note/siyuan.svg?style=flat-square"></a>
<a title="Son Commit" target="_blank" href="https://github.com/siyuan-note/siyuan/commits/master"><img src="https://img.shields.io/github/last-commit/siyuan-note/siyuan.svg?style=flat-square&color=FF9900"></a>
<br><br>
<a title="X" target="_blank" href="https://x.com/siyuan_note"><img alt="X Takip" src="https://img.shields.io/badge/%40siyuan__note-000000?logo=x&style=flat-square"></a>
<a title="YouTube" target="_blank" href="https://www.youtube.com/channel/UCAWYVSVjuRFdebBjAUrfnkw"><img alt="SiYuan YouTube" src="https://img.shields.io/badge/YouTube-FF0000?logo=youtube&logoColor=white&style=flat-square"></a>
<br><br>
<a href="https://trendshift.io/repositories/3949" target="_blank"><img src="https://trendshift.io/api/badge/repositories/3949" alt="siyuan-note%2Fsiyuan | Trendshift" style="width: 250px; height: 55px;" width="250" height="55"/></a>
</p>

<p align="center">
<a href="README.md">English</a>
| <a href="README.zh-CN.md">中文</a>
| <a href="README.ja.md">日本語</a>
| <b>Türkçe</b>
| <a href="README.pt-BR.md">Português</a>
| <a href="README.vi.md">Tiếng Việt</a>
| <a href="README.ar.md">العربية</a>
</p>

---

## İçindekiler

- [💡 Giriş](#-giriş)
- [🔮 Özellikler](#-özellikler)
- [🏗️ Mimari ve Ekosistem](#-mimari-ve-ekosistem)
- [🗺️ Yol Haritası](#️-yol-haritası)
- [🚀 İndirme ve Kurulum](#-indirme-ve-kurulum)
  - [Uygulama Mağazası](#uygulama-mağazası)
  - [Kurulum Paketi](#kurulum-paketi)
  - [Paket Yöneticisi](#paket-yöneticisi)
  - [Docker Barındırma](#docker-barındırma)
  - [Kubernetes Barındırma](#kubernetes-barındırma)
  - [Unraid Barındırma](#unraid-barındırma)
  - [TrueNAS Barındırma](#truenas-barındırma)
  - [Test Kanalları](#test-kanalları)
- [⌨️ Komut Satırı Arayüzü](#-komut-satırı-arayüzü)
- [🏘️ Topluluk](#️-topluluk)
- [🛠️ Geliştirme Rehberi](#️-geliştirme-rehberi)
- [❓ SSS (Sıkça Sorulan Sorular)](#-sss-sıkça-sorulan-sorular)
  - [SiYuan verileri nasıl saklar?](#siyuan-verileri-nasıl-saklar)
  - [Üçüncü taraf senkronizasyon diskiyle veri senkronizasyonu destekleniyor mu?](#üçüncü-taraf-senkronizasyon-diskiyle-veri-senkronizasyonu-destekleniyor-mu)
  - [SiYuan açık kaynak mı?](#siyuan-açık-kaynak-mı)
  - [Yeni bir sürüme nasıl yükseltilir?](#yeni-bir-sürüme-nasıl-yükseltilir)
  - [Bazı bloklar (örneğin liste öğelerindeki paragraflar) blok simgesini bulamıyorsa ne yapmalıyım?](#bazı-bloklar-örneğin-liste-öğelerindeki-paragraflar-blok-simgesini-bulamıyorsa-ne-yapmalıyım)
  - [Veri deposu anahtarı (data repo key) kaybolursa ne yapmalıyım?](#veri-deposu-anahtarı-data-repo-key-kaybolursa-ne-yapmalıyım)
  - [Ücretli mi?](#ücretli-mi)
- [🙏 Teşekkür](#-teşekkür)
  - [Katkıda Bulunanlar](#katkıda-bulunanlar)

---

## 💡 Giriş

SiYuan, gizliliği ön planda tutan kişisel bir bilgi yönetim sistemidir.  
Blok düzeyinde referansları ve Markdown WYSIWYG düzenlemeyi destekler.

![Masaüstünde ve telefonda SiYuan ile haftalık okuma planı](https://b3log.org/siyuan/static/feature0.png)

![Yazarları kitaplarıyla ilişkilendiren veritabanı ve kitap kapaklarının kart görünümü](https://b3log.org/siyuan/static/feature2-5.png)

Daha fazla bilgi için [çevrimiçi kullanıcı rehberini](https://siyuan-en.b3log.org/) inceleyebilir veya [SiYuan İngilizce Tartışma Forumu](https://liuyun.io)’na katılabilirsin.

## 🔮 Özellikler

Çoğu özellik tamamen ücretsizdir ve ticari kullanım için de geçerlidir.

- İçerik Bloğu
  - Blok düzeyinde referans ve çift yönlü bağlantılar
  - Özel nitelikler
  - Gömülü SQL sorgusu
  - `siyuan://` protokolü
- Editör
  - Blok tabanlı yapı
  - Markdown WYSIWYG düzenleme
  - Liste taslağı görünümü
  - Blok yakınlaştırma (zoom-in)
  - Milyon kelimelik büyük belge düzenleme
  - Matematiksel formüller, grafikler, akış diyagramları, Gantt diyagramları, zaman diyagramları, notalar vb.
  - Web kırpma (web clipping)
  - PDF açıklama bağlantısı
- Dışa Aktarım
  - Blok referansı ve gömme desteği
  - Varlıklarıyla birlikte standart Markdown çıktısı
  - PDF, Word ve HTML olarak dışa aktarma
  - WeChat MP, Zhihu ve Yuque’a kopyalama
- Veritabanı
  - Tablo görünümü
- Aralıklı Tekrar (Flashcard)
- OpenAI API ile yapay zekâ yazma ve Soru-Cevap sohbeti
- Tesseract OCR
- Çok sekmeli görünüm, sürükle-bırak ile ekran bölme
- Şablon parçacıkları
- JavaScript/CSS kod parçacıkları
- Android / iOS / HarmonyOS uygulamaları
- Docker dağıtımı
- [API](https://github.com/siyuan-note/siyuan/blob/master/docs/API.md)
- Topluluk pazaryeri

Bazı özellikler yalnızca ücretli üyeler için geçerlidir. Detaylar için [Fiyatlandırma](https://b3log.org/siyuan/en/pricing.html) sayfasına göz atabilirsin.

## 🏗️ Mimari ve Ekosistem

![SiYuan Arch](screenshots/SiYuan_Arch.svg "SiYuan Arch")

| Proje                                                    | Açıklama              | Çatallama (Forks)                                                              | Yıldız (Stars)                                                                     |
|----------------------------------------------------------|-----------------------|--------------------------------------------------------------------------------|------------------------------------------------------------------------------------|
| [lute](https://github.com/88250/lute)                    | Editör motoru         | ![GitHub forks](https://img.shields.io/github/forks/88250/lute)                | ![GitHub Repo stars](https://img.shields.io/github/stars/88250/lute)               |
| [chrome](https://github.com/siyuan-note/siyuan-chrome)   | Chrome/Edge eklentisi | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/siyuan-chrome) | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/siyuan-chrome) |
| [bazaar](https://github.com/siyuan-note/bazaar)          | Topluluk pazaryeri    | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/bazaar)        | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/bazaar)       |
| [dejavu](https://github.com/siyuan-note/dejavu)          | Veri deposu (repo)    | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/dejavu)        | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/dejavu)       |
| [petal](https://github.com/siyuan-note/petal)            | Eklenti API’si        | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/petal)         | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/petal)        |
| [android](https://github.com/siyuan-note/siyuan-android) | Android uygulaması    | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/siyuan-android)| ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/siyuan-android)|
| [ios](https://github.com/siyuan-note/siyuan-ios)         | iOS uygulaması        | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/siyuan-ios)    | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/siyuan-ios)   |
| [harmony](https://github.com/siyuan-note/siyuan-harmony) | HarmonyOS uygulaması  | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/siyuan-harmony)| ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/siyuan-harmony)|
| [riff](https://github.com/siyuan-note/riff)              | Aralıklı tekrar motoru| ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/riff)          | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/riff)         |

## 🗺️ Yol Haritası

- [SiYuan geliştirme planı ve ilerleme durumu](https://github.com/orgs/siyuan-note/projects/1)
- [SiYuan değişiklik günlüğü](CHANGELOG.md)

## 🚀 İndirme ve Kurulum

Masaüstü ve mobil cihazlarda uygulama mağazası üzerinden kurulumu tercih etmen önerilir. Böylece gelecekte tek tıkla sürüm yükseltmesi yapabilirsin.

### Uygulama Mağazası

Mobil:

- [App Store](https://apps.apple.com/us/app/siyuan/id1583226508)
- [Google Play](https://play.google.com/store/apps/details?id=org.b3log.siyuan)
- [F-Droid](https://f-droid.org/packages/org.b3log.siyuan)

Masaüstü:

- [Microsoft Store](https://apps.microsoft.com/detail/9p7hpmxp73k4)

### Kurulum Paketi

- [B3log](https://b3log.org/siyuan/en/download.html)
- [GitHub](https://github.com/siyuan-note/siyuan/releases)

### Paket Yöneticisi

#### `siyuan`

[![Paketleme durumu](https://repology.org/badge/vertical-allrepos/siyuan.svg)](https://repology.org/project/siyuan/versions)

#### `siyuan-note`

[![Paketleme durumu](https://repology.org/badge/vertical-allrepos/siyuan-note.svg)](https://repology.org/project/siyuan-note/versions)

### Docker Barındırma

<details>
<summary>Docker Dağıtımı</summary>

#### Genel Bakış

SiYuan’ı bir sunucuda çalıştırmanın en kolay yolu Docker üzerinden dağıtmaktır.

- Görüntü adı: `b3log/siyuan`
- [Docker Görüntüsü](https://hub.docker.com/r/b3log/siyuan)

#### Dosya Yapısı

Tüm program `/opt/siyuan/` dizini altındadır. Bu dizin, Electron kurulum paketinin `resources` klasör yapısına karşılık gelir:

- **appearance**: simgeler, temalar, diller  
- **guide**: kullanıcı kılavuzu belgeleri  
- **stage**: arayüz ve statik kaynaklar  
- **kernel**: çekirdek program

#### Giriş Noktası (Entrypoint)

Docker görüntüsü oluşturulurken giriş noktası şu şekilde ayarlanır: `ENTRYPOINT ["/opt/siyuan/entrypoint.sh"]` Bu betik (script), konteyner içinde çalışacak kullanıcının `PUID` (Kullanıcı ID) ve `PGID` (Grup ID) değerlerini değiştirmene olanak tanır. Bu, özellikle host dizinleri bağlarken oluşabilecek izin sorunlarını çözmek için önemlidir.

`docker run b3log/siyuan` komutunu çalıştırırken aşağıdaki parametreleri kullanabilirsin:

- `--workspace`: çalışma alanı klasör yolunu belirtir, host üzerinde `-v` parametresiyle bağlanır  
- `--accessAuthCode`: ekran kilidi şifresini belirtir

> **Not:** v3.7.0'ten itibaren `serve` alt komutunu açıkça belirtmen gerekir (ör. `docker run b3log/siyuan serve --workspace=...`). Tüm sunucu seçeneklerini görmek için `docker run --rm b3log/siyuan serve --help` komutunu çalıştır.

Tüm parametreleri görmek için `--help` komutunu kullanabilirsin. Yeni ortam değişkenleriyle bir örnek başlatma komutu aşağıdadır:

Önce `AuthCode` değişkenini kendi güçlü parolanla ayarla (Bash için `export AuthCode='kendi-güçlü-parolan'` kullan; Compose aynı dizindeki `.env` dosyasını da okuyabilir). Değer ayarlanmamışsa veya boşsa örnek hata vererek durur.

```bash
docker run -d \
  -v workspace_dir_host:workspace_dir_container \
  -p 6806:6806 \
  -e PUID=1001 -e PGID=1002 \
  -e SIYUAN_LANG=tr \
  b3log/siyuan \
  serve \
  --workspace=workspace_dir_container \
  --accessAuthCode="${AuthCode:?Set AuthCode}"
```

- `PUID`: Özel kullanıcı kimliği (isteğe bağlı, belirtilmezse varsayılan değer `1000` olarak kullanılır)  
- `PGID`: Özel grup kimliği (isteğe bağlı, belirtilmezse varsayılan değer `1000` olarak kullanılır)  
- `workspace_dir_host`: Ana makinedeki (host) çalışma alanı klasör yolu  
- `workspace_dir_container`: Konteyner içindeki çalışma alanı klasör yolu (`--workspace` parametresiyle belirtilir)  
  - Alternatif olarak, bu yol `SIYUAN_WORKSPACE_PATH` ortam değişkeniyle de ayarlanabilir. Eğer her iki yöntem de kullanılırsa, **komut satırı önceliklidir**.  
- `accessAuthCode`: Ekran kilidi şifresi (**kesinlikle değiştir**, aksi halde herkes verilerine erişebilir)  
  - Alternatif olarak, ekran kilidi şifresi `SIYUAN_ACCESS_AUTH_CODE` ortam değişkeniyle de ayarlanabilir. Yine, hem komut satırı hem ortam değişkeni kullanılırsa, **komut satırı önceliklidir**.  
  - Ekran kilidi şifresini devre dışı bırakmak için şu ortam değişkenini ayarla: `SIYUAN_ACCESS_AUTH_CODE_BYPASS=true`
- OIDC, gerekli Docker erişim kimlik doğrulaması için ekran kilidi şifresinin yerini alabilir. `SIYUAN_OIDC_ENABLED=true`, `SIYUAN_OIDC_PROVIDER` (`custom`, `google`, `microsoft` veya `github`), `SIYUAN_OIDC_CLIENT_ID` ve aşağıdaki sağlayıcıya özgü değerleri ayarlayın. GitHub, OAuth 2.0 kullanıcı API bağdaştırıcısını kullanır; diğer sağlayıcılar OpenID Connect discovery ve ID Token doğrulaması kullanır. Kullanılabilir bir ekran kilidi şifresi yokken geçersiz bir etkin yapılandırma, Docker'ın başlangıcını durdurur
  - `SIYUAN_OIDC_ISSUER_URL`: `custom` ve `microsoft` sağlayıcıları için gereken Issuer URL'si; Microsoft, `https://login.microsoftonline.com/<tenant-id>/v2.0` gibi kiracıya özgü bir issuer kullanmalıdır
  - `SIYUAN_OIDC_CLIENT_SECRET`: OpenID Connect sağlayıcıları için isteğe bağlı istemci sırrı; GitHub OAuth bağdaştırıcısı için gereklidir. Her yetkilendirme kodu akışı PKCE kullanır
  - `SIYUAN_OIDC_SCOPES`: Virgül veya boşlukla ayrılmış kapsamlar; `openid` her zaman dahildir
  - `SIYUAN_OIDC_REDIRECT_URL`: `/api/system/oidc/callback` ile biten genel HTTPS geri çağırma URL'si; uzak tarayıcı erişimi için gereklidir
  - `SIYUAN_OIDC_ALLOW_ALL`: Sağlayıcı tarafından kimliği doğrulanan her kimliğe SiYuan yönetici erişimini açıkça verir
  - `SIYUAN_OIDC_CLAIM_RULES`: allow-all devre dışı bırakıldığında kullanılan talep kuralları JSON dizisi, örneğin `[{"claim":"email","operator":"equals","values":["user@example.com"]},{"claim":"email_verified","operator":"equals","values":["true"]}]`; bir kural içindeki değerler VEYA (OR), kurallar arasında VE (AND) olarak değerlendirilir
  - Yerel mobil uygulamalar sabit geri çağırma URI'si `siyuan:/oidc-callback` kullanır; tam olarak yazıldığı gibi kaydedin. Mobil yapılandırma doğrulaması, kaydetmeden önce bu geri çağırmayı kullanır. Özel sağlayıcılar, Microsoft ve GitHub yalnızca uygulama kayıtları bu geri çağırma URI'sini kabul ediyorsa kullanılabilir. Google, Android istemci türü için bu özel URI'yi kabul etmez; bu nedenle Google girişi tarayıcı ve masaüstü akışlarıyla sınırlıdır  
- `SIYUAN_LANG`: Arayüz dili (isteğe bağlı, Docker'da ayarlanmazsa varsayılan `en`). BCP 47 etiketlerini (`zh-CN`/`zh-TW`/`en`/`ja`/`pt-BR` vb.) kabul eder; eski alt çizgi biçimi (`zh_CN`/`en_US` vb.) de geriye dönük uyumluluk için kabul edilir. **Ayarlar**'da seçtiğin dilin yeniden başlatma sonrası da geçerli kalmasını istiyorsan dağıtımda bu değişkeni ekleme; ayarlanırsa her başlatmada uygulanır ve kaydedilmiş dil ayarının üzerine yazar
  - Alternatif olarak `--lang` komut satırı parametresiyle de ayarlanabilir. Her ikisi de ayarlanırsa komut satırı öncelikli olur

Kurulumu basitleştirmek için, host ve konteyner üzerindeki çalışma alanı yollarını aynı şekilde ayarlaman önerilir. Örneğin her ikisini de `/siyuan/workspace` olarak tanımlayabilirsin. Buna karşılık gelen başlatma komutu şu şekildedir:

Önce `AuthCode` değişkenini kendi güçlü parolanla ayarla (Bash için `export AuthCode='kendi-güçlü-parolan'` kullan; Compose aynı dizindeki `.env` dosyasını da okuyabilir). Değer ayarlanmamışsa veya boşsa örnek hata vererek durur.

```bash
docker run -d \
  -v /siyuan/workspace:/siyuan/workspace \
  -p 6806:6806 \
  -e PUID=1001 -e PGID=1002 \
  -e SIYUAN_LANG=tr \
  b3log/siyuan \
  serve \
  --workspace=/siyuan/workspace/ \
  --accessAuthCode="${AuthCode:?Set AuthCode}"
```

#### Docker Compose

SiYuan’ı Docker Compose ile çalıştıran kullanıcılar için, `PUID` ve `PGID` ortam değişkenleri kullanılarak kullanıcı ve grup kimlikleri özelleştirilebilir. Aşağıda örnek bir Docker Compose yapılandırması bulunmaktadır:

Önce `AuthCode` değişkenini kendi güçlü parolanla ayarla (Bash için `export AuthCode='kendi-güçlü-parolan'` kullan; Compose aynı dizindeki `.env` dosyasını da okuyabilir). Değer ayarlanmamışsa veya boşsa örnek hata vererek durur.

```yaml
version: "3.9"
services:
  main:
    image: b3log/siyuan
    command: ['serve', '--workspace=/siyuan/workspace/', '--accessAuthCode=${AuthCode:?Set AuthCode}']
    ports:
      - 6806:6806
    volumes:
      - /siyuan/workspace:/siyuan/workspace
    restart: unless-stopped
    environment:
      - TZ=${YOUR_TIME_ZONE}    # Saat dilimi tanımlayıcılarının listesi için bkz. https://en.wikipedia.org/wiki/List_of_tz_database_time_zones
      - PUID=${YOUR_USER_PUID}  # Customize user ID
      - PGID=${YOUR_USER_PGID}  # Customize group ID
      - SIYUAN_LANG=tr       # Arayüz dili (bu belgeyle uyumlu)
```

Bu yapılandırmada:

- `PUID` ve `PGID` dinamik olarak ayarlanır ve konteynere aktarılır.  
- Eğer bu değişkenler belirtilmezse, varsayılan değer olarak `1000` kullanılır.  

`PUID` ve `PGID` değişkenlerini ortamda (environment) belirterek, `docker-compose.yml` dosyasında `user: '1000:1000'` satırını açıkça yazmana gerek kalmaz. Konteyner, başlatma sırasında bu ortam değişkenlerine göre kullanıcı ve grup ayarlarını otomatik olarak düzenler.

#### Kullanıcı İzinleri

Docker görüntüsünde yer alan `entrypoint.sh` betiği, belirtilen `PUID` ve `PGID` değerleriyle birlikte `siyuan` adlı kullanıcı ve grubun oluşturulmasını sağlar. Bu nedenle, ana makine (host) üzerinde çalışma alanı klasörü oluştururken, bu klasörün kullanıcı ve grup sahipliğini kullanmayı planladığın `PUID` ve `PGID` ile eşleşecek şekilde ayarladığından emin olmalısın. Örneğin:

```bash
chown -R 1001:1002 /siyuan/workspace
```

Eğer özel `PUID` ve `PGID` değerleri kullanıyorsan, `entrypoint` betiği konteyner içinde doğru kullanıcı ve grubun oluşturulmasını sağlar ve bağlanan (mount edilen) birimlerin sahipliği buna göre otomatik olarak ayarlanır. Bu nedenle `docker run` veya `docker-compose` komutlarında manuel olarak `-u` parametresi vermene gerek yoktur; ortam değişkenleri bu özelleştirmeyi zaten otomatik olarak halleder.

#### Gizli Port

Port 6806’yı gizlemek için NGINX ters proxy (reverse proxy) kullan. Dikkat edilmesi gerekenler:

- WebSocket ters proxy’sini `/ws` yoluna göre yapılandır.
- Hem normal isteklerde hem de `/ws` için port dahil özgün `Host` başlığını koruyun. NGINX yapılandırmasında her iki proxy konumuna da `proxy_set_header Host $http_host;` ekleyin. `$host` kullanımı standart dışı portları (örneğin `8443`) kaldırır; bu da Origin doğrulamasının başarısız olmasına, girişten sonra logoda takılıp sayfanın sürekli yenilenmesine, API isteklerinin `401` yanıtı vermesine veya WebSocket bağlantılarının başarısız olmasına neden olabilir
- Çekirdeğin gerçek istemci adresini alabilmesi için her iki proxy konumuna da `proxy_set_header X-Forwarded-For $remote_addr;` ekleyin. Çağıran tarafından gönderilen `X-Forwarded-For` başlığını değiştirmeden iletmeyin; aksi halde uzak bir istemci yerel yönetici olarak değerlendirilebilir
- Proxy çekirdeğe döngü dışı bir IP adresinden bağlanıyorsa çekirdeğin ortamında `SIYUAN_TRUSTED_PROXY_IPS` değişkenini proxy IP adresine ayarlayın ve SiYuan’ı yeniden başlatın. Birden fazla proxy IP adresini virgülle ayırın

#### Notlar

- Bağlanan (mount edilen) disk birimlerinin doğru olduğundan emin ol; aksi halde konteyner silindiğinde veriler kaybolur.  
- Yönlendirme (redirect) için URL yeniden yazımı (rewrite) kullanma; bu, kimlik doğrulamayla ilgili sorunlara neden olabilir. Bunun yerine ters proxy yapılandırmanı öneririz.  
- Eğer izin sorunlarıyla karşılaşırsan, `PUID` ve `PGID` ortam değişkenlerinin, ana makinedeki bağlanan dizinlerin sahipliğiyle uyuştuğundan emin ol.

#### Kısıtlamalar

- Masaüstü ve mobil uygulama bağlantılarını desteklemez; yalnızca tarayıcı üzerinden kullanım mümkündür.  
- PDF, HTML ve Word formatlarına dışa aktarma desteklenmez.  
- Markdown dosyası içe aktarma desteklenmez.

</details>

### Kubernetes Barındırma

<details>
<summary>Kubernetes Dağıtımı</summary>

[HelmForge SiYuan chart'ı](https://github.com/helmforgedev/charts/tree/main/charts/siyuan), HelmForge topluluğu tarafından sürdürülür ve resmi `b3log/siyuan` imajını kullanır; resmi bir SiYuan chart'ı değildir. Chart ile ilgili sorunları lütfen [HelmForge'a](https://github.com/helmforgedev/charts/issues) bildir.

Helm, kubectl ve varsayılan StorageClass aracılığıyla 10Gi ReadWriteOnce birimi oluşturabilen bir Kubernetes kümesi hazır olduğunda şu komutları çalıştır:

```bash
helm repo add helmforge https://repo.helmforge.dev
helm repo update
helm install siyuan helmforge/siyuan --namespace siyuan --create-namespace --wait
kubectl -n siyuan get secret siyuan-siyuan-auth -o go-template='{{index .data "access-code" | base64decode}}{{"\n"}}'
kubectl -n siyuan port-forward service/siyuan-siyuan 6806:6806
```

<http://localhost:6806> adresini aç ve oluşturulan ekran kilidi şifresini gir. Bu şifreyi güvenle sakla; API token'ından farklıdır. Yukarıdaki kaynak adları, varsayılan chart ayarlarını ve `siyuan` sürüm adını temel alır.

Uzaktan erişim için özel bir HTTPS alan adı ve `/ws` yolundaki WebSocket bağlantılarını iletebilen bir Ingress denetleyicisi kullan; URL yeniden yazımı yapma. `ingress` ayarlarını yapılandır ve `networkPolicy.ingressFrom` üzerinden denetleyicinin ad alanından gelen trafiğe izin ver. Varsayılan politika yalnızca aynı ad alanından gelen trafiğe ve DNS çıkışına izin verir. Bulut eşitleme gibi harici hizmetler için açık çıkış kuralları ekle. TLS, mevcut Secret kaynakları ve depolama ayarları için [chart kılavuzuna ve üretim örneğine](https://helmforge.dev/docs/charts/siyuan) bak.

- **Her çalışma alanına yalnızca bir uygulama örneği yazmalı:** Kopya sayısını artırma veya aynı çalışma alanını çalışan başka bir örneğe bağlama; ReadWriteMany depolama da bunu güvenli hâle getirmez. Chart, `Recreate` stratejisiyle yeni örneği başlatmadan önce eskisini durdurur; bu nedenle yükseltmeler sırasında hizmet kesintisi olur.
- **Kalıcı depolama:** Çalışma alanının tamamı `/siyuan/workspace` konumuna bağlanır. Chart kaldırıldığında oluşturduğu PVC varsayılan olarak korunur; ancak ad alanının veya PVC'nin silinmesi veri kaybına yol açabilir. Korunan veya geri yüklenen bir PVC'yi `persistence.existingClaim` ile yeniden kullan.
- **Yedekleme ve yükseltmeler:** Çalışma alanının tamamını yedeklemeden önce yazan örneği düzgün şekilde durdur veya uygulama tutarlılığını sağlayan bir yedekleme yöntemi kullan. Kullanımdaki SQLite indeksini tek başına kopyalamak yeterli değildir. Kimlik doğrulama Secret kaynaklarını, şifreleme anahtarlarını ve şifreli not defteri kurtarma parolalarını güvenle sakla; ayrı bir PVC'ye geri yüklemeyi test et. Yükseltmeden önce yedek al ve depolama biçimi değişikliklerini incele: Helm geri alma işlemi veri geçişlerini geri döndürmez.

Docker barındırma kısıtlamaları burada da geçerlidir: yalnızca tarayıcıdan kullanım desteklenir; masaüstü ve mobil uygulama bağlantıları, PDF/HTML/Word dışa aktarma ve Markdown dosyası içe aktarma desteklenmez.

</details>

### Unraid Barındırma

<details>
<summary>Unraid Dağıtımı</summary>

Not: Terminalde önce şu komutu çalıştır: `chown -R 1000:1000 /mnt/user/appdata/siyuan`

Şablon referansı:

```
Web UI: 6806
Container Port: 6806
Container Path: /siyuan/workspace
Host path: /mnt/user/appdata/siyuan
PUID: 1000
PGID: 1000
SIYUAN_LANG: tr
Publish parameters: serve --accessAuthCode=******(Lock screen password)
```

</details>

### TrueNAS Barındırma

<details>
<summary>TrueNAS Dağıtım Dokümanı</summary>

Not: Önce TrueNAS Shell'te aşağıdaki komutları çalıştırın. Lütfen `Pool_1/Apps_Data/siyuan` yolunu uygulamanızın dataset'ine göre güncelleyin.

```shell
zfs create Pool_1/Apps_Data/siyuan
chown -R 1001:1002 /mnt/Pool_1/Apps_Data/siyuan
chmod 755 /mnt/Pool_1/Apps_Data/siyuan
```

Apps --> DiscoverApps --> More Options (sağ üst, Custom App hariç) --> YAML ile Yükle bölümüne gidin

Şablon örneği:

Dağıtımdan önce aşağıdaki `SIYUAN_ACCESS_AUTH_CODE=` ifadesinden sonra kendi güçlü parolanı gir; boş bırakma.

```yaml
services:
  siyuan:
    image: b3log/siyuan
    container_name: siyuan
    command: ['serve', '--workspace=/siyuan/workspace/']
    ports:
      - 6806:6806
    volumes:
      - /mnt/Pool_1/Apps_Data/siyuan:/siyuan/workspace  # Veri kümesi yolunuza göre ayarlayın
    restart: unless-stopped
    environment:
      - SIYUAN_ACCESS_AUTH_CODE=
      - TZ=Europe/Istanbul  # Gerekirse kendi saat diliminizle değiştirin
      - PUID=1001
      - PGID=1002
      - SIYUAN_LANG=tr
```

</details>

### Test Kanalları

Ön sürümleri almak için `Ayarlar - Hakkında - Güncelleme kanalı` altında Beta veya Alpha seçeneğini belirleyin. Beta kanalı kararlı, RC ve Beta sürümlerini; Alpha kanalı ise tüm sürümleri alır. Test kanalları GitHub erişimi gerektirir.

## ⌨️ Komut Satırı Arayüzü

Yerleşik CLI ile sunucu başlatmadan çalışma alanı verilerine doğrudan erişin.

CLI, şifreli not defterleri üzerinde işlem yapmayı desteklemez. Kilitlerini açmak ve içeriklerine erişmek için uygulama içindeki özel işlemleri kullan.

### Hızlı Başlangıç

```bash
siyuan notebook list -w ~/SiYuan
siyuan search "keyword" -w ~/SiYuan -f json
# Varlık dosyalarının içinde ara (PDF/Word/Excel/txt vb.)
siyuan search "ifade" --asset -w ~/SiYuan
siyuan search "ifade" --asset --ext pdf --ext docx -w ~/SiYuan
siyuan export md --id <block-id> -w ~/SiYuan
```

### Kullanılabilir Komutlar

| Kategori | Komutlar |
|----------|----------|
| Defterler ve Belgeler | `notebook`, `document`, `dailynote` — CRUD ve günlük notlar |
| İçerik | `block`, `attr`, `outline` — blok okuma/yazma, nitelikler, ana hat |
| Meta Veri | `tag`, `bookmark`, `template` — etiketler, yer imleri, şablon parçacıkları |
| Sorgular | `search`, `sql` — tam metin, anlamsal, varlık içeriği ve SQL sorguları |
| Referanslar | `ref` — geri bağlantılar ve bahsetmeler |
| İçe/Dışa Aktarma | `export`, `import`, `inbox` — Markdown, HTML, preview, Word, .sy.zip, Data, bulut gelen kutusu |
| Veri Yönetimi | `repo`, `history`, `sync` — anlık görüntüler, sürümler, bulut senkronizasyonu |
| Araçlar | `asset`, `file` — kaynaklar ve dosya sistemi |
| Veritabanı | `database` — öznitelik görünümü yönetimi |
| Sunucu | `serve` — çekirdek HTTP sunucusunu başlat |
| Çalışma Alanı ve Sistem | `workspace`, `system` — listeleme, inceleme, sistem bilgileri |

Ayrıntılar için `siyuan --help` komutunu çalıştırın. Betik dostu çıktı için (varsayılan `-f table` yerine) `-f json` kullanın. Değişiklik yapan komutların çoğu ayrıca `--dry-run` seçeneğini destekler; bu sayede değişiklikleri uygulamadan önizleyebilirsin.

### Kurulum

CLI ikili dosyası `<kurulum>/resources/kernel/SiYuan-Kernel` konumundadır.
Windows yükleyici otomatik olarak PATH\'e ekler.
macOS/Linux\'ta manuel olarak sembolik bağlantı oluşturun.

```bash
# macOS
ln -s /Applications/SiYuan.app/Contents/Resources/kernel/SiYuan-Kernel /usr/local/bin/siyuan

# Linux
ln -s /kurulum/SiYuan/resources/kernel/SiYuan-Kernel /usr/local/bin/siyuan
```
<kurulum>/resources/kernel/SiYuan-Kernel (takma ad: siyuan)
Windows: yükleyici otomatik olarak PATH'e ekler
macOS/Linux: manuel olarak sembolik bağlantı oluşturun, örn. macOS:
ln -s /Applications/SiYuan.app/Contents/Resources/kernel/siyuan /usr/local/bin/siyuan
```

## 🏘️ Topluluk

- [İngilizce Tartışma Forumu](https://liuyun.io)
- [Kullanıcı topluluğu özeti](https://liuyun.io/article/1687779743723)
- [Harika SiYuan (Awesome SiYuan)](https://github.com/siyuan-note/awesome)

## 🛠️ Geliştirme Rehberi

[Geliştirme Rehberi](https://github.com/siyuan-note/siyuan/blob/master/.github/CONTRIBUTING.md) sayfasına göz atın.

## ❓ SSS (Sıkça Sorulan Sorular)

### SiYuan verileri nasıl saklar?

Notlar ve ekler çalışma alanındaki `data` klasöründe saklanır.

- `assets`: eklenen tüm varlıkların (dosya, resim vb.) kaydedildiği klasör  
- `emojis`: emoji görsellerinin kaydedildiği klasör  
- `snippets`: kod parçacıklarının kaydedildiği klasör  
- `storage` veritabanlarını, kayıtlı sorguları ve ezber kartlarını saklar
- `templates`: şablon parçacıklarının kaydedildiği klasör  
- `widgets`: bileşenlerin kaydedildiği klasör  
- `plugins`: eklentilerin kaydedildiği klasör  
- `public`: genel verilerin saklandığı klasör  
- Not defteri klasörleri belge verilerini saklar. Normal not defterlerinde `.sy` belgeleri JSON olarak, şifreli not defterlerinde ise şifreli veri olarak saklanır.

`data` ile aynı düzeydeki `local` klasörü son açılan belgelerin geçmişini, referans kullanımını ve görünüm durumunu saklar. Bu klasör eşitleme ve Data dışa aktarma işlemlerine dahil edilmez. Bu kayıtları korumak için SiYuan'ı kapatıp tüm çalışma alanını yedekleyin.

### Üçüncü taraf senkronizasyon diskiyle veri senkronizasyonu destekleniyor mu?

Üçüncü taraf senkronizasyon diskleriyle (örneğin OneDrive, Dropbox vb.) veri senkronizasyonu **desteklenmez**. Aksi takdirde veriler bozulabilir.

Bununla birlikte, üyelik avantajları kapsamında **üçüncü taraf bulut depolama hizmetleriyle bağlantı** desteklenmektedir.

### SiYuan açık kaynak mı?

Evet, SiYuan tamamen açık kaynaklıdır ve katkılara açıktır:

- [Kullanıcı Arayüzü ve Çekirdek](https://github.com/siyuan-note/siyuan)  
- [Android](https://github.com/siyuan-note/siyuan-android)  
- [iOS](https://github.com/siyuan-note/siyuan-ios)  
- [HarmonyOS](https://github.com/siyuan-note/siyuan-harmony)  
- [Chrome Kırpma Uzantısı](https://github.com/siyuan-note/siyuan-chrome)

Daha fazla bilgi için [Geliştirme Rehberi](https://github.com/siyuan-note/siyuan/blob/master/.github/CONTRIBUTING.md) sayfasına bakabilirsiniz.

### Yeni bir sürüme nasıl yükseltilir?

- Uygulama mağazası üzerinden kurduysanız, güncellemeyi yine uygulama mağazası üzerinden yapın.  
- Windows veya macOS'te masaüstü kurulum paketiyle yüklediyseniz, <kbd>Ayarlar</kbd> → <kbd>Hakkında</kbd> → <kbd>Güncelleme kurulum paketini otomatik indir</kbd> seçeneğini etkinleştirin. Böylece SiYuan, en son sürüm kurulum paketini otomatik indirip yükleme uyarısı gösterecektir.
- Manuel yükleme yaptıysanız, en son kurulum paketini indirip yeniden yüklemeniz gerekir.

Ayrıca, <kbd>Ayarlar</kbd> → <kbd>Hakkında</kbd> → <kbd>Geçerli Sürüm</kbd> sekmesinden <kbd>Güncellemeyi kontrol et</kbd> seçeneğini kullanabilir veya [Resmî İndirme Sayfası](https://b3log.org/siyuan/en/download.html) ya da [GitHub Sürümleri](https://github.com/siyuan-note/siyuan/releases) sayfalarını takip edebilirsiniz.

**Not:** Çalışma alanını kurulum dizininin dışında tut; SiYuan güncellenirken kurulum dizinindeki dosyalar silinir.

### Bazı bloklar (örneğin liste öğelerindeki paragraflar) blok simgesini bulamıyorsa ne yapmalıyım?

Liste öğesinin altındaki ilk alt blok, blok simgesi görünmeyen bloktur. İmleci bu bloğa getirip <kbd>Ctrl+/</kbd> tuş kombinasyonuyla blok menüsünü açabilirsin.

### Veri deposu anahtarı (data repo key) kaybolursa ne yapmalıyım?

Veri deposu anahtarı, anlık görüntüleri ve senkronizasyon verilerini korur; şifreli not defterlerinin ana parolasından ve anahtar yedeklerinden ayrıdır. Veri deposunu sıfırlamak, kayıp ana parolayı kurtarmaz ve eşleşen şifreleme anahtarı yedeklerinin yerini tutmaz.

Sıfırlamadan önce SiYuan’ı normal şekilde kapat ve çalışma alanının tamamını yedekle. Şifreli not defterlerin varsa eşleşen şifreleme anahtarı yedeklerini ayrıca sakla ve ana parolanın çalıştığını doğrula. Eski bulut senkronizasyon dizinlerini ve anlık görüntüleri ancak yeni senkronizasyon tamamlandıktan, verilerin eksiksiz olduğu doğrulandıktan ve kurtarma bilgileri güvenle saklandıktan sonra gerektiğinde sil.

- Eğer daha önce birden fazla cihazda doğru şekilde başlatıldıysa, tüm cihazlarda aynı anahtar kullanılır. Bu durumda anahtarı şu adımlarla kopyalayabilirsin:
  <kbd>Ayarlar</kbd> → <kbd>Hesap ve Senkronizasyon</kbd> → <kbd>Veri deposu</kbd> → <kbd>Veri deposu anahtarı</kbd> → <kbd>Anahtar dizgesini kopyala</kbd>

- Eğer cihazlar arasında farklı anahtarlar kullanılmışsa veya hiçbiri erişilebilir değilse, aşağıdaki adımlarla yeni bir anahtar oluşturabilirsin:

  1. SiYuan’ı normal şekilde kapat ve çalışma alanının tamamını yedekle; şifreli not defterleri için eşleşen şifreleme anahtarı yedeklerini ve ana parolayı da sakla
  2. <kbd>Ayarlar</kbd> → <kbd>Hesap ve Senkronizasyon</kbd> → <kbd>Veri deposu</kbd> → <kbd>Veri deposu anahtarı</kbd> → <kbd>Veri deposunu sıfırla</kbd>.
  3. Anahtarı yeniden başlat. Bir cihazda oluşturduktan sonra diğer cihazlara bu anahtarı aktar.  
  4. Bulutta yeni bir senkronizasyon dizini kullan; eski dizini ancak yeni senkronizasyon tamamlanıp veriler doğrulandıktan ve kurtarma bilgileri güvenle saklandıktan sonra gerektiğinde sil
  5. Eski bulut anlık görüntülerini ancak yeni senkronizasyon tamamlanıp veriler doğrulandıktan ve kurtarma bilgileri güvenle saklandıktan sonra gerektiğinde sil

### Ücretli mi?

Çoğu özellik ücretsizdir — ticari kullanım da dahil. 

Ancak üyelik ayrıcalıkları yalnızca ödeme sonrasında kullanılabilir. Detaylar için [Fiyatlandırma](https://b3log.org/siyuan/en/pricing.html) sayfasına bakabilirsiniz.

## 🙏 Teşekkür

SiYuan’ın doğuşu, birçok açık kaynak projesi ve katkıcısının emeğiyle mümkün olmuştur. Daha fazla bilgi için proje kaynak kodlarındaki `kernel/go.mod`, `app/package.json` ve proje anasayfasına bakabilirsiniz.

SiYuan’ın gelişimi, kullanıcı geri bildirimleri ve desteğiyle büyümeye devam ediyor. SiYuan’a katkı sağlayan herkese teşekkürler ❤️

### Katkıda Bulunanlar

Bize katıl ve SiYuan’a birlikte katkı yap! 💪  

<a href="https://github.com/siyuan-note/siyuan/graphs/contributors">
   <img src="https://contrib.rocks/image?repo=siyuan-note/siyuan" />
</a>
