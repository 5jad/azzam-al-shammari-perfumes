import logging
import re
import time
from functools import partial
from ipaddress import ip_address
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from django.conf import settings
from django.db import IntegrityError, transaction
from ninja import NinjaAPI, Schema, Status
from ninja.throttling import AnonRateThrottle
from pydantic import Field, StringConstraints, field_validator

from . import meta
from .catalog import DELIVERY_FEE, PROVINCES
from .models import Order, Product
from .tasks import send_event, send_order_event

log = logging.getLogger(__name__)
api = NinjaAPI(
    title="Watches",
    docs_url="/docs" if settings.DEBUG else None,
    openapi_url="/openapi.json" if settings.DEBUG else None,
)

DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")


def client_ip(request) -> str | None:
    # X-Real-IP يكتبه Caddy دائماً ويمسح أي قيمة جاية من الزبون.
    raw = request.headers.get("X-Real-IP") or request.META.get("REMOTE_ADDR", "")
    try:
        return str(ip_address(raw))
    except ValueError:
        return None


class IpThrottle(AnonRateThrottle):
    def get_ident(self, request):
        return client_ip(request) or "unknown"

    def allow_request(self, request):
        try:
            return super().allow_request(request)
        except Exception:
            # إذا Redis واكع، الطلب أهم من الـ rate limit.
            log.exception("throttle cache unavailable")
            return True


class OrderThrottle(IpThrottle):
    scope = "orders"


class EventThrottle(IpThrottle):
    scope = "events"


def text(lo: int, hi: int):
    return Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=lo, max_length=hi)
    ]


class Tracking(Schema):
    """بيانات التتبع تتنظف وما ترفض: خلل بيها ما يستاهل يضيّع طلب."""

    source_url: str = ""
    fbp: str = ""
    fbc: str = ""

    @field_validator("source_url")
    @classmethod
    def own_site(cls, value):
        try:
            host = urlsplit(value).hostname
        except ValueError:
            host = None
        if host not in settings.ALLOWED_HOSTS or len(value) > 1000:
            return settings.SITE_URL + "/"
        return value

    @field_validator("fbp", "fbc")
    @classmethod
    def meta_cookie(cls, value):
        return value if re.fullmatch(r"fb\.[\w.\-]{1,480}", value, re.ASCII) else ""


class OutOfStock(Exception):
    pass


class ProductOut(Schema):
    """الكمية ما تطلع هنا أبداً، بس متوفرة أو لا."""

    id: str
    name: str
    tagline: str
    features: list[str]
    price: int
    image: str
    look: str
    available: bool


class Conflict(Schema):
    code: Literal["sold_out", "not_enough", "price_changed"]


class OrderIn(Tracking):
    ref: UUID
    product_id: str
    quantity: int = Field(1, ge=1, le=5)
    expected_total: int  # المجموع اللي شافه الزبون
    gift_wrap: bool = False
    gift_text: text(0, 90) = ""
    name: text(2, 80)
    phone: str = Field(max_length=30)
    province: str
    address: text(3, 200)

    @field_validator("province")
    @classmethod
    def known_province(cls, value):
        if value not in PROVINCES:
            raise ValueError("محافظة غير موجودة")
        return value

    @field_validator("phone")
    @classmethod
    def iraqi_mobile(cls, value):
        digits = re.sub(r"\D", "", value.translate(DIGITS))
        digits = re.sub(r"^(00964|964)?0?", "", digits)
        if not re.fullmatch(r"7[3-9]\d{8}", digits):
            raise ValueError("رقم الموبايل غير صحيح")
        return f"964{digits}"


class OrderOut(Schema):
    number: int
    total: int
    event_id: str
    pixel: dict


class EventIn(Tracking):
    name: Literal["ViewContent", "InitiateCheckout"]
    event_id: UUID
    product_id: str


def order_out(order: Order) -> dict:
    return {
        "number": order.pk,
        "total": order.total,
        "event_id": str(order.ref),
        "pixel": meta.product_data(
            order.product_slug, order.unit_price, order.quantity, order.total
        ),
    }


@api.get("/products", response=list[ProductOut])
def list_products(request):
    return [
        {
            "id": p.slug,
            "name": p.name,
            "tagline": p.tagline,
            "features": p.feature_list(),
            "price": p.price,
            "image": p.image.url if p.image else "",
            "look": p.look,
            "available": p.stock > 0,
        }
        for p in Product.objects.filter(is_active=True)
    ]


@api.post("/orders", response={200: OrderOut, 409: Conflict}, throttle=[OrderThrottle("20/h")])
def create_order(request, data: OrderIn):
    # نفس الـ ref وصل مرة ثانية (ضغطتين أو إعادة محاولة): نرجع الطلب الأول
    if existing := Order.objects.filter(ref=data.ref).first():
        return order_out(existing)

    product = Product.objects.filter(slug=data.product_id, is_active=True).first()
    if not product:
        return Status(409, {"code": "sold_out"})
    total = product.price * data.quantity + DELIVERY_FEE
    if total != data.expected_total:
        return Status(409, {"code": "price_changed"})

    values = data.dict(exclude={"product_id", "expected_total"})
    if not data.gift_wrap:
        values["gift_text"] = ""
    try:
        with transaction.atomic():
            order = Order.objects.create(
                product=product,
                product_slug=product.slug,
                product_name=product.name,
                unit_price=product.price,
                total=total,
                client_ip=client_ip(request),
                user_agent=request.headers.get("User-Agent", "")[:500],
                **values,
            )
            if not Product.change_stock(product.pk, -data.quantity):
                raise OutOfStock  # يلغي الـ transaction، فالطلب ما ينحفظ
            transaction.on_commit(
                partial(
                    send_order_event.delay,
                    order.pk, "Purchase", str(order.ref), int(time.time()), "purchase_capi",
                ),
                robust=True,  # عطل Redis ما يضيّع الطلب
            )
    except OutOfStock:
        left = Product.objects.filter(pk=product.pk, stock__gt=0).exists()
        return Status(409, {"code": "not_enough" if left else "sold_out"})
    except IntegrityError:
        # نفس الـ ref بنفس اللحظة
        order = Order.objects.get(ref=data.ref)
    return order_out(order)


@api.post("/events", response={204: None}, throttle=[EventThrottle("120/h")])
def track(request, data: EventIn):
    product = Product.objects.filter(slug=data.product_id).first()
    if product and meta.enabled():
        event = {
            "event_name": data.name,
            "event_time": int(time.time()),
            "event_id": str(data.event_id),
            "action_source": "website",
            "event_source_url": data.source_url,
            "user_data": meta.browser_data(
                ip=client_ip(request),
                user_agent=request.headers.get("User-Agent", "")[:500],
                fbp=data.fbp,
                fbc=data.fbc,
            ),
            "custom_data": meta.product_data(product.slug, product.price),
        }
        try:
            send_event.delay(event)
        except Exception:
            log.exception("could not queue CAPI event")
    return Status(204, None)


@api.get("/health")
def health(request):
    Order.objects.exists()
    return {"ok": True}
