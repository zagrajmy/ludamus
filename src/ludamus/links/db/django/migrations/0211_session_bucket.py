import django.db.models.deletion
import django.db.models.functions.text
from django.db import migrations, models

DEFAULT_BUCKETS = (
    ("Oczekujące", "inbox", "warning"),
    ("Rezerwa", "pause-circle", "info"),
    ("Odrzucone", "x-circle", "danger"),
    ("Zaakceptowane", "check-circle", "success"),
)


def seed_default_buckets(apps, schema_editor):
    bucket_model = apps.get_model("db_main", "SessionBucket")
    event_ids = apps.get_model("db_main", "Event").objects.values_list("pk", flat=True)
    bucket_model.objects.bulk_create(
        bucket_model(event_id=event_id, name=name, order=order, icon=icon, color=color)
        for event_id in event_ids.iterator()
        for order, (name, icon, color) in enumerate(DEFAULT_BUCKETS)
    )


class Migration(migrations.Migration):

    dependencies = [("db_main", "0210_cover_design")]

    operations = [
        migrations.CreateModel(
            name="SessionBucket",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                ("name", models.CharField(max_length=255)),
                ("order", models.PositiveIntegerField(default=0)),
                ("icon", models.CharField(blank=True, max_length=50)),
                (
                    "color",
                    models.CharField(
                        choices=[
                            ("warning", "Warning"),
                            ("info", "Info"),
                            ("danger", "Danger"),
                            ("success", "Success"),
                            ("neutral", "Neutral"),
                            ("primary", "Primary"),
                        ],
                        max_length=20,
                    ),
                ),
                (
                    "event",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="session_buckets",
                        to="db_main.event",
                    ),
                ),
            ],
            options={
                "db_table": "session_bucket",
                "ordering": ["order", "name"],
                "constraints": [
                    models.UniqueConstraint(
                        django.db.models.functions.text.Lower("name"),
                        models.F("event"),
                        name="session_bucket_unique_name_per_event",
                    )
                ],
            },
        ),
        # The rows go with the table on reverse, so nothing to undo.
        migrations.RunPython(seed_default_buckets, migrations.RunPython.noop),
    ]
