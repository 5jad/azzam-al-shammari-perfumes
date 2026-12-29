import uuid

import httpx
import pytest
from django.contrib.auth import get_user_model
from django.core.cache import cache

from orders import meta
from orders.catalog import to_usd
from orders.models import Order, Product

PRICE = 40_000


@pytest.fixture(autouse=True)
def env(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    settings.CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    settings.META_PIXEL_ID, settings.META_CAPI_TOKEN = "123", "secret-token"
    from config.celery import app

    app.conf.task_always_eager = True
    app.conf.task_eager_propagates = False
    cache.clear()


@pytest.fixture(autouse=True)
def product(request):
    """transaction=True يمسح بيانات الـ migration، فنسوي المنتج هنا."""
    if not request.node.get_closest_marker("django_db"):
        return None
    marker = request.node.get_closest_marker("django_db")
    request.getfixturevalue("transactional_db" if marker.kwargs.get("transaction") else "db")
    Product.objects.all().delete()
    return Product.objects.create(slug="test-watch", name="ساعة", price=PRICE, stock=50, look="dress")


@pytest.fixture
def meta_calls(monkeypatch):
    calls = []

    def post(url, json, timeout):
        calls.append({"url": url, "body": json})
        return httpx.Response(200, json={"events_received": 1})

    monkeypatch.setattr(meta.httpx, "post", post)
    return calls


def payload(**over):
    quantity = over.get("quantity", 2)
    return {
        "ref": str(uuid.uuid4()), "product_id": "test-watch", "quantity": 2,
        "expected_total": PRICE * quantity,
        "gift_wrap": True, "gift_text": "ألف مبروك", "name": "علي حسن كريم",
        "phone": "٠٧٧٠ ١٢٣ ٤٥٦٧", "province": "wasit", "address": "الكوت، الهورة",
        "source_url": "https://localhost/?fbclid=AbC", "fbp": "fb.1.1.2", "fbc": "fb.1.1.AbC",
    } | over


def post(client, url, data, **kw):
    return client.post(url, data, content_type="application/json", **kw)


@pytest.mark.django_db(transaction=True)
def test_order_saved_and_purchase_matches_pixel(client, meta_calls):
    data = payload()
    res = post(client, "/api/orders", data, headers={"X-Real-IP": "5.6.7.8", "User-Agent": "UA"})
    assert res.status_code == 200, res.content
    order = Order.objects.get()
    assert order.phone == "9647701234567"
    assert order.total == PRICE * 2
    assert order.purchase_capi == "sent"

    (call,) = meta_calls
    assert "secret-token" not in call["url"]
    event = call["body"]["data"][0]
    assert event["event_name"] == "Purchase"
    assert event["event_id"] == res.json()["event_id"] == data["ref"]
    assert event["custom_data"]["value"] == res.json()["pixel"]["value"] == to_usd(order.total)
    user = event["user_data"]
    assert user["ph"] == [meta.sha256("9647701234567")]
    assert user["fbc"] == "fb.1.1.AbC" and user["client_ip_address"] == "5.6.7.8"
    assert "9647701234567" not in str(event)


@pytest.mark.django_db(transaction=True)
def test_double_submit_is_one_order_one_event(client, meta_calls):
    data = payload()
    first, second = post(client, "/api/orders", data), post(client, "/api/orders", data)
    assert first.json() == second.json()
    assert Order.objects.count() == 1 and len(meta_calls) == 1


@pytest.mark.django_db(transaction=True)
def test_client_cannot_set_price(client, meta_calls):
    post(client, "/api/orders", payload(total=1, unit_price=1, quantity=1))
    assert Order.objects.get().total == PRICE


@pytest.mark.django_db
@pytest.mark.parametrize("bad", [
    {"phone": "0770123"}, {"phone": "0111234567890"}, {"province": "x"},
    {"quantity": 0}, {"quantity": 6}, {"name": " "},
])
def test_invalid_input_rejected(client, bad):
    assert post(client, "/api/orders", payload(**bad)).status_code == 422
    assert not Order.objects.exists()


@pytest.mark.parametrize("phone", ["07701234567", "+964 770 123 4567", "009647701234567", "7701234567", "+96407701234567"])
def test_phone_formats(phone):
    from orders.api import OrderIn

    assert OrderIn(**payload(phone=phone)).phone == "9647701234567"


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("status", [400, 503])
def test_order_survives_meta_failure(client, monkeypatch, status):
    monkeypatch.setattr(meta.httpx, "post", lambda *a, **k: httpx.Response(status, text="no"))
    assert post(client, "/api/orders", payload()).status_code == 200
    assert Order.objects.get().purchase_capi == "failed"


@pytest.mark.django_db(transaction=True)
def test_order_survives_broker_down(client, monkeypatch):
    def boom(*a, **k):
        raise ConnectionError

    monkeypatch.setattr("orders.api.send_order_event.delay", boom)
    assert post(client, "/api/orders", payload()).status_code == 200
    assert Order.objects.count() == 1


@pytest.mark.django_db(transaction=True)
def test_without_meta_keys_nothing_is_sent(client, meta_calls, settings):
    settings.META_CAPI_TOKEN = ""
    post(client, "/api/orders", payload())
    assert Order.objects.get().purchase_capi == "skipped" and not meta_calls


@pytest.mark.django_db
def test_browse_event(client, meta_calls):
    data = {"name": "ViewContent", "event_id": str(uuid.uuid4()), "product_id": "test-watch",
            "source_url": "https://localhost/"}
    assert post(client, "/api/events", data).status_code == 204
    assert meta_calls[0]["body"]["data"][0]["event_id"] == data["event_id"]
    assert post(client, "/api/events", data | {"name": "Purchase"}).status_code == 422


@pytest.mark.django_db
def test_orders_rate_limited_per_ip(client):
    codes = [post(client, "/api/orders", payload(), headers={"X-Real-IP": "9.9.9.9"}).status_code
             for _ in range(21)]
    assert codes[-1] == 429 and set(codes[:-1]) == {200}
    assert post(client, "/api/orders", payload(), headers={"X-Real-IP": "9.9.9.8"}).status_code == 200


@pytest.mark.django_db(transaction=True)
def test_admin_confirm_sends_event_once(client, meta_calls):
    post(client, "/api/orders", payload())
    order = Order.objects.get()
    client.force_login(get_user_model().objects.create_superuser("a", password="p"))
    form = {"action": "confirm", "_selected_action": [order.pk]}
    for _ in range(2):
        assert client.post("/admin/orders/order/", form).status_code == 302
    names = [c["body"]["data"][0]["event_name"] for c in meta_calls]
    assert names == ["Purchase", "OrderConfirmed"]
    order.refresh_from_db()
    assert order.status == "confirmed" and order.confirmed_capi == "sent"


@pytest.mark.django_db(transaction=True)
def test_admin_quantity_edit_updates_total(client, meta_calls):
    post(client, "/api/orders", payload(quantity=1))
    order = Order.objects.get()
    client.force_login(get_user_model().objects.create_superuser("a", password="p"))
    form = {k: getattr(order, k) for k in ["name", "phone", "province", "address"]}
    res = client.post(f"/admin/orders/order/{order.pk}/change/",
                      form | {"status": "confirmed", "quantity": 3, "gift_text": ""})
    assert res.status_code == 302, res.context["errors"]
    order.refresh_from_db()
    assert order.total == PRICE * 3
    assert order.confirmed_capi == "sent"


@pytest.mark.django_db(transaction=True)
def test_bad_tracking_never_blocks_order(client, meta_calls):
    data = payload(source_url="https://evil.com/" + "x" * 3000, fbp="<script>", fbc="fb.1." + "x" * 900)
    assert post(client, "/api/orders", data).status_code == 200
    order = Order.objects.get()
    assert (order.source_url, order.fbp, order.fbc) == ("https://localhost/", "", "")
