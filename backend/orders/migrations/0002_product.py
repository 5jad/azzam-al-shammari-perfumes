import django.db.models.deletion
from django.db import migrations, models

import orders.models

# المخزون يبدي صفر عمداً: الساعة تطلع "نفدت" إلى أن تكتب الكمية الحقيقية من الـ admin.
SEED = [
    ("tomi-steel", "TOMI ستيل", "رسمية، تنلبس وية القاط والدشداشة.", 35000, "dress",
     "سوار معدن\nعقارب وأرقام خطية\nعرض التاريخ"),
    ("casio-digital", "كاسيو رقمية", "خفيفة وعملية، للدوام ولكل يوم.", 25000, "digital",
     "شاشة رقمية\nمنبّه وساعة توقيت\nإضاءة ليلية"),
]


def seed(apps, _schema_editor):
    Product, Order = apps.get_model("orders", "Product"), apps.get_model("orders", "Order")
    for i, (slug, name, tagline, price, look, features) in enumerate(SEED):
        product = Product.objects.create(
            slug=slug, name=name, tagline=tagline, price=price, look=look, features=features, position=i
        )
        Order.objects.filter(product_slug=slug).update(product=product)


class Migration(migrations.Migration):
    dependencies = [("orders", "0001_initial")]

    operations = [
        migrations.CreateModel(
            name="Product",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("slug", models.SlugField(editable=False, max_length=60, unique=True, verbose_name="المعرّف")),
                ("name", models.CharField(max_length=60, verbose_name="اسم الساعة")),
                ("tagline", models.CharField(blank=True, max_length=120, verbose_name="وصف قصير")),
                ("features", models.TextField(blank=True, help_text="كل تفصيلة بسطر.", max_length=600, verbose_name="التفاصيل")),
                ("price", models.PositiveIntegerField(verbose_name="السعر (دينار)")),
                ("image", models.ImageField(blank=True, upload_to=orders.models.image_path, verbose_name="الصورة")),
                ("look", models.CharField(blank=True, editable=False, max_length=20)),
                ("stock", models.PositiveIntegerField(default=0, verbose_name="الكمية المتوفرة")),
                ("is_active", models.BooleanField(default=True, verbose_name="تظهر بالموقع")),
                ("position", models.PositiveSmallIntegerField(default=0, help_text="الأصغر يطلع أول.", verbose_name="الترتيب")),
            ],
            options={"verbose_name": "ساعة", "verbose_name_plural": "الساعات", "ordering": ["position", "pk"]},
        ),
        migrations.RenameField("order", "product_id", "product_slug"),
        migrations.AlterField("order", "product_slug", models.CharField(editable=False, max_length=60)),
        migrations.AddField(
            "order",
            "product",
            models.ForeignKey(editable=False, null=True, on_delete=django.db.models.deletion.PROTECT, to="orders.product", verbose_name="المنتج"),
        ),
        migrations.RunPython(seed, migrations.RunPython.noop),
    ]
