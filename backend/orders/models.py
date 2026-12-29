import uuid

from django.db import models

from .catalog import PROVINCES


def image_path(_product, _filename) -> str:
    # اسم جديد كل مرة: الكاش يتحدث، واسم ملف الأدمن ما يطلع للعامة
    return f"products/{uuid.uuid4().hex}.webp"


class Product(models.Model):
    # ينكتب مرة وحدة وما يتغير: يستخدمه رابط الإعلان وcontent_ids بميتا
    slug = models.SlugField("المعرّف", max_length=60, unique=True, editable=False)
    name = models.CharField("اسم الساعة", max_length=60)
    tagline = models.CharField("وصف قصير", max_length=120, blank=True)
    features = models.TextField(
        "التفاصيل", max_length=600, blank=True, help_text="كل تفصيلة بسطر."
    )
    price = models.PositiveIntegerField("السعر (دينار)")
    image = models.ImageField("الصورة", upload_to=image_path, blank=True)
    look = models.CharField(max_length=20, blank=True, editable=False)  # render بديل بدون صورة
    stock = models.PositiveIntegerField("الكمية المتوفرة", default=0)
    is_active = models.BooleanField("تظهر بالموقع", default=True)
    position = models.PositiveSmallIntegerField(
        "الترتيب", default=0, help_text="الأصغر يطلع أول."
    )

    class Meta:
        ordering = ["position", "pk"]
        verbose_name = "ساعة"
        verbose_name_plural = "الساعات"

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if self.slug:
            return super().save(*args, **kwargs)
        self.slug = uuid.uuid4().hex
        super().save(*args, **kwargs)
        self.slug = f"watch-{self.pk}"
        super().save(update_fields=["slug"])

    def feature_list(self) -> list[str]:
        return [line.strip() for line in self.features.splitlines() if line.strip()]

    @classmethod
    def change_stock(cls, pk: int, delta: int) -> bool:
        """يغير المخزون بأمر UPDATE واحد. يرجع False إذا الكمية ما تكفي.

        الشرط داخل الـ UPDATE نفسه، فطلبين بنفس اللحظة ما ياخذون نفس القطعة.
        """
        rows = cls.objects.filter(pk=pk)
        if delta < 0:
            rows = rows.filter(stock__gte=-delta)
        return bool(rows.update(stock=models.F("stock") + delta))


class Order(models.Model):
    class Status(models.TextChoices):
        NEW = "new", "جديد"
        CONFIRMED = "confirmed", "مؤكد"
        SHIPPED = "shipped", "بالتوصيل"
        DELIVERED = "delivered", "واصل"
        CANCELLED = "cancelled", "ملغي"

    class Capi(models.TextChoices):
        PENDING = "pending", "ينتظر"
        SENT = "sent", "انرسل"
        FAILED = "failed", "فشل"
        SKIPPED = "skipped", "CAPI مو مفعّل"

    # يولده المتصفح: يمنع تكرار الطلب، وهو نفسه event_id مال Purchase.
    ref = models.UUIDField(unique=True, editable=False)
    status = models.CharField("الحالة", max_length=12, choices=Status, default=Status.NEW)

    product = models.ForeignKey(
        Product, models.PROTECT, null=True, editable=False, verbose_name="المنتج"
    )
    # نسخة من بيانات المنتج وقت الطلب، حتى تغيير السعر ما يأثر على الطلبات القديمة
    product_slug = models.CharField(max_length=60, editable=False)
    product_name = models.CharField("اسم المنتج", max_length=120)
    unit_price = models.PositiveIntegerField("السعر")
    quantity = models.PositiveSmallIntegerField("العدد")
    total = models.PositiveIntegerField("المجموع")
    gift_wrap = models.BooleanField("تغليف هدية", default=False)
    gift_text = models.CharField("نص الكارت", max_length=90, blank=True)

    name = models.CharField("الاسم", max_length=80)
    phone = models.CharField("الموبايل", max_length=15, db_index=True)
    province = models.CharField("المحافظة", max_length=20, choices=list(PROVINCES.items()))
    address = models.CharField("العنوان", max_length=200)

    source_url = models.URLField(max_length=1000, editable=False)
    client_ip = models.GenericIPAddressField(null=True, editable=False)
    user_agent = models.CharField(max_length=500, blank=True, editable=False)
    fbp = models.CharField(max_length=500, blank=True, editable=False)
    fbc = models.CharField(max_length=500, blank=True, editable=False)

    purchase_capi = models.CharField(
        "Purchase بميتا", max_length=8, choices=Capi, default=Capi.PENDING, editable=False
    )
    confirmed_capi = models.CharField(
        "OrderConfirmed بميتا", max_length=8, choices=Capi, blank=True, editable=False
    )
    created_at = models.DateTimeField("وقت الطلب", auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "طلب"
        verbose_name_plural = "الطلبات"

    def __str__(self):
        return f"#{self.pk} {self.name}"

    def reserved(self) -> int:
        """كم قطعة ماخذ هذا الطلب من المخزون."""
        return 0 if self.status == self.Status.CANCELLED else self.quantity
