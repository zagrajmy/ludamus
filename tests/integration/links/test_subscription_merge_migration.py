import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

BEFORE = [("db_main", "0212_sphere_provisioning")]
CONSENT = [("db_main", "0213_subscription_email_consent")]
AFTER = [("db_main", "0214_delete_spheresubscription")]


def _models(executor, target, *names):
    apps = executor.loader.project_state(target).apps
    return [apps.get_model(name) for name in names]


@pytest.mark.usefixtures("transactional_db")
class TestSubscriptionMergeMigration:
    def test_a_sphere_subscription_becomes_email_consent_and_rolls_back(self):
        executor = MigrationExecutor(connection)
        executor.migrate(BEFORE)
        user_model, site_model, sphere_model, old_model, row_model = _models(
            executor,
            BEFORE,
            "db_main.User",
            "sites.Site",
            "db_main.Sphere",
            "db_main.SphereSubscription",
            "db_main.NotificationSubscription",
        )
        user = user_model.objects.create(username="legacy", slug="legacy")
        muted, unvisited, visited = [
            sphere_model.objects.create(
                name=name,
                site=site_model.objects.create(domain=f"{name}.test", name=name),
            )
            for name in ("muted", "unvisited", "visited")
        ]
        row_model.objects.create(user=user, sphere=muted, muted=True, source="visit")
        row_model.objects.create(user=user, sphere=visited, source="visit")
        subscribed_at = {
            sphere.pk: old_model.objects.create(user=user, sphere=sphere).creation_time
            for sphere in (muted, unvisited)
        }
        try:
            executor = MigrationExecutor(connection)
            executor.migrate(AFTER)
            [merged] = _models(executor, AFTER, "db_main.NotificationSubscription")

            assert {
                row.sphere_id: (row.muted, row.source, row.email_consent_time)
                for row in merged.objects.filter(user_id=user.pk)
            } == {
                muted.pk: (True, "visit", subscribed_at[muted.pk]),
                unvisited.pk: (False, "dashboard", subscribed_at[unvisited.pk]),
                visited.pk: (False, "visit", None),
            }

            MigrationExecutor(connection).migrate(BEFORE)

            assert (
                dict(
                    old_model.objects.filter(user_id=user.pk).values_list(
                        "sphere_id", "creation_time"
                    )
                )
                == subscribed_at
            )
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())

    def test_rolls_back_the_consent_alone_while_the_old_rows_remain(self):
        executor = MigrationExecutor(connection)
        executor.migrate(BEFORE)
        user_model, site_model, sphere_model, old_model = _models(
            executor,
            BEFORE,
            "db_main.User",
            "sites.Site",
            "db_main.Sphere",
            "db_main.SphereSubscription",
        )
        user = user_model.objects.create(username="legacy", slug="legacy")
        sphere = sphere_model.objects.create(
            name="guild",
            site=site_model.objects.create(domain="guild.test", name="guild"),
        )
        subscribed_at = old_model.objects.create(user=user, sphere=sphere).creation_time
        try:
            MigrationExecutor(connection).migrate(CONSENT)
            MigrationExecutor(connection).migrate(BEFORE)

            assert list(
                old_model.objects.filter(user_id=user.pk).values_list(
                    "sphere_id", "creation_time"
                )
            ) == [(sphere.pk, subscribed_at)]
        finally:
            executor = MigrationExecutor(connection)
            executor.migrate(executor.loader.graph.leaf_nodes())
