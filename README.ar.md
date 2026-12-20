<p align="center">
<img alt="SiYuan" src="https://b3log.org/images/brand/siyuan-128.png">
<br>
<em>من الفكرة إلى البصيرة، مع الوكلاء</em>
<br><br>
<a title="Build Status" target="_blank" href="https://github.com/siyuan-note/siyuan/actions/workflows/cd.yml"><img src="https://img.shields.io/github/actions/workflow/status/siyuan-note/siyuan/cd.yml?style=flat-square"></a>
<a title="Releases" target="_blank" href="https://github.com/siyuan-note/siyuan/releases"><img src="https://img.shields.io/github/release/siyuan-note/siyuan.svg?style=flat-square&color=9CF"></a>
<a title="Downloads" target="_blank" href="https://github.com/siyuan-note/siyuan/releases"><img src="https://img.shields.io/github/downloads/siyuan-note/siyuan/total.svg?style=flat-square&color=blueviolet"></a>
<br>
<a title="Docker Pulls" target="_blank" href="https://hub.docker.com/r/b3log/siyuan"><img src="https://img.shields.io/docker/pulls/b3log/siyuan.svg?style=flat-square&color=green"></a>
<a title="Docker Image Size" target="_blank" href="https://hub.docker.com/r/b3log/siyuan"><img src="https://img.shields.io/docker/image-size/b3log/siyuan.svg?style=flat-square&color=ff96b4"></a>
<a title="Hits" target="_blank" href="https://github.com/siyuan-note/siyuan"><img src="https://hits.b3log.org/siyuan-note/siyuan.svg"></a>
<br>
<a title="AGPLv3" target="_blank" href="https://www.gnu.org/licenses/agpl-3.0.txt"><img src="https://img.shields.io/badge/license-AGPLv3-orange.svg?style=flat-square"></a>
<a title="Code Size" target="_blank" href="https://github.com/siyuan-note/siyuan"><img src="https://img.shields.io/github/languages/code-size/siyuan-note/siyuan.svg?style=flat-square&color=yellow"></a>
<a title="GitHub Pull Requests" target="_blank" href="https://github.com/siyuan-note/siyuan/pulls"><img src="https://img.shields.io/github/issues-pr-closed/siyuan-note/siyuan.svg?style=flat-square&color=FF9966"></a>
<br>
<a title="GitHub Commits" target="_blank" href="https://github.com/siyuan-note/siyuan/commits/master"><img src="https://img.shields.io/github/commit-activity/m/siyuan-note/siyuan.svg?style=flat-square"></a>
<a title="Last Commit" target="_blank" href="https://github.com/siyuan-note/siyuan/commits/master"><img src="https://img.shields.io/github/last-commit/siyuan-note/siyuan.svg?style=flat-square&color=FF9900"></a>
<br><br>
<a title="X" target="_blank" href="https://x.com/siyuan_note"><img alt="X Follow" src="https://img.shields.io/badge/%40siyuan__note-000000?logo=x&style=flat-square"></a>
<a title="YouTube" target="_blank" href="https://www.youtube.com/channel/UCAWYVSVjuRFdebBjAUrfnkw"><img alt="SiYuan YouTube" src="https://img.shields.io/badge/YouTube-FF0000?logo=youtube&logoColor=white&style=flat-square"></a>
<br><br>
<a href="https://trendshift.io/repositories/3949" target="_blank"><img src="https://trendshift.io/api/badge/repositories/3949" alt="siyuan-note%2Fsiyuan | Trendshift" style="width: 250px; height: 55px;" width="250" height="55"/></a>
</p>

<p align="center">
<a href="README.md">English</a>
| <a href="README.zh-CN.md">中文</a>
| <a href="README.ja.md">日本語</a>
| <a href="README.tr.md">Türkçe</a>
| <a href="README.pt-BR.md">Português</a>
| <a href="README.vi.md">Tiếng Việt</a>
| <b>العربية</b>
</p>

---

## جدول المحتويات

