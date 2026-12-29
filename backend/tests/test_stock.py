import threading
from io import BytesIO

import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import Client
from PIL import Image

from orders.models import Order, Product

from .test_orders import PRICE, env, meta_calls, payload, post, product  # noqa: F401

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture
def admin(client, meta_calls):  # noqa: F811
    client.force_login(get_user_model().objects.create_superuser("a", password="p"))
    return client


def stock(p):
    p.refresh_from_db()
    return p.stock


def set_stock(p, n):
    Product.objects.filter(pk=p.pk).update(stock=n)


def photo(mode="RGB", size=(3000, 2000), fmt="PNG"):
    buf = BytesIO()
    Image.new(mode, size, "green").save(buf, fmt)
    return SimpleUploadedFile("my private name.png", buf.getvalue(), "image/png")


# ---------- الزبون ----------
def test_public_api_never_exposes_quantity(client, product):  # noqa: F811
    set_stock(product, 7)
    (item,) = client.get("/api/products").json()
    assert set(item) == {"id", "name", "tagline", "features", "price", "image", "look", "available"}
    assert item["available"] is True
    set_stock(product, 0)
    assert client.get("/api/products").json()[0]["available"] is False


def test_order_takes_stock_and_cannot_exceed_it(client, product, meta_calls):  # noqa: F811
    set_stock(product, 3)
    assert post(client, "/api/orders", payload(quantity=2)).status_code == 200
    assert stock(product) == 1
    res = post(client, "/api/orders", payload(quantity=2))
    assert (res.status_code, res.json()) == (409, {"code": "not_enough"})
    assert stock(product) == 1 and Order.objects.count() == 1 and len(meta_calls) == 1
    assert post(client, "/api/orders", payload(quantity=1)).status_code == 200
    assert post(client, "/api/orders", payload(quantity=1)).json() == {"code": "sold_out"}


def test_retry_of_last_item_returns_same_order(client, product, meta_calls):  # noqa: F811
    set_stock(product, 1)
    data = payload(quantity=1)
    first, second = post(client, "/api/orders", data), post(client, "/api/orders", data)
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json() and stock(product) == 0


@pytest.mark.parametrize("same_ref", [False, True])
def test_simultaneous_orders_never_oversell(product, meta_calls, same_ref):  # noqa: F811
    set_stock(product, 1 if same_ref else 3)
    shared, gate, codes = payload(quantity=1), threading.Barrier(8), []

    def buy(i):
        try:
            data = shared if same_ref else payload(quantity=1)
            gate.wait()
            codes.append(post(Client(), "/api/orders", data, headers={"X-Real-IP": f"1.1.1.{i}"}).status_code)
        finally:
            connection.close()

    threads = [threading.Thread(target=buy, args=(i,)) for i in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert stock(product) == 0
    if same_ref:
        assert codes == [200] * 8 and Order.objects.count() == 1
    else:
        assert sorted(codes) == [200] * 3 + [409] * 5 and Order.objects.count() == 3


def test_hidden_product_and_changed_price(client, product):  # noqa: F811
    Product.objects.update(price=PRICE + 5000)
    assert post(client, "/api/orders", payload()).json() == {"code": "price_changed"}
    Product.objects.update(is_active=False)
    assert client.get("/api/products").json() == []
    assert post(client, "/api/orders", payload()).json() == {"code": "sold_out"}
    assert not Order.objects.exists()


# ---------- الأدمن ----------
NEW = {"name": "ساعة جديدة", "tagline": "", "features": "سطر\n\n سطرين ", "price": 30000,
       "stock": 4, "is_active": "on", "position": 5}


def test_admin_adds_product(admin):
    res = admin.post("/admin/orders/product/add/", NEW | {"image": photo("RGBA")})
    assert res.status_code == 302, res.context["errors"]
    p = Product.objects.get(name="ساعة جديدة")
    assert p.slug == f"watch-{p.pk}" and p.stock == 4
    img = Image.open(p.image.path)
    assert img.format == "WEBP" and max(img.size) == 1600 and "private" not in p.image.name
    item = admin.get("/api/products").json()[-1]
    assert item["features"] == ["سطر", "سطرين"] and item["image"].startswith("/media/products/")


@pytest.mark.parametrize("bad", [{}, {"image": SimpleUploadedFile("x.png", b"<svg/>")},
                                 {"image": None, "price": 25}])
def test_admin_rejects_bad_product(admin, bad):
    data = NEW | bad
    if "image" in data and data["image"] is None:
        data["image"] = photo()
    assert admin.post("/admin/orders/product/add/", data).status_code == 200
    assert Product.objects.count() == 1


def test_admin_edit_keeps_sales_made_meanwhile(admin, product):  # noqa: F811
    set_stock(product, 10)
    url = f"/admin/orders/product/{product.pk}/change/"
    assert 'name="stock"' not in admin.get(url).content.decode()
    post(admin, "/api/orders", payload(quantity=2))  # انباعت والصفحة مفتوحة
    form = {k: v for k, v in NEW.items() if k != "stock"}
    assert admin.post(url, form | {"add_stock": 5, "stock": 10}).status_code == 302
    assert stock(product) == 13 and product.price == 30000
    assert admin.post(url, form | {"add_stock": -14}).status_code == 200
    assert stock(product) == 13


def test_admin_order_changes_move_stock(admin, product):  # noqa: F811
    set_stock(product, 5)
    post(admin, "/api/orders", payload(quantity=2))
    order = Order.objects.get()
    url = f"/admin/orders/order/{order.pk}/change/"
    form = {k: getattr(order, k) for k in ["name", "phone", "province", "address", "gift_text"]}

    def save(**kw):
        return admin.post(url, form | kw).status_code

    assert save(status="new", quantity=4) == 302 and stock(product) == 1
    assert save(status="new", quantity=6) == 200 and stock(product) == 1
    assert save(status="cancelled", quantity=4) == 302 and stock(product) == 5
    assert save(status="confirmed", quantity=1) == 302 and stock(product) == 4
    action = {"action": "cancel", "_selected_action": [order.pk]}
    for _ in range(2):
        admin.post("/admin/orders/order/", action)
    assert stock(product) == 5


def test_admin_requires_login(client):
    assert client.get("/admin/orders/product/add/").status_code == 302


def test_admin_pages_open_in_arabic(admin, product):  # noqa: F811
    post(admin, "/api/orders", payload())
    for path in ["", "orders/product/", "orders/product/add/", f"orders/product/{product.pk}/change/",
                 "orders/order/", f"orders/order/{Order.objects.get().pk}/change/"]:
        res = admin.get(f"/admin/{path}", headers={"Accept-Language": "en"})
        assert res.status_code == 200 and 'dir="rtl"' in res.content.decode()
