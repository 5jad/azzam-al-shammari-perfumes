# صفحة هبوط الساعات

React + Vite + Tailwind | Cloudflare Worker (TypeScript + Hono) | D1

الموقع والـ API والأدمن كلهم Worker واحد. الجداول تنشئ نفسها أول تشغيل.

## النشر أول مرة
1. Cloudflare > Workers & Pages > Create > Import a repository، واختار هذا الريبو. اسم المشروع لازم يكون `azam-watches`.
2. بعد النشر: Settings > Variables and Secrets، ضيف:

| الاسم | النوع | شنو هو |
|---|---|---|
| `ADMIN_PASSWORD` | Secret | كلمة مرور الأدمن، 10 أحرف أو أكثر. بدونها الأدمن مقفول |
| `META_PIXEL_ID` | Text | رقم البكسل |
| `META_ACCESS_TOKEN` | Secret | توكن Conversions API |
| `META_TEST_EVENT_CODE` | Text | للفحص فقط، امسحه قبل الإعلان |
| `IQD_PER_USD` | Text | اختياري، سعر الصرف لتقارير ميتا (1310) |

3. افتح `/admin` > الساعات، واكتب الكمية الحقيقية. قبلها الساعات تطلع "نفدت".

كل رفع على `main` ينشر تلقائياً، والمتغيرات والبيانات تبقى.

## تعديل المحتوى
- **الساعات والطلبات:** من `/admin`. الزبون ما يشوف الكمية، وما يكدر يطلب أكثر منها. إلغاء الطلب يرجّع الكمية.
- **معلومات المحل:** `store.json`. رقم `whatsapp` بصيغة `9647XXXXXXXXX`، وإذا فارغ الأزرار تروح للإنستغرام.
- **رابط إعلان لكل ساعة:** `/?p=casio-digital`، وتلكاه بصفحة تعديل الساعة.

## أحداث ميتا
| الحدث | وقته | Pixel | CAPI |
|---|---|---|---|
| PageView | فتح الصفحة | ✓ | |
| ViewContent | الساعة ظهرت بالشاشة | ✓ | ✓ |
| InitiateCheckout | بدأ يملي الطلب | ✓ | ✓ |
| Purchase | الطلب انحفظ | ✓ | ✓ |
| OrderConfirmed | أكدت الطلب من الأدمن | | ✓ |

البكسل والسيرفر يرسلون نفس `event_id` حتى ميتا تحسبه مرة وحدة. أحداث الطلبات اللي تفشل تنعاد تلقائياً لحد ساعة تقريباً.

**الفحص:** Events Manager > Test Events، حط الكود بـ `META_TEST_EVENT_CODE` وسوّي طلب تجريبي. لازم تشوف Purchase من Browser وServer ووحدة منهم Deduplicated.

## التطوير
```bash
npm ci
cp .dev.vars.example .dev.vars   # واملا ADMIN_PASSWORD
npm run dev                      # الموقع كامل على localhost:8787
npm test
```
