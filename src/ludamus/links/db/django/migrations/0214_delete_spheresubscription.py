from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [("db_main", "0213_subscription_email_consent")]

    operations = [migrations.DeleteModel(name="SphereSubscription")]
