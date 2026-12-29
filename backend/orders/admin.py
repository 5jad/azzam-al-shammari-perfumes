import time
from functools import partial

from django import forms
from django.contrib import admin, messages
from django.db import transaction
from django.utils.html import format_html

from .images import to_webp
from .models import Order, Product
from .tasks import send_order_event

MAX_UPLOAD = 15 * 1024 * 1024


class ProductForm(forms.ModelForm):
    add_stock = forms.IntegerField(
        label="زيد أو نقّص الكمية",
        required=False,
        help_text="وصلتك 10 قطع؟ اكتب 10. بعت 2 بالمحل؟ اكتب ‎-2.",
    )

    class Meta:
        model = Product
        fields = ["name", "tagline", "features", "price", "image", "stock", "is_active", "position"]
        widgets = {
            "features": forms.Textarea(attrs={"rows": 5}),
            "tagline": forms.TextInput(attrs={"size": 60}),
            "image": forms.ClearableFileInput(attrs={"accept": "image/jpeg,image/png,image/webp"}),
        }
        help_texts = {"image": "أفضل شكل: طولية بنسبة 8:9 والساعة بالنص. نصغرها تلقائياً."}

    def clean_image(self):
        image = self.cleaned_data.get("image")
        if image and "image" in self.changed_data:
            if image.size > MAX_UPLOAD:
                raise forms.ValidationError("الصورة أكبر من 15MB.")
            try:
                return to_webp(image)
            except Exception as exc:
                raise forms.ValidationError("ما كدرنا نقرا الصورة. جرّب JPG أو PNG.") from exc
        if not image and not self.instance.look:
            raise forms.ValidationError("ارفع صورة الساعة.")
        return image

    def clean_price(self):
        price = self.cleaned_data["price"]
        if price < 250:
            raise forms.ValidationError("اكتب السعر كامل بالدينار، مثل 25000.")
        return price

    def clean_add_stock(self):
        delta = self.cleaned_data.get("add_stock") or 0
        if self.instance.pk and delta < 0:
            stock = Product.objects.select_for_update().get(pk=self.instance.pk).stock
            if stock + delta < 0:
                raise forms.ValidationError(f"المتوفر {stock} بس.")
        return delta


@admin.register(Product)
class ProductAdmin(admin.ModelAdmin):
    form = ProductForm
    list_display = ["thumb", "name", "price", "stock_status", "is_active", "position"]
    list_display_links = ["thumb", "name"]
    list_editable = ["price", "is_active", "position"]
    search_fields = ["name"]

    def get_fieldsets(self, request, obj=None):
        # المخزون الموجود يتغير بالزيادة والنقصان فقط: لو ينكتب رقم مباشر،
        # الطلبات اللي توصل والصفحة مفتوحة تنمسح من الحساب.
        stock = ["stock", "add_stock"] if obj else ["stock"]
        sets = [
            ("الساعة", {"fields": ["name", "tagline", "features", "price", "image"]}),
            ("المخزون", {"fields": stock, "description": "الزبون ما يشوف الكمية، بس ما يكدر يطلب أكثر منها."}),
            ("العرض بالموقع", {"fields": ["is_active", "position"]}),
        ]
        if obj:
            sets[2][1]["fields"].append("ad_link")
        return sets

    def get_readonly_fields(self, request, obj=None):
        return ["stock", "ad_link"] if obj else []

    @admin.display(description="الصورة")
    def thumb(self, obj):
        src = obj.image.url if obj.image else f"/renders/product-{obj.look}.webp"
        return format_html('<img src="{}" alt="" style="height:64px;width:57px;object-fit:cover">', src)

    @admin.display(description="المتوفر", ordering="stock")
    def stock_status(self, obj):
        return obj.stock or "نفدت"

    @admin.display(description="رابط الإعلان لهاي الساعة")
    def ad_link(self, obj):
        return format_html('<a href="/?p={0}" dir="ltr">/?p={0}</a>', obj.slug)

    def save_model(self, request, obj, form, change):
        if not change:
            return super().save_model(request, obj, form, change)
        old_image = Product.objects.get(pk=obj.pk).image
        # نحفظ بس اللي تغير، حتى ما نكتب مخزون قديم فوك طلب وصل هسه
        fields = [f for f in form.changed_data if f != "add_stock"]
        if fields:
            obj.save(update_fields=fields)
        if delta := form.cleaned_data.get("add_stock"):
            Product.change_stock(obj.pk, delta)
        if "image" in fields and old_image:
            transaction.on_commit(partial(old_image.storage.delete, old_image.name), robust=True)


