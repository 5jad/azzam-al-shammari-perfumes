"""معلومات المحل والمحافظات من store.json. المنتجات بقاعدة البيانات (Product)."""

import json
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings

STORE = json.loads(settings.STORE_FILE.read_text(encoding="utf-8"))
PROVINCES = {p["id"]: p["name"] for p in STORE["provinces"]}
DELIVERY_FEE = STORE["shop"]["deliveryFee"]


def to_usd(iqd: int) -> float:
    usd = Decimal(iqd) / settings.IQD_PER_USD
    return float(usd.quantize(Decimal("0.01"), ROUND_HALF_UP))
