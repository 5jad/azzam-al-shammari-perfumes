# صفحة هبوط الساعات

React + Vite + Tailwind | Django Ninja + PostgreSQL + Celery/Redis | Caddy + Docker Compose

## تعديل المحتوى
### المنتجات: من `https://DOMAIN/admin/` > الساعات
- **أول نشر:** الساعتين تطلع "نفدت" لأن مخزونهم صفر. افتح كل وحدة واكتب الكمية بحقل "زيد أو نقّص الكمية".
- الزبون ما يشوف الكمية. إذا طلب أكثر من المتوفر، الطلب ينرفض ويطلب منه يقلل العدد.
- الطلب يخصم من المخزون فوراً، وإلغاءه من الـ admin يرجّع الكمية.
- صورة المنتج الأفضل طولية 8:9. تتصغر وتتحول WebP تلقائياً.
- الصور والطلبات بالـ volumes: `media` و`pg`. خليهم بالـ backup.

### معلومات المحل: `store.json`
- `whatsapp`: بصيغة `9647XXXXXXXXX`. إذا فارغ، الأزرار تروح للإنستغرام.
- رابط إعلان لكل ساعة: `https://DOMAIN/?p=casio-digital`

## النشر
```bash
cp .env.example .env   # واملاه
docker compose up -d --build
docker compose exec web python manage.py createsuperuser
```
الطلبات: `https://DOMAIN/admin/`. تغيير `META_PIXEL_ID` أو `store.json` يحتاج `--build`.
مع Cloudflare: خلي SSL mode على Full (strict).

## أحداث ميتا
| الحدث | وقته | Pixel | CAPI |
|---|---|---|---|
| PageView | فتح الصفحة | ✓ | |
| ViewContent | الساعة ظهرت بالشاشة | ✓ | ✓ |
| InitiateCheckout | بدأ يملي الطلب | ✓ | ✓ |
| Purchase | الطلب انحفظ | ✓ | ✓ |
| OrderConfirmed | أكدت الطلب من الـ admin | | ✓ |

البكسل والسيرفر يرسلون نفس `event_id` حتى ميتا تحسبه مرة وحدة.

**الفحص:** Events Manager > Test Events، حط الكود بـ `META_TEST_EVENT_CODE`، شغّل `docker compose up -d`، وسوّي طلب تجريبي. لازم تشوف Purchase من Browser وServer ووحدة منهم Deduplicated. بعدها فرّغ الكود.

## التطوير
```bash
cd backend  && DEBUG=1 uv run python manage.py runserver   # يحتاج Postgres وRedis
cd backend  && DEBUG=1 uv run celery -A config worker -l info
cd backend  && DEBUG=1 uv run pytest
cd frontend && npm run dev
```