def queue_confirmed(order: Order) -> None:
    """OrderConfirmed: إشارة أنظف من Purchase لأن بيها بس الطلبات الحقيقية."""
    Order.objects.filter(pk=order.pk).update(confirmed_capi=Order.Capi.PENDING)
    transaction.on_commit(
        partial(
            send_order_event.delay,
            order.pk, "OrderConfirmed", f"{order.ref}-confirmed", int(time.time()), "confirmed_capi",
        ),
        robust=True,
    )


class OrderForm(forms.ModelForm):
    def clean(self):
        data = super().clean()
        if not self.instance.product_id or {"status", "quantity"} & self.errors.keys():
            return data
        # القفل يبقى لنهاية الحفظ، فالمخزون ما يتغير بين الفحص والخصم
        old = Order.objects.select_for_update().get(pk=self.instance.pk)
        product = Product.objects.select_for_update().get(pk=old.product_id)
        new = Order(status=data["status"], quantity=data["quantity"])
        self.stock_delta = old.reserved() - new.reserved()
        if product.stock + self.stock_delta < 0:
            raise forms.ValidationError(f"المخزون ما يكفي، المتوفر {product.stock} بس.")
        return data


@admin.register(Order)
class OrderAdmin(admin.ModelAdmin):
    form = OrderForm
    list_display = [
        "id", "status", "name", "phone", "province", "product_name",
        "quantity", "total", "gift_wrap", "purchase_capi", "confirmed_capi", "created_at",
    ]
    list_filter = ["status", "product_name", "province", "purchase_capi", "created_at"]
    search_fields = ["name", "phone", "=id"]
    readonly_fields = [
        "product_name", "unit_price", "total", "purchase_capi", "confirmed_capi", "created_at",
    ]
    actions = ["confirm", "cancel"]

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False  # الإلغاء يرجّع المخزون، والحذف يضيّعه

    @admin.action(description="أكد الطلبات المحددة")
    def confirm(self, request, queryset):
        orders = list(queryset.filter(status=Order.Status.NEW))
        for order in orders:
            order.status = Order.Status.CONFIRMED
            order.save(update_fields=["status"])
            queue_confirmed(order)
        self.message_user(request, f"تأكد {len(orders)} طلب", messages.SUCCESS)

    @admin.action(description="ألغِ الطلبات المحددة ورجّع الكمية للمخزون")
    def cancel(self, request, queryset):
        done = [Order.Status.CANCELLED, Order.Status.DELIVERED]
        with transaction.atomic():
            orders = list(queryset.exclude(status__in=done).select_for_update(of=("self",)))
            for order in orders:
                if order.product_id:
                    Product.change_stock(order.product_id, order.reserved())
                order.status = Order.Status.CANCELLED
                order.save(update_fields=["status"])
        self.message_user(request, f"انلغى {len(orders)} طلب ورجعت الكمية", messages.SUCCESS)

    def save_model(self, request, obj, form, change):
        obj.total += (obj.quantity - form.initial["quantity"]) * obj.unit_price
        super().save_model(request, obj, form, change)
        if delta := getattr(form, "stock_delta", 0):
            Product.change_stock(obj.product_id, delta)
        if (
            "status" in form.changed_data
            and obj.status == Order.Status.CONFIRMED
            and not obj.confirmed_capi
        ):
            queue_confirmed(obj)
