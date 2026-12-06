from django.db import migrations, models


def make_space_optional(apps, schema_editor):
    # NOTE: a session can be accepted before its venue is known, so no sphere
    # asks for one by default. Organizers who want it turn it back on; events
    # that chose for themselves keep their own choice.
    spheres = apps.get_model("db_main", "Sphere").objects.using(
        schema_editor.connection.alias
    )
    spheres.update(require_session_space=False)


class Migration(migrations.Migration):

    dependencies = [("db_main", "0210_cover_design")]

    operations = [
        migrations.AlterField(
            model_name="sphere",
            name="require_session_space",
            field=models.BooleanField(default=False),
        ),
        migrations.RunPython(make_space_optional, migrations.RunPython.noop),
    ]