- [💡 مقدمة](#-مقدمة)
- [🔮 الميزات](#-الميزات)
- [🏗️ البنية والمنظومة](#️-البنية-والمنظومة)
- [🗺️ خارطة الطريق](#️-خارطة-الطريق)
- [🚀 التنزيل والتثبيت](#-التنزيل-والتثبيت)
  - [متجر التطبيقات](#متجر-التطبيقات)
  - [حزمة التثبيت](#حزمة-التثبيت)
  - [مدير الحزم](#مدير-الحزم)
  - [استضافة Docker](#استضافة-docker)
  - [استضافة Kubernetes](#استضافة-kubernetes)
  - [استضافة Unraid](#استضافة-unraid)
  - [استضافة TrueNAS](#استضافة-truenas)
  - [قنوات الاختبار](#قنوات-الاختبار)
- [⌨️ واجهة سطر الأوامر](#️-واجهة-سطر-الأوامر)
- [🏘️ المجتمع](#️-المجتمع)
- [🛠️ دليل التطوير](#️-دليل-التطوير)
- [❓ الأسئلة الشائعة](#-الأسئلة-الشائعة)
  - [كيف يخزن SiYuan البيانات؟](#كيف-يخزن-siyuan-البيانات)
  - [هل يدعم مزامنة البيانات عبر قرص مزامنة تابع لجهة خارجية؟](#هل-يدعم-مزامنة-البيانات-عبر-قرص-مزامنة-تابع-لجهة-خارجية)
  - [هل SiYuan مفتوح المصدر؟](#هل-siyuan-مفتوح-المصدر)
  - [كيف أرقّي إلى إصدار جديد؟](#كيف-أرقّي-إلى-إصدار-جديد)
  - [ماذا لو لم تتمكن بعض الكتل (مثل كتل الفقرات في عناصر القائمة) من العثور على أيقونة الكتلة؟](#ماذا-لو-لم-تتمكن-بعض-الكتل-مثل-كتل-الفقرات-في-عناصر-القائمة-من-العثور-على-أيقونة-الكتلة)
  - [ماذا أفعل إذا ضاع مفتاح مستودع البيانات؟](#ماذا-أفعل-إذا-ضاع-مفتاح-مستودع-البيانات)
  - [هل أحتاج إلى الدفع مقابل ذلك؟](#هل-أحتاج-إلى-الدفع-مقابل-ذلك)
- [🙏 الشكر والتقدير](#-الشكر-والتقدير)
  - [المساهمون](#المساهمون)

---

## 💡 مقدمة

SiYuan نظام لإدارة المعرفة الشخصية يضع الخصوصية أولًا، ويدعم المراجع الدقيقة على مستوى الكتلة (block) والتحرير المرئي
WYSIWYG بصيغة Markdown.

![خطة القراءة لهذا الأسبوع في SiYuan على سطح المكتب والجوال](https://b3log.org/siyuan/static/feature0.png)

![قاعدة بيانات تربط المؤلفين بكتبهم، مع أغلفة الكتب في عرض البطاقات](https://b3log.org/siyuan/static/feature2-5.png)

لمعرفة المزيد، اقرأ [دليل المستخدم عبر الإنترنت](https://siyuan-en.b3log.org/) أو انضم إلى [منتدى نقاش SiYuan باللغة الإنجليزية](https://liuyun.io).

## 🔮 الميزات

معظم الميزات مجانية، حتى للاستخدام التجاري.

- كتل المحتوى
  - المراجع على مستوى الكتلة والروابط ثنائية الاتجاه
  - سمات مخصصة
  - تضمين استعلام SQL
  - بروتوكول `siyuan://`
- المحرر
  - تحرير قائم على الكتل
  - Markdown WYSIWYG
  - الخطوط العريضة للقوائم
  - التركيز على كتلة (zoom-in)
  - تحرير المستندات الكبيرة التي تحتوي على ملايين الكلمات
  - الصيغ الرياضية والرسوم البيانية والمخططات الانسيابية ومخططات Gantt والمخططات الزمنية والمدونات الموسيقية وغيرها
  - قص الويب
  - روابط تعليقات PDF
- التصدير
  - مراجع الكتل وتضمينها
  - Markdown قياسي مع الأصول
  - PDF وWord وHTML
  - النسخ إلى WeChat MP وZhihu وYuque
- قاعدة البيانات
  - عرض الجدول
- بطاقات تعليمية بالتكرار المتباعد
- الكتابة بالذكاء الاصطناعي ومحادثة الأسئلة والأجوبة عبر OpenAI API
- Tesseract OCR 
- علامات تبويب متعددة، السحب والإفلات لتقسيم الشاشة
- مقتطفات القوالب
- مقتطفات JavaScript/CSS
- تطبيق Android/iOS/HarmonyOS
- نشر Docker
- [API](https://github.com/siyuan-note/siyuan/blob/master/docs/API.md)
- سوق المجتمع

بعض الميزات متاحة للأعضاء المشتركين فقط، ولمزيد من التفاصيل راجع [التسعير](https://b3log.org/siyuan/en/pricing.html).

## 🏗️ البنية والمنظومة

![SiYuan Arch](screenshots/SiYuan_Arch.svg "SiYuan Arch")

| المشروع                                                  | الوصف           | التفرعات (Forks)                                                                  | النجوم                                                                                | 
|----------------------------------------------------------|-----------------------|---------------------------------------------------------------------------------|--------------------------------------------------------------------------------------|
| [lute](https://github.com/88250/lute)                    | محرك المحرر         | ![GitHub forks](https://img.shields.io/github/forks/88250/lute)                 | ![GitHub Repo stars](https://img.shields.io/github/stars/88250/lute)                 |
| [chrome](https://github.com/siyuan-note/siyuan-chrome)   | إضافة Chrome/Edge | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/siyuan-chrome)  | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/siyuan-chrome)  |
| [bazaar](https://github.com/siyuan-note/bazaar)          | سوق المجتمع | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/bazaar)         | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/bazaar)         |
| [dejavu](https://github.com/siyuan-note/dejavu)          | مستودع البيانات             | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/dejavu)         | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/dejavu)         |
| [petal](https://github.com/siyuan-note/petal)            | واجهة برمجة الإضافات (API)            | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/petal)          | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/petal)          |
| [android](https://github.com/siyuan-note/siyuan-android) | تطبيق Android           | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/siyuan-android) | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/siyuan-android) |
| [ios](https://github.com/siyuan-note/siyuan-ios)         | تطبيق iOS               | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/siyuan-ios)     | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/siyuan-ios)     |
| [harmony](https://github.com/siyuan-note/siyuan-harmony) | تطبيق HarmonyOS         | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/siyuan-harmony) | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/siyuan-harmony) |
| [riff](https://github.com/siyuan-note/riff)              | التكرار المتباعد     | ![GitHub forks](https://img.shields.io/github/forks/siyuan-note/riff)           | ![GitHub Repo stars](https://img.shields.io/github/stars/siyuan-note/riff)           |

## 🗺️ خارطة الطريق

- [خطة تطوير SiYuan وتقدّمها](https://github.com/orgs/siyuan-note/projects/1)
- [سجل تغييرات SiYuan](CHANGELOG.md)

## 🚀 التنزيل والتثبيت

يُفضَّل التثبيت من متجر التطبيقات على سطح المكتب والجوال، لتتمكن لاحقًا من الترقية بنقرة واحدة.

### متجر التطبيقات

الجوال:

- [App Store](https://apps.apple.com/us/app/siyuan/id1583226508)
- [Google Play](https://play.google.com/store/apps/details?id=org.b3log.siyuan)
- [F-Droid](https://f-droid.org/packages/org.b3log.siyuan)

سطح المكتب:

- [Microsoft Store](https://apps.microsoft.com/detail/9p7hpmxp73k4)

### حزمة التثبيت

- [B3log](https://b3log.org/siyuan/en/download.html)
- [GitHub](https://github.com/siyuan-note/siyuan/releases)

### مدير الحزم

#### `siyuan`

[![Packaging status](https://repology.org/badge/vertical-allrepos/siyuan.svg)](https://repology.org/project/siyuan/versions)

#### `siyuan-note`

[![Packaging status](https://repology.org/badge/vertical-allrepos/siyuan-note.svg)](https://repology.org/project/siyuan-note/versions)

### استضافة Docker

<details>
<summary>نشر Docker</summary>

#### نظرة عامة

أبسط طريقة لتشغيل SiYuan على خادم هي نشره عبر Docker.

- اسم الصورة `b3log/siyuan`
- [رابط الصورة](https://hub.docker.com/r/b3log/siyuan)

#### هيكل الملفات

يقع البرنامج كله تحت `/opt/siyuan/`، وهو في الأساس البنية نفسها الموجودة في مجلد resources داخل حزمة تثبيت Electron:

- appearance: الأيقونات والسمات واللغات
- guide: مستندات دليل المستخدم
- stage: الواجهة والموارد الثابتة
- kernel: برنامج النواة

#### نقطة الدخول

يتم تعيين نقطة الدخول عند بناء صورة Docker: `ENTRYPOINT ["/opt/siyuan/entrypoint.sh"]`. يسمح هذا البرنامج النصي بتغيير `PUID` و `PGID` للمستخدم الذي سيعمل داخل الحاوية. وهذا مهم خصوصًا لحل مشكلات الأذونات عند ربط مجلدات من المضيف بالحاوية. يمكن تمرير `PUID` (معرف المستخدم) و `PGID` (معرف المجموعة) كمتغيرات بيئية، مما يسهل ضمان الأذونات الصحيحة عند الوصول إلى المجلدات المربوطة من المضيف.

استخدم المعلمات التالية عند تشغيل الحاوية باستخدام `docker run b3log/siyuan`:

> **ملاحظة:** منذ الإصدار v3.7.0، يجب تمرير الأمر الفرعي `serve` صراحةً (على سبيل المثال `docker run b3log/siyuan serve --workspace=...`). قم بتشغيل `docker run --rm b3log/siyuan serve --help` لعرض جميع خيارات الخادم.

- `--workspace`: يحدد مسار مجلد مساحة العمل، المربوط بالحاوية عبر `-v` على المضيف
- `--accessAuthCode`: يحدد كلمة مرور قفل الشاشة

يمكن العثور على المزيد من المعلمات باستخدام `--help`. وهذا مثال على أمر التشغيل مع متغيرات البيئة الجديدة:

اضبط أولًا `AuthCode` على كلمة مرور قوية خاصة بك (استخدم `export AuthCode='your-strong-password'` في Bash؛ يمكن لـ Compose أيضًا قراءة ملف `.env` في نفس الدليل). يتوقف المثال برسالة خطأ إذا لم تُضبط القيمة أو كانت فارغة.

```bash
docker run -d \
  -v workspace_dir_host:workspace_dir_container \
  -p 6806:6806 \
  -e PUID=1001 -e PGID=1002 \
  b3log/siyuan \
  serve \
  --workspace=workspace_dir_container \
  --accessAuthCode="${AuthCode:?Set AuthCode}"
```

- `PUID`: معرف مستخدم مخصص (اختياري، القيمة الافتراضية `1000` إذا لم يتم توفيره)
- `PGID`: معرف مجموعة مخصص (اختياري، القيمة الافتراضية `1000` إذا لم يتم توفيره)
- `workspace_dir_host`: مسار مجلد مساحة العمل على المضيف
- `workspace_dir_container`: مسار مجلد مساحة العمل في الحاوية، كما هو محدد في `--workspace`
  - بدلاً من ذلك، من الممكن تعيين المسار عبر متغير البيئة `SIYUAN_WORKSPACE_PATH`. وإذا ضُبط الاثنان فالأولوية دائمًا لسطر الأوامر
- `accessAuthCode`: كلمة مرور قفل الشاشة (**احرص على تغييرها**، وإلا أمكن لأي شخص الوصول إلى بياناتك)
  - بدلاً من ذلك، من الممكن تعيين كلمة مرور قفل الشاشة عبر متغير البيئة `SIYUAN_ACCESS_AUTH_CODE`. وإذا ضُبط الاثنان فالأولوية دائمًا لسطر الأوامر
  - لتعطيل كلمة مرور قفل الشاشة، قم بتعيين متغير البيئة `SIYUAN_ACCESS_AUTH_CODE_BYPASS=true`
- يمكن لـ OIDC استبدال كلمة مرور قفل الشاشة بوصفه مصادقة الوصول المطلوبة في Docker. قم بتعيين `SIYUAN_OIDC_ENABLED=true`، `SIYUAN_OIDC_PROVIDER` (`custom`، `google`، `microsoft`، أو `github`)، `SIYUAN_OIDC_CLIENT_ID`، والقيم الخاصة بالمزود أدناه. يستخدم GitHub مُحوِّلًا خاصًا لواجهة OAuth 2.0 لبيانات المستخدم؛ يستخدم المزودون الآخرون اكتشاف OpenID Connect والتحقق من رمز الهوية. ويؤدي تفعيل إعداد غير صالح إلى إيقاف بدء تشغيل Docker عندما لا تكون كلمة مرور قفل الشاشة متاحة
  - `SIYUAN_OIDC_ISSUER_URL`: عنوان URL للجهة المُصدِرة (issuer)، مطلوب لمزودَي `custom` و `microsoft`؛ ويجب أن يستخدم Microsoft جهة إصدار خاصة بالمستأجر (tenant) مثل `https://login.microsoftonline.com/<tenant-id>/v2.0`
  - `SIYUAN_OIDC_CLIENT_SECRET`: سر عميل اختياري لمزودي OpenID Connect؛ مطلوب لمحول GitHub OAuth. يستخدم كل تدفق رمز تفويض أيضًا PKCE
  - `SIYUAN_OIDC_SCOPES`: نطاقات مفصولة بفاصلة أو مسافة؛ `openid` مدرج دائمًا
  - `SIYUAN_OIDC_REDIRECT_URL`: عنوان URL عام بـ HTTPS لإعادة التوجيه (callback) ينتهي بـ `/api/system/oidc/callback`، مطلوب للوصول عن بعد عبر المتصفح
  - `SIYUAN_OIDC_ALLOW_ALL`: يمنح صراحةً صلاحية المسؤول في SiYuan لكل هوية يصادق عليها المزود
  - `SIYUAN_OIDC_CLAIM_RULES`: مصفوفة JSON من قواعد المطالبات (claims) تُستخدم عند تعطيل السماح للجميع، على سبيل المثال `[{"claim":"email","operator":"equals","values":["user@example.com"]},{"claim":"email_verified","operator":"equals","values":["true"]}]`؛ القيم داخل القاعدة الواحدة تُجمع بـ OR، والقواعد فيما بينها تُجمع بـ AND
  - تستخدم تطبيقات الجوال الأصلية عنوان URI ثابتًا لإعادة التوجيه `siyuan:/oidc-callback`؛ قم بتسجيله بالضبط كما هو مكتوب. ويستخدم فحص إعدادات الجوال هذا العنوان قبل الحفظ. لا يمكن استخدام مزودي custom وMicrosoft وGitHub إلا إذا قبل تسجيل التطبيق لديهم عنوان URI هذا. ولا تقبل Google هذا النوع من العناوين الخاصة في نوع عميل Android لديها، لذلك يقتصر تسجيل الدخول عبر Google على المتصفح وسطح المكتب
- `SIYUAN_LANG`: لغة الواجهة (اختياري، القيمة الافتراضية `en` إذا لم يتم تعيينها في Docker). يقبل علامات BCP 47 مثل `zh-CN`/`zh-TW`/`en`/`ja`/`pt-BR`؛ وتُقبل أيضًا القيم القديمة ذات الشرطة السفلية مثل `zh_CN`/`en_US` للتوافق مع الإصدارات السابقة. احذفه إن أردت أن تبقى اللغة المختارة في **الإعدادات** بعد إعادة التشغيل؛ وإذا ضُبط فإنه يُطبَّق في كل تشغيل ويتجاوز الإعداد المحفوظ
  - بدلاً من ذلك، استخدم معلمة سطر الأوامر `--lang`. وإذا ضُبط الاثنان فالأولوية لسطر الأوامر

للتبسيط، يُفضَّل أن يكون مسار مجلد مساحة العمل واحدًا على المضيف وفي الحاوية، مثل تكوين كل من `workspace_dir_host` و `workspace_dir_container` كـ `/siyuan/workspace`. ويكون أمر التشغيل المقابل:

اضبط أولًا `AuthCode` على كلمة مرور قوية خاصة بك (استخدم `export AuthCode='your-strong-password'` في Bash؛ يمكن لـ Compose أيضًا قراءة ملف `.env` في نفس الدليل). يتوقف المثال برسالة خطأ إذا لم تُضبط القيمة أو كانت فارغة.

```bash
docker run -d \
  -v /siyuan/workspace:/siyuan/workspace \
  -p 6806:6806 \
  -e PUID=1001 -e PGID=1002 \
  b3log/siyuan \
  serve \
  --workspace=/siyuan/workspace/ \
  --accessAuthCode="${AuthCode:?Set AuthCode}"
```

#### Docker Compose

للمستخدمين الذين يشغلون SiYuan باستخدام Docker Compose، يمكن تمرير متغيرات البيئة `PUID` و `PGID` لتخصيص معرفات المستخدم والمجموعة. فيما يلي مثال على إعداد Docker Compose:

اضبط أولًا `AuthCode` على كلمة مرور قوية خاصة بك (استخدم `export AuthCode='your-strong-password'` في Bash؛ يمكن لـ Compose أيضًا قراءة ملف `.env` في نفس الدليل). يتوقف المثال برسالة خطأ إذا لم تُضبط القيمة أو كانت فارغة.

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
      - TZ=${YOUR_TIME_ZONE}    # A list of time zone identifiers can be found at https://en.wikipedia.org/wiki/List_of_tz_database_time_zones
      - PUID=${YOUR_USER_PUID}  # Customize user ID
      - PGID=${YOUR_USER_PGID}  # Customize group ID
```

في هذا الإعداد:

- يُضبط `PUID` و `PGID` ديناميكيًا ويُمرَّران إلى الحاوية
- إذا لم يتم توفير هذه المتغيرات، سيتم استخدام القيمة الافتراضية `1000`

بتحديد `PUID` و `PGID` في البيئة، تستغني عن ضبط التوجيه `user` صراحةً (`user: '1000:1000'`) في ملف Compose. ستقوم الحاوية بضبط المستخدم والمجموعة ديناميكيًا بناءً على متغيرات البيئة هذه عند بدء التشغيل.

#### أذونات المستخدم

في الصورة، يضمن البرنامج النصي `entrypoint.sh` إنشاء مستخدم ومجموعة `siyuan` مع `PUID` و `PGID` المحددة. لذلك، عندما يقوم المضيف بإنشاء مجلد مساحة العمل، انتبه لتعيين ملكية المستخدم والمجموعة للمجلد لتتوافق مع `PUID` و `PGID` التي تخطط لاستخدامها. على سبيل المثال:

```bash
chown -R 1001:1002 /siyuan/workspace
```

إذا كنت تستخدم قيمًا مخصصة لـ `PUID` و `PGID`، سيضمن البرنامج النصي لنقطة الدخول إنشاء المستخدم والمجموعة بشكل صحيح داخل الحاوية، وستُعدَّل ملكية وحدات التخزين المربوطة (volumes) وفقًا لذلك. لا حاجة لتمرير `-u` يدويًا في `docker run` أو `docker-compose` حيث ستتولى متغيرات البيئة التخصيص.

#### المنفذ المخفي

استخدم NGINX وكيلًا عكسيًا (reverse proxy) لإخفاء المنفذ 6806. انتبه إلى ما يلي:

- اضبط الوكيل العكسي لاتصالات WebSocket على `/ws`
- حافظ على ترويسة `Host` الأصلية، بما في ذلك المنفذ، لكل من الطلبات العادية و `/ws`. في NGINX، قم بتكوين `proxy_set_header Host $http_host;` في كلا موقعَي الوكيل. استخدام `$host` يسقط المنافذ غير القياسية (مثل `8443`)، فقد يفشل التحقق من مصدر الطلب، فتبقى الصفحة عالقة على الشعار مع إعادة تحميل متكررة، أو استجابات API بـ `401`، أو فشل اتصالات WebSocket
- قم بتعيين `proxy_set_header X-Forwarded-For $remote_addr;` في كلا موقعَي الوكيل حتى تتلقى النواة عنوان العميل الفعلي. لا تمرر `X-Forwarded-For` الذي يوفره المتصل دون تغيير، وإلا فقد يتم التعامل مع عميل بعيد على أنه مسؤول محلي
- إذا اتصل الوكيل بالنواة من عنوان IP ليس عنوان loopback، قم بتعيين `SIYUAN_TRUSTED_PROXY_IPS` في بيئة النواة إلى عنوان IP الخاص بالوكيل وأعد تشغيل SiYuan. وافصل بين عناوين IP المتعددة للوكيل بفواصل

#### ملاحظة

- تأكد من صحة ربط وحدة التخزين، وإلا ستفقد البيانات بعد حذف الحاوية
- لا تستخدم إعادة كتابة عناوين URL لإعادة التوجيه، وإلا قد تظهر مشكلات في المصادقة؛ يُنصح بإعداد وكيل عكسي
- إذا واجهت مشاكل في الأذونات، تأكد من أن متغيرات البيئة `PUID` و `PGID` تتطابق مع ملكية المجلدات المربوطة على نظام المضيف الخاص بك

#### القيود

- لا يدعم الاتصال من تطبيقات سطح المكتب والجوال، ويدعم الاستخدام من المتصفح فقط
- التصدير إلى تنسيقات PDF و HTML و Word غير مدعوم
- استيراد ملفات Markdown غير مدعوم

</details>

### استضافة Kubernetes

<details>
<summary>نشر Kubernetes</summary>

مخطط Helm المسمى [HelmForge SiYuan](https://github.com/helmforgedev/charts/tree/main/charts/siyuan) يصونه مجتمع HelmForge ويستخدم الصورة الرسمية `b3log/siyuan`، لكنه ليس مخططًا رسميًا من SiYuan. أبلغ عن مشكلات المخطط إلى [HelmForge](https://github.com/helmforgedev/charts/issues).

جهّز Helm و kubectl وعنقود Kubernetes فيه StorageClass افتراضي يمكنه توفير وحدة تخزين بحجم 10Gi من نوع ReadWriteOnce، ثم شغّل الأوامر التالية:

```bash
helm repo add helmforge https://repo.helmforge.dev
helm repo update
helm install siyuan helmforge/siyuan --namespace siyuan --create-namespace --wait
kubectl -n siyuan get secret siyuan-siyuan-auth -o go-template='{{index .data "access-code" | base64decode}}{{"\n"}}'
kubectl -n siyuan port-forward service/siyuan-siyuan 6806:6806
```

افتح <http://localhost:6806> وأدخل كلمة مرور قفل الشاشة التي تم إنشاؤها. احفظها في مكان آمن؛ فهي تختلف عن رمز API. تفترض الأسماء أعلاه القيم الافتراضية للمخطط واسم الإصدار `siyuan`.

للوصول عن بعد، استخدم اسم مضيف HTTPS مخصص ووحدة تحكم Ingress تمرر اتصالات WebSocket على `/ws`، دون إعادة كتابة عناوين URL. قم بتكوين `ingress` واسمح لمساحة الأسماء (namespace) الخاصة بوحدة التحكم عبر `networkPolicy.ingressFrom`؛ فالسياسة الافتراضية لا تسمح إلا بحركة Ingress من مساحة الأسماء نفسها وباستعلامات DNS الصادرة. أضف قواعد صادرة صريحة للمزامنة السحابية أو الخدمات الخارجية الأخرى. راجع [دليل المخطط ومثال بيئة الإنتاج](https://helmforge.dev/docs/charts/siyuan) لـ TLS، والأسرار (Secrets) الموجودة، وإعداد التخزين.

- **مساحة عمل واحدة، كاتب واحد:** لا تزد عدد النسخ (replicas) أبدًا، ولا تربط مساحة العمل نفسها بنسخة أخرى قيد التشغيل، حتى مع تخزين من نوع ReadWriteMany. يستخدم المخطط استراتيجية `Recreate`، لذا توقف الترقية الكاتب القديم قبل تشغيل الجديد، فتتوقف الخدمة مؤقتًا.
- **استمرارية البيانات:** تُربط مساحة العمل كاملة في `/siyuan/workspace`. يُبقي المخطط افتراضيًا على PVC الذي أنشأه عند إلغاء التثبيت؛ وقد يؤدي حذف مساحة الأسماء أو PVC إلى إتلاف البيانات. أعد استخدام PVC محفوظ أو مستعاد عبر `persistence.existingClaim`.
- **النسخ الاحتياطي والترقيات:** أوقف الكاتب إيقافًا سليمًا قبل النسخ الاحتياطي لمساحة العمل كاملة، أو استخدم إجراء نسخ احتياطي متسقًا مع التطبيق. نسخ فهرس SQLite أثناء التشغيل وحده لا يكفي. احتفظ بأسرار المصادقة ومفاتيح التشفير وكلمات مرور استعادة الدفاتر المشفرة بشكل آمن، واختبر الاستعادة على PVC منفصل. خذ نسخة احتياطية قبل الترقية وراجع تغييرات صيغة التخزين: فالتراجع (rollback) في Helm لا يتراجع عن ترحيل البيانات.

وتنطبق هنا قيود استضافة Docker أيضًا: الاستخدام من المتصفح فقط، فلا اتصال من تطبيقات سطح المكتب أو الجوال، ولا تصدير إلى PDF/HTML/Word، ولا استيراد لملفات Markdown.

</details>

### استضافة Unraid

<details>
<summary>نشر Unraid</summary>

ملاحظة: شغّل أولًا `chown -R 1000:1000 /mnt/user/appdata/siyuan` في الطرفية

مرجع القالب:

```
Web UI: 6806
Container Port: 6806
Container Path: /siyuan/workspace
Host path: /mnt/user/appdata/siyuan
PUID: 1000
PGID: 1000
Publish parameters: serve --accessAuthCode=******(Lock screen password)
```

</details>

### استضافة TrueNAS

<details>
<summary>نشر TrueNAS</summary>

ملاحظة: شغّل أولًا الأوامر أدناه في TrueNAS Shell، وعدّل `Pool_1/Apps_Data/siyuan` ليطابق مسار مجموعة البيانات (dataset) لديك.

```shell
zfs create Pool_1/Apps_Data/siyuan
chown -R 1001:1002 /mnt/Pool_1/Apps_Data/siyuan
chmod 755 /mnt/Pool_1/Apps_Data/siyuan
```

انتقل إلى Apps - DiscoverApps - More Options (في أعلى اليمين، بجانب Custom App) - Install via YAML

مرجع القالب:

قبل النشر، أدخل كلمة مرور قوية خاصة بك بعد `SIYUAN_ACCESS_AUTH_CODE=` أدناه؛ لا تتركها فارغة.

```yaml
services:
  siyuan:
    image: b3log/siyuan
    container_name: siyuan
    command: ['serve', '--workspace=/siyuan/workspace/']
    ports:
      - 6806:6806
    volumes:
      - /mnt/Pool_1/Apps_Data/siyuan:/siyuan/workspace  # Adjust to your dataset path 
    restart: unless-stopped
    environment:
      - SIYUAN_ACCESS_AUTH_CODE=
      - TZ=America/New_York  # Replace with your timezone if needed
      - PUID=1001
      - PGID=1002
```

</details>

### قنوات الاختبار

اختر Beta أو Alpha في `الإعدادات - حول - قناة التحديث` لتلقي الإصدارات التجريبية. تشمل قناة Beta الإصدارات المستقرة وإصدارات RC وBeta، وتشمل قناة Alpha جميع الإصدارات. تتطلب قنوات الاختبار الوصول إلى GitHub.

## ⌨️ واجهة سطر الأوامر

توفر واجهة سطر الأوامر المدمجة وصولًا مباشرًا إلى بيانات مساحة العمل، دون الحاجة إلى تشغيل خادم.

لا تدعم واجهة سطر الأوامر العمليات على دفاتر الملاحظات المشفرة. افتح قفلها واستخدمها من خلال الإجراءات المخصصة لذلك داخل التطبيق.

### البدء السريع

```bash
# List all notebooks
siyuan notebook list -w ~/SiYuan

# Full-text search with JSON output
siyuan search "keyword" -w ~/SiYuan -f json

# Search inside asset files (PDF/Word/Excel/txt etc.)
siyuan search "phrase" --asset -w ~/SiYuan
siyuan search "phrase" --asset --ext pdf --ext docx -w ~/SiYuan

# Export a document as Markdown
siyuan export md --id <block-id> -w ~/SiYuan
```

### الأوامر المتاحة

| الفئة | الأوامر |
|----------|----------|
| دفاتر الملاحظات والمستندات | `notebook`، `document`، `dailynote` — الإنشاء والقراءة والتحديث والحذف (CRUD)، والملاحظات اليومية |
| المحتوى | `block`، `attr`، `outline` — قراءة الكتل والسمات والخطوط العريضة وكتابتها |
| البيانات الوصفية | `tag`، `bookmark`، `template` — الوسوم والإشارات المرجعية ومقتطفات القوالب |
| الاستعلامات | `search`، `sql` — البحث في النص الكامل والبحث الدلالي والبحث في محتوى الأصول واستعلامات SQL |
| الإحالات | `ref` — الروابط المرجعية والإشارات |
| الاستيراد/التصدير | `export`، `import`، `inbox` — Markdown، HTML، المعاينة، Word، .sy.zip، البيانات، صندوق الواردات السحابي |
| إدارة البيانات | `repo`، `history`، `sync` — اللقطات، والإصدارات، والمزامنة السحابية |
| الأدوات المساعدة | `asset`، `file` — الموارد ونظام الملفات |
| قاعدة البيانات | `database` — إدارة عروض قواعد البيانات (attribute views) |
| الخادم | `serve` — بدء خادم HTTP للنواة |
| مساحة العمل والنظام | `workspace`، `system` — العرض والفحص ومعلومات النظام |

شغّل `siyuan --help` لعرض شجرة الأوامر كاملة. استخدم `-f json` (الافتراضي `-f table`) للحصول على مخرجات مناسبة للبرامج النصية. وتدعم معظم الأوامر التي تُجري تعديلات أيضًا `--dry-run` لمعاينة التغييرات دون تطبيقها.

### التثبيت

الملف التنفيذي لواجهة سطر الأوامر هو `<install-dir>/resources/kernel/SiYuan-Kernel`، ويتم استدعاؤه عبر الأمر `siyuan`.

- **Windows**: يضيف المثبت تلقائيًا دليل النواة إلى `PATH`، لذا يعمل `siyuan` فورًا. ويسجّل إصدار Microsoft Store (3.8.7 فأحدث) اسمًا مستعارًا لتشغيل التطبيق (app execution alias) هو `siyuan.exe` على Windows 10 1607 (البنية 14393) أو أحدث. بعد التثبيت أو التحديث، افتح طرفية جديدة وشغّل `siyuan --help`
  ```powershell
  siyuan --help

  # Check which command is being used
  Get-Command siyuan -All
  where.exe siyuan
  ```
  إذا لم يكن الأمر متاحًا، فتأكد من تفعيل الاسم المستعار لتشغيل SiYuan في Windows ومن أن `%LOCALAPPDATA%\Microsoft\WindowsApps` موجود في `PATH`. تُظهر الأوامر أعلاه أي ملف يُستدعى فعليًا؛ فقد يؤدي وجود عدة إصدارات من SiYuan أو ترتيب `PATH` إلى اختيار ملف تنفيذي آخر

  إذا كنت قد أنشأت سابقًا الملف الوسيط القديم `siyuan.cmd`، فتحقق أولًا من الاسم المستعار لإصدار المتجر مباشرة باستخدام `& "$env:LOCALAPPDATA\Microsoft\WindowsApps\siyuan.exe" --help`، ثم احذف الملف الوسيط إن شئت: `Remove-Item "$env:LOCALAPPDATA\Microsoft\WindowsApps\siyuan.cmd"`
- **macOS**: أنشئ رابطًا رمزيًا بعد التثبيت:
  ```bash
  ln -s /Applications/SiYuan.app/Contents/Resources/kernel/SiYuan-Kernel /usr/local/bin/siyuan
  ```
- **Linux**: أنشئ رابطًا رمزيًا بعد التثبيت:
  ```bash
  ln -s <install-dir>/resources/kernel/SiYuan-Kernel /usr/local/bin/siyuan
  ```

## 🏘️ المجتمع

- [منتدى المناقشة الإنجليزي](https://liuyun.io)
- [دليل مجتمعات المستخدمين](https://liuyun.io/article/1687779743723)
- [Awesome SiYuan](https://github.com/siyuan-note/awesome)

## 🛠️ دليل التطوير

راجع [دليل التطوير](https://github.com/siyuan-note/siyuan/blob/master/.github/CONTRIBUTING.md).

## ❓ الأسئلة الشائعة

### كيف يخزن SiYuan البيانات؟

تُحفظ البيانات في مجلد بيانات مساحة العمل:

- `assets` يُستخدم لحفظ جميع الأصول المدرجة
- `emojis` يُستخدم لحفظ صور الرموز التعبيرية
- `snippets` يُستخدم لحفظ مقتطفات الشيفرة
- `storage` يُستخدم لحفظ شروط الاستعلام، والتخطيطات، والبطاقات التعليمية، إلخ.
- `templates` يُستخدم لحفظ مقتطفات القوالب
- `widgets` يُستخدم لحفظ عناصر الواجهة (widgets)
- `plugins` يُستخدم لحفظ الإضافات
- `public` يُستخدم لحفظ البيانات العامة
- تحتوي مجلدات دفاتر الملاحظات على بيانات المستندات. تخزن دفاتر الملاحظات العادية مستندات `.sy` بصيغة JSON؛ بينما تخزنها دفاتر الملاحظات المشفرة نصًا مشفرًا.

### هل يدعم مزامنة البيانات عبر قرص مزامنة تابع لجهة خارجية؟

لا يدعم مزامنة البيانات عبر أقراص المزامنة التابعة لجهات خارجية، فقد يؤدي ذلك إلى تلف البيانات.

على الرغم من عدم دعم أقراص المزامنة التابعة لجهات خارجية، فإنه يدعم الاتصال بخدمات تخزين سحابي تابعة لجهات خارجية (ميزة للأعضاء).

### هل SiYuan مفتوح المصدر؟

SiYuan مفتوح المصدر بالكامل، والمساهمات مرحب بها:

- [واجهة المستخدم والنواة](https://github.com/siyuan-note/siyuan)
- [Android](https://github.com/siyuan-note/siyuan-android)
- [iOS](https://github.com/siyuan-note/siyuan-ios)
- [HarmonyOS](https://github.com/siyuan-note/siyuan-harmony)
- [إضافة Chrome لقص الويب](https://github.com/siyuan-note/siyuan-chrome)

لمزيد من التفاصيل، يرجى الرجوع إلى [دليل التطوير](https://github.com/siyuan-note/siyuan/blob/master/.github/CONTRIBUTING.md).

### كيف أرقّي إلى إصدار جديد؟

- إذا تم التثبيت عبر متجر التطبيقات، يرجى التحديث عبر متجر التطبيقات
- إذا تم تثبيته باستخدام حزمة تثبيت سطح المكتب على Windows أو macOS، يمكنك تمكين خيار <kbd>الإعدادات</kbd> - <kbd>حول</kbd> - <kbd>تنزيل تلقائي لحزمة تثبيت التحديث</kbd>، بحيث يقوم SiYuan بتنزيل أحدث إصدار من حزمة التثبيت تلقائيًا ويطالب بالتثبيت
- إذا تم تثبيته عبر حزمة تثبيت يدوية، يرجى تنزيل حزمة التثبيت مرة أخرى للتثبيت

يمكنك النقر على <kbd>تحقق من التحديثات</kbd> في <kbd>الإعدادات</kbd> - <kbd>حول</kbd> - <kbd>النسخة الحالية</kbd>، أو متابعة [التنزيل الرسمي](https://b3log.org/siyuan/en/download.html) أو [إصدارات GitHub](https://github.com/siyuan-note/siyuan/releases) للحصول على الإصدار الجديد.

**ملاحظة:** احتفظ بمساحة العمل الخاصة بك خارج دليل التثبيت؛ تحديث SiYuan يقوم بمسح الملفات في دليل التثبيت.

### ماذا لو لم تتمكن بعض الكتل (مثل كتل الفقرات في عناصر القائمة) من العثور على أيقونة الكتلة؟

تُخفى أيقونة الكتلة للكتلة الفرعية الأولى داخل عنصر القائمة. يمكنك نقل المؤشر إلى هذه الكتلة وفتح قائمتها باستخدام <kbd>Ctrl+/</kbd>.

### ماذا أفعل إذا ضاع مفتاح مستودع البيانات؟

يحمي مفتاح مستودع البيانات لقطات البيانات وبيانات المزامنة. وهو منفصل عن كلمة المرور الرئيسية لدفاتر الملاحظات المشفرة وعن النسخ الاحتياطية لمفاتيحها. ولا تستطيع إعادة تعيين مستودع البيانات استعادة كلمة مرور رئيسية مفقودة ولا تعويض النسخ الاحتياطية المطابقة لمفاتيح التشفير.

قبل إعادة التعيين، أغلق SiYuan إغلاقًا طبيعيًا واحتفظ بنسخة احتياطية من مساحة العمل الكاملة. إذا كان لديك دفاتر ملاحظات مشفرة، احتفظ أيضًا بنسخ احتياطية منفصلة ومطابقة لمفاتيح التشفير وتأكد من أن كلمة المرور الرئيسية تعمل. احذف مجلدات المزامنة السحابية القديمة ولقطات البيانات فقط بعد اكتمال المزامنة الجديدة، والتحقق من البيانات، وحفظ مواد الاسترداد بشكل آمن.

- إذا كان مفتاح مستودع البيانات قد هُيِّئ بشكل صحيح على عدة أجهزة، فإن المفتاح هو نفسه على جميع الأجهزة ويمكن استرداده في <kbd>الإعدادات</kbd> - <kbd>الحساب والمزامنة</kbd> - <kbd>مستودع البيانات</kbd> - <kbd>مفتاح مستودع البيانات</kbd> - <kbd>نسخ سلسلة المفتاح</kbd>
- إذا لم يتم تكوينه بشكل صحيح من قبل (على سبيل المثال، المفاتيح على أجهزة متعددة غير متسقة) أو جميع الأجهزة غير متاحة ولا يمكن الحصول على سلسلة المفتاح، يمكنك إعادة تعيين المفتاح باتباع الخطوات أدناه:

  1. أغلق SiYuan إغلاقًا طبيعيًا واحتفظ بنسخة احتياطية من مساحة العمل الكاملة؛ لدفاتر الملاحظات المشفرة، احتفظ أيضًا بنسخ احتياطية مطابقة لمفاتيح التشفير وكلمة المرور الرئيسية
  2. <kbd>الإعدادات</kbd> - <kbd>الحساب والمزامنة</kbd> - <kbd>مستودع البيانات</kbd> - <kbd>مفتاح مستودع البيانات</kbd> - <kbd>إعادة تعيين مستودع البيانات</kbd>
  3. أعد تهيئة مفتاح مستودع البيانات. بعد تهيئة المفتاح على جهاز واحد، تستورده الأجهزة الأخرى
  4. استخدم دليل مزامنة سحابية جديدًا؛ احذف الدليل القديم فقط بعد اكتمال المزامنة الجديدة، والتحقق من البيانات، وحفظ مواد الاسترداد بشكل آمن
  5. احذف لقطات البيانات السحابية القديمة فقط بعد اكتمال المزامنة الجديدة، والتحقق من البيانات، وحفظ مواد الاسترداد بشكل آمن

### هل أحتاج إلى الدفع مقابل ذلك؟

معظم الميزات مجانية، حتى للاستخدام التجاري.

لا تتاح ميزات الأعضاء إلا بعد الدفع، راجع [التسعير](https://b3log.org/siyuan/en/pricing.html).

## 🙏 الشكر والتقدير

ما كان SiYuan ليرى النور لولا كثير من المشاريع مفتوحة المصدر ومساهميها. راجع ملفات الشيفرة المصدرية kernel/go.mod و app/package.json والصفحة الرئيسية للمشروع.

وما كان SiYuan لينمو لولا ملاحظات المستخدمين وتعريفهم به. شكرًا لكم جميعًا على دعمكم لـ SiYuan ❤️

### المساهمون

مرحبًا بانضمامك إلينا والمساهمة معنا في شيفرة SiYuan.

<a href="https://github.com/siyuan-note/siyuan/graphs/contributors">
   <img src="https://contrib.rocks/image?repo=siyuan-note/siyuan" />
</a>
