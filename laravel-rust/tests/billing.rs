//! Stripe's billing webhook keeps a sphere's plan in step with its subscription, as Django's
//! `TestDealSync` (`tests/integration/web/test_stripe_hooks.py`) checks it: the same deliveries,
//! the same answers from a fake Stripe, the same outcomes and rows.

#[cfg(test)]
mod support;

#[cfg(test)]
mod billing {
    use app::stamp::Stamp;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::http::client;
    use laravel::testing::prelude::*;
    use laravel::time::{SignedDuration, Timestamp};
    use serde_json::{Value, json};
    use sha2::Sha256;

    const BILLING_SECRET: &str = "whsec_billing";
    const CONNECT_SECRET: &str = "whsec_connect";
    const CUSTOMER_ID: &str = "cus_test_sphere";
    const API: &str = "https://api.stripe.com/v1";
    /// Django's `PERIOD_END`, 2027-10-23 12:00 UTC.
    const PERIOD_END: i64 = 1_824_292_800;

    fn billing_app() -> Application {
        let database = crate::support::database("billing", "&journal_mode=wal");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://testserver".to_owned()),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", "billing-test-secret".to_owned()),
                ("STRIPE_SECRET_KEY", "sk_test_fake".to_owned()),
                ("STRIPE_CONNECT_WEBHOOK_SECRET", CONNECT_SECRET.to_owned()),
                ("STRIPE_BILLING_WEBHOOK_SECRET", BILLING_SECRET.to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    fn at(seconds: i64) -> Timestamp {
        Timestamp::from_second(seconds).unwrap_or(Timestamp::UNIX_EPOCH)
    }

    /// Django's `deal` fixture: a Stripe-billed deal that has only named its customer.
    async fn deal() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Testserver', 'testserver');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Testserver', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);"
        )
        .unprepared()
        .await?;
        let modified = Stamp::at(at(0));
        db::query!(
            "INSERT INTO sphere_plan (technical_partner, ticket_fee_bps, yearly_price, source, paid_until,
                   stripe_customer_id, stripe_subscription_id, modification_time, sphere_id)
             VALUES (TRUE, NULL, 500000, 'stripe', NULL, {CUSTOMER_ID}, '', {modified}, 1)"
        )
        .update()
        .await?;
        Ok(())
    }

    async fn on_record(paid_until: Option<Timestamp>, subscription_id: &str, source: &str) -> laravel::Result<()> {
        let paid_until = paid_until.map(Stamp::at);
        db::query!(
            "UPDATE sphere_plan SET paid_until = {paid_until}, stripe_subscription_id = {subscription_id},
                    source = {source}"
        )
        .update()
        .await?;
        Ok(())
    }

    #[derive(db::FromRow, Debug, PartialEq)]
    struct Deal {
        source: String,
        paid_until: Option<Stamp>,
        stripe_subscription_id: String,
    }

    /// Django's `_deal`.
    async fn the_deal() -> laravel::Result<Deal> {
        db::query!("SELECT source, paid_until, stripe_subscription_id FROM sphere_plan")
            .select_one_as()
            .await?
            .ok_or_else(|| laravel::Error::msg("no plan"))
    }

    fn deal_of(source: &str, paid_until: Option<Timestamp>, subscription_id: &str) -> Deal {
        Deal {
            source: source.to_owned(),
            paid_until: paid_until.map(Stamp::at),
            stripe_subscription_id: subscription_id.to_owned(),
        }
    }

    fn hex(bytes: &[u8]) -> String {
        bytes
            .iter()
            .flat_map(|byte| [byte >> 4, byte & 0x0f])
            .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
            .collect()
    }

    /// Django's `signed`.
    fn signed(body: &str, secret: &str) -> String {
        let timestamp = laravel::now().timestamp().as_second();
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key");
        mac.update(format!("{timestamp}.{body}").as_bytes());
        format!("t={timestamp},v1={}", hex(&mac.finalize().into_bytes()))
    }

    /// Django's `post_hook` with `event_payload`: the status and the JSON answer.
    async fn post_hook(app: &Application, url: &str, kind: &str, object: &Value, secret: &str) -> (u16, Value) {
        let body = json!({"id": "evt_b1", "object": "event", "type": kind, "data": {"object": object}}).to_string();
        let response = app
            .post(url)
            .header("stripe-signature", signed(&body, secret))
            .header("content-type", "application/json")
            .body(body)
            .await;
        let status = response.status().as_u16();
        (status, response.json())
    }

    /// Django's `_subscription_changed`.
    async fn subscription_changed(app: &Application, subscription_id: &str, customer: &str) -> (u16, Value) {
        let object =
            json!({"id": subscription_id, "object": "subscription", "customer": customer, "status": "whatever"});
        post_hook(
            app,
            "/hooks/stripe/billing",
            "customer.subscription.updated",
            &object,
            BILLING_SECRET,
        )
        .await
    }

    /// Django's `_stripe_says`: what a subscription read answers.
    fn stripe_says(subscription_id: &str, status: &str, period_end: Option<i64>) -> client::HttpFake {
        let items: Vec<Value> = period_end
            .map(|end| json!({"id": "si_1", "object": "subscription_item", "current_period_end": end}))
            .into_iter()
            .collect();
        let answer = json!({
            "id": subscription_id,
            "object": "subscription",
            "customer": CUSTOMER_ID,
            "status": status,
            "items": {"object": "list", "data": items},
        });
        client::fake()
            .with(
                &format!("{API}/subscriptions/{subscription_id}"),
                client::response().json(answer),
            )
            .prevent_stray_requests()
    }

    fn outcome(name: &str) -> (u16, Value) {
        (200, json!({ "outcome": name }))
    }

    #[laravel::test(app = billing_app)]
    async fn first_subscription_records_what_it_is_paid_until(app: Application) -> laravel::Result<()> {
        deal().await?;
        let stripe = stripe_says("sub_1", "active", Some(PERIOD_END));

        assert_eq!(
            subscription_changed(&app, "sub_1", CUSTOMER_ID).await,
            outcome("subscribed")
        );
        assert_eq!(the_deal().await?, deal_of("stripe", Some(at(PERIOD_END)), "sub_1"));
        let sent = stripe.sent();
        let read = sent
            .first()
            .ok_or_else(|| laravel::Error::msg("Stripe was not asked"))?;
        assert_eq!(read.method(), "GET");
        assert_eq!(read.header("authorization"), Some("Bearer sk_test_fake"));
        assert_eq!(read.header("stripe-account"), None, "Zagrajmy's own account");
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn renewal_moves_the_paid_date(app: Application) -> laravel::Result<()> {
        deal().await?;
        on_record(Some(at(PERIOD_END)), "sub_1", "stripe").await?;
        let next_year = PERIOD_END + 365 * 24 * 3600;
        let _stripe = stripe_says("sub_1", "active", Some(next_year));

        assert_eq!(
            subscription_changed(&app, "sub_1", CUSTOMER_ID).await,
            outcome("renewed")
        );
        assert_eq!(the_deal().await?, deal_of("stripe", Some(at(next_year)), "sub_1"));
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn live_subscription_without_a_period_keeps_the_date_on_record(app: Application) -> laravel::Result<()> {
        deal().await?;
        on_record(Some(at(PERIOD_END)), "sub_1", "stripe").await?;
        let _stripe = stripe_says("sub_1", "active", None);

        assert_eq!(
            subscription_changed(&app, "sub_1", CUSTOMER_ID).await,
            outcome("renewed")
        );
        assert_eq!(the_deal().await?, deal_of("stripe", Some(at(PERIOD_END)), "sub_1"));
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn cancelled_subscription_ends_the_deal_now(app: Application) -> laravel::Result<()> {
        deal().await?;
        on_record(Some(at(PERIOD_END)), "sub_1", "stripe").await?;
        let _stripe = stripe_says("sub_1", "canceled", Some(PERIOD_END));
        let before = Stamp::at(laravel::now().timestamp());

        assert_eq!(subscription_changed(&app, "sub_1", CUSTOMER_ID).await, outcome("ended"));
        let ended = the_deal().await?;
        let after = Stamp::at(laravel::now().timestamp());
        assert!(
            ended
                .paid_until
                .as_ref()
                .is_some_and(|until| *until >= before && *until <= after),
            "ended at the request's time: {ended:?}"
        );
        assert_eq!(ended.stripe_subscription_id, "sub_1");
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn subscription_that_ran_out_ends_the_deal_when_its_period_did(app: Application) -> laravel::Result<()> {
        deal().await?;
        on_record(Some(at(PERIOD_END)), "sub_1", "stripe").await?;
        let ran_out = laravel::now()
            .timestamp()
            .checked_sub(SignedDuration::from_hours(72))
            .map_err(|error| laravel::Error::msg(error.to_string()))?
            .as_second();
        let _stripe = stripe_says("sub_1", "unpaid", Some(ran_out));

        assert_eq!(subscription_changed(&app, "sub_1", CUSTOMER_ID).await, outcome("ended"));
        assert_eq!(the_deal().await?.paid_until, Some(Stamp::at(at(ran_out))));
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn late_event_for_a_live_subscription_still_records_what_stripe_says(
        app: Application,
    ) -> laravel::Result<()> {
        deal().await?;
        let _stripe = stripe_says("sub_1", "active", Some(PERIOD_END));
        let object = json!({"id": "sub_1", "object": "subscription", "customer": CUSTOMER_ID, "status": "incomplete"});

        let answer = post_hook(
            &app,
            "/hooks/stripe/billing",
            "customer.subscription.created",
            &object,
            BILLING_SECRET,
        )
        .await;
        assert_eq!(answer, outcome("subscribed"));
        assert_eq!(the_deal().await?.paid_until, Some(Stamp::at(at(PERIOD_END))));
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn new_subscription_after_a_lapse_takes_over(app: Application) -> laravel::Result<()> {
        deal().await?;
        // 2026-01-01 00:00 UTC.
        on_record(Some(at(1_767_225_600)), "sub_old", "stripe").await?;
        let _stripe = stripe_says("sub_new", "active", Some(PERIOD_END));

        assert_eq!(
            subscription_changed(&app, "sub_new", CUSTOMER_ID).await,
            outcome("subscribed")
        );
        assert_eq!(the_deal().await?, deal_of("stripe", Some(at(PERIOD_END)), "sub_new"));
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn an_older_subscription_ending_changes_nothing(app: Application) -> laravel::Result<()> {
        deal().await?;
        on_record(Some(at(PERIOD_END)), "sub_new", "stripe").await?;
        let _stripe = stripe_says("sub_old", "canceled", Some(PERIOD_END));

        assert_eq!(
            subscription_changed(&app, "sub_old", CUSTOMER_ID).await,
            outcome("stale")
        );
        assert_eq!(the_deal().await?, deal_of("stripe", Some(at(PERIOD_END)), "sub_new"));
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn deal_paid_by_transfer_is_left_alone(app: Application) -> laravel::Result<()> {
        deal().await?;
        let paid_until = laravel::now()
            .timestamp()
            .checked_add(SignedDuration::from_hours(200 * 24))
            .map_err(|error| laravel::Error::msg(error.to_string()))?;
        on_record(Some(paid_until), "", "manual").await?;
        let stripe = stripe_says("sub_1", "canceled", Some(PERIOD_END));

        assert_eq!(subscription_changed(&app, "sub_1", CUSTOMER_ID).await, outcome("stale"));
        assert_eq!(the_deal().await?, deal_of("manual", Some(paid_until), ""));
        assert!(stripe.sent().is_empty(), "Stripe is not asked");
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn unknown_customer_changes_nothing(app: Application) -> laravel::Result<()> {
        deal().await?;
        let _stripe = stripe_says("sub_1", "active", Some(PERIOD_END));

        assert_eq!(
            subscription_changed(&app, "sub_1", "cus_stranger").await,
            outcome("not_ours")
        );
        assert_eq!(the_deal().await?, deal_of("stripe", None, ""));
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn stripe_unreachable_asks_for_a_retry(app: Application) -> laravel::Result<()> {
        deal().await?;
        let _stripe = client::fake()
            .with(
                &format!("{API}/subscriptions/sub_1"),
                client::response()
                    .status(500)
                    .json(json!({"error": {"message": "down", "type": "api_error"}})),
            )
            .prevent_stray_requests();

        assert_eq!(
            subscription_changed(&app, "sub_1", CUSTOMER_ID).await,
            (503, json!({"error": "Stripe could not be reached; retry later."}))
        );
        assert_eq!(the_deal().await?, deal_of("stripe", None, ""));
        Ok(())
    }

    #[laravel::test(app = billing_app)]
    async fn subscription_checkout_and_one_off_invoice_are_left_alone(app: Application) -> laravel::Result<()> {
        deal().await?;
        let stripe = client::fake().prevent_stray_requests();
        let checkout = json!({
            "id": "cs_plan", "object": "checkout.session", "mode": "subscription", "payment_status": "paid",
            "customer": CUSTOMER_ID, "subscription": "sub_1",
        });
        let invoice = json!({"id": "in_1", "customer": CUSTOMER_ID});

        for (kind, object) in [("checkout.session.completed", checkout), ("invoice.paid", invoice)] {
            let answer = post_hook(&app, "/hooks/stripe/billing", kind, &object, BILLING_SECRET).await;
            assert_eq!(answer, outcome("not_ours"), "{kind}");
        }
        assert_eq!(the_deal().await?, deal_of("stripe", None, ""));
        assert!(stripe.sent().is_empty(), "Stripe is not asked");
        Ok(())
    }

    /// Each endpoint hears only its own secret, and nothing unsigned.
    #[laravel::test(app = billing_app)]
    async fn a_delivery_signed_with_another_secret_is_refused(app: Application) -> laravel::Result<()> {
        deal().await?;
        let stripe = client::fake().prevent_stray_requests();
        let object = json!({"id": "sub_1", "object": "subscription", "customer": CUSTOMER_ID});
        let refused = (400, json!({"error": "Invalid signature or payload."}));

        for (url, secret) in [
            ("/hooks/stripe/billing", CONNECT_SECRET),
            ("/hooks/stripe/billing", ""),
            ("/hooks/stripe/connect", BILLING_SECRET),
        ] {
            let answer = post_hook(&app, url, "customer.subscription.updated", &object, secret).await;
            assert_eq!(answer, refused, "{url} signed with {secret:?}");
        }
        assert_eq!(the_deal().await?, deal_of("stripe", None, ""));
        assert!(stripe.sent().is_empty(), "Stripe is not asked");
        Ok(())
    }
}
