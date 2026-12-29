import logging

from celery import shared_task

from . import meta
from .models import Order

log = logging.getLogger(__name__)
MAX_RETRIES = 6


def _backoff(attempt: int) -> int:
    return min(30 * 2**attempt, 1800)


@shared_task(bind=True, max_retries=MAX_RETRIES)
def send_event(self, event: dict):
    """أحداث التصفح (ViewContent / InitiateCheckout)."""
    try:
        meta.send(event)
    except meta.MetaRejected as exc:
        log.error("CAPI rejected %s: %s", event["event_name"], exc)
    except meta.MetaRetryable as exc:
        raise self.retry(exc=exc, countdown=_backoff(self.request.retries))


@shared_task(bind=True, max_retries=MAX_RETRIES)
def send_order_event(self, order_id: int, name: str, event_id: str, event_time: int, field: str):
    """أحداث الطلب، ونتيجتها تنحفظ وتبين بالـ admin."""
    order = Order.objects.get(pk=order_id)
    if not meta.enabled():
        result = Order.Capi.SKIPPED
    else:
        try:
            meta.send(meta.order_event(order, name, event_id, event_time))
            result = Order.Capi.SENT
        except meta.MetaRejected as exc:
            log.error("CAPI rejected %s for order %s: %s", name, order_id, exc)
            result = Order.Capi.FAILED
        except meta.MetaRetryable as exc:
            if self.request.retries < MAX_RETRIES:
                raise self.retry(exc=exc, countdown=_backoff(self.request.retries))
            log.error("CAPI gave up on %s for order %s: %s", name, order_id, exc)
            result = Order.Capi.FAILED
    Order.objects.filter(pk=order_id).update(**{field: result})
