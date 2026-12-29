"""Meta Conversions API: تجهيز بيانات الزبون وإرسال الحدث."""

import hashlib
import logging
import re

import httpx
from django.conf import settings

from .catalog import to_usd

log = logging.getLogger(__name__)


class MetaRetryable(Exception):
    """خطأ مؤقت (شبكة، 429، 5xx) يستاهل إعادة محاولة."""


class MetaRejected(Exception):
    """ميتا رفضت الحدث، وإعادة المحاولة ما تفيد."""


def enabled() -> bool:
    return bool(settings.META_PIXEL_ID and settings.META_CAPI_TOKEN)


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _norm_name(value: str) -> str:
    return re.sub(r"[^\w]", "", value.strip().lower())


def browser_data(*, ip: str | None, user_agent: str, fbp: str, fbc: str) -> dict:
    """هاي الحقول ممنوع تتشفر حسب توثيق ميتا."""
    data = {
        "client_ip_address": ip,
        "client_user_agent": user_agent,
        "fbp": fbp,
        "fbc": fbc,
    }
    return {k: v for k, v in data.items() if v}


def customer_data(order) -> dict:
    names = [n for n in map(_norm_name, order.name.split()) if n]
    data = {
        "ph": [sha256(order.phone)],
        "external_id": [sha256(order.phone)],
        "st": [sha256(order.province)],
        "country": [sha256("iq")],
    }
    if names:
        data["fn"] = [sha256(names[0])]
    if len(names) > 1:
        data["ln"] = [sha256(names[-1])]
    return data


def product_data(product_id: str, unit_price: int, quantity: int = 1, total: int | None = None):
    return {
        "currency": "USD",
        "value": to_usd(unit_price * quantity if total is None else total),
        "content_type": "product",
        "content_ids": [product_id],
        "contents": [
            {"id": product_id, "quantity": quantity, "item_price": to_usd(unit_price)}
        ],
    }


def order_event(order, name: str, event_id: str, event_time: int) -> dict:
    return {
        "event_name": name,
        "event_time": event_time,
        "event_id": event_id,
        "action_source": "website",
        "event_source_url": order.source_url,
        "user_data": customer_data(order)
        | browser_data(
            ip=order.client_ip, user_agent=order.user_agent, fbp=order.fbp, fbc=order.fbc
        ),
        "custom_data": product_data(
            order.product_slug, order.unit_price, order.quantity, order.total
        )
        | {"order_id": str(order.pk)},
    }


def send(event: dict) -> None:
    # التوكن بالـ body مو بالرابط، حتى ما يطلع باللوگات.
    body = {"data": [event], "access_token": settings.META_CAPI_TOKEN}
    if settings.META_TEST_EVENT_CODE:
        body["test_event_code"] = settings.META_TEST_EVENT_CODE
    url = f"https://graph.facebook.com/{settings.META_API_VERSION}/{settings.META_PIXEL_ID}/events"
    try:
        res = httpx.post(url, json=body, timeout=10)
    except httpx.TransportError as exc:
        raise MetaRetryable(type(exc).__name__) from exc
    if res.status_code == 429 or res.status_code >= 500:
        raise MetaRetryable(f"HTTP {res.status_code}")
    if res.is_error:
        raise MetaRejected(f"HTTP {res.status_code}: {res.text[:500]}")
