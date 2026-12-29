from django.db import migrations, models


def merge_sphere_subscriptions(apps, schema_editor):
    alias = schema_editor.connection.alias
    sphere_subscriptions = apps.get_model(
        "db_main", "SphereSubscription"
    ).objects.using(alias)
    rows = apps.get_model("db_main", "NotificationSubscription").objects.using(alias)
    for subscription in sphere_subscriptions.iterator():
        # A row a visit already made keeps its bell as the person left it.
        row, _created = rows.get_or_create(
            user_id=subscription.user_id,
            sphere_id=subscription.sphere_id,
            defaults={"source": "dashboard"},
        )
        row.email_consent_time = subscription.creation_time
        row.save(update_fields=["email_consent_time"])


def split_sphere_subscriptions(apps, schema_editor):
    alias = schema_editor.connection.alias
    sphere_subscriptions = apps.get_model(
        "db_main", "SphereSubscription"
    ).objects.using(alias)
    rows = apps.get_model("db_main", "NotificationSubscription").objects.using(alias)
    for row in rows.filter(email_consent_time__isnull=False).iterator():
        # NOTE: creation_time is auto_now_add, so only an update can set it.
        # Before 0214 runs, the old row is still there to reuse.
        subscription, _created = sphere_subscriptions.get_or_create(
            user_id=row.user_id, sphere_id=row.sphere_id
        )
        sphere_subscriptions.filter(pk=subscription.pk).update(
            creation_time=row.email_consent_time
        )


class Migration(migrations.Migration):

    dependencies = [("db_main", "0212_sphere_provisioning")]

    operations = [
        migrations.AddField(
            model_name="notificationsubscription",
            name="email_consent_time",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AlterField(
            model_name="notificationsubscription",
            name="source",
            field=models.CharField(
                choices=[("visit", "VISIT"), ("dashboard", "DASHBOARD")], max_length=16
            ),
        ),
        migrations.RunPython(merge_sphere_subscriptions, split_sphere_subscriptions),
    ]
