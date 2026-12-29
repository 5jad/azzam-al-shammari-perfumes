from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import path

from orders.api import api

admin.site.site_header = admin.site.site_title = "إدارة المتجر"
admin.site.index_title = "المنتجات والطلبات"

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", api.urls),
]

# بالتطوير فقط (DEBUG)، وبالـ production يقدمها Caddy
urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
