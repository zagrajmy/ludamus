//! Buying tickets end to end against a fake Stripe: the buy holds seats in a pending order and
//! hands the buyer to Checkout, the cancel link gives them back, the Connect webhook pays the
//! order once whatever order its events arrive in, and the panel's refund returns the money.
//!
//! The requests sent to Stripe are compared with what Django's own client sends for the same
//! order (`tests/fixtures/stripe_django_requests.json`, recorded from `StripeConnect` against a
//! local server). With `TEST_POSTGRES_URL` set the same tests run on Postgres, where only row
//! locks keep two buyers off the last seat.

#[cfg(test)]
mod support;

#[cfg(test)]
mod tickets {
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::http::client;
    use laravel::testing::TestResponse;
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};

    const SECRET: &str = "tickets-test-secret";
    const WEBHOOK_SECRET: &str = "whsec_tickets";
    const HOST: &str = "shop.test";
    const PASSWORD: &str = "pbkdf2_sha256$1$salt$hash";
    const RACERS: i64 = 6;
    const CHECKOUT: &str = "https://api.stripe.com/v1/checkout/sessions";
    const EXPIRE: &str = "https://api.stripe.com/v1/checkout/sessions/*/expire";
    const REFUNDS: &str = "https://api.stripe.com/v1/refunds";

    fn shop_app() -> Application {
        let database = crate::support::database("tickets", "&journal_mode=wal");
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("DJANGO_SECRET_KEY", SECRET.to_owned()),
                ("STRIPE_SECRET_KEY", "sk_test_fake".to_owned()),
                ("STRIPE_CONNECT_WEBHOOK_SECRET", WEBHOOK_SECRET.to_owned()),
                ("ROOT_DOMAIN", "zagrajmy.test".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create();
        crate::support::remember(app)
    }

    fn salted_hmac(salt: &str, value: &[u8]) -> Vec<u8> {
        let key = Sha256::digest(format!("{salt}{SECRET}").as_bytes());
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("HMAC takes a key of any length");
        mac.update(value);
        mac.finalize().into_bytes().to_vec()
    }

    fn hex(bytes: &[u8]) -> String {
        bytes
            .iter()
            .flat_map(|byte| [byte >> 4, byte & 0x0f])
            .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
            .collect()
    }

    fn session_data(user_id: i64) -> String {
        let auth_hash = hex(&salted_hmac(
            "django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash",
            PASSWORD.as_bytes(),
        ));
        let payload = format!(r#"{{"_auth_user_id":"{user_id}","_auth_user_hash":"{auth_hash}"}}"#);
        let value = format!("{}:1tUZ7a", URL_SAFE_NO_PAD.encode(payload));
        let signature = URL_SAFE_NO_PAD.encode(salted_hmac(
            "django.contrib.sessions.SessionStoresigner",
            value.as_bytes(),
        ));
        format!("{value}:{signature}")
    }

    fn session_key(user_id: i64) -> String {
        format!("buyer-{user_id}-session-key")
    }

    /// A sphere taking payments, one published event selling two ticket types, and the buyers;
    /// buyer 1 manages the sphere.
    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Shop', 'shop.test'), (2, 'Root', 'zagrajmy.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Shop', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE),
                    (2, 'Root', 2, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);
             INSERT INTO event (id, name, slug, description, start_time, end_time, sphere_id, cover_image, logo,
                   auto_confirm_sessions, use_session_cover_placeholders, use_participants_label,
                   cover_image_original_name, logo_original_name, address, visibility, publication_time)
             VALUES (1, 'Con', 'con', '', '2998-05-01 08:00:00', '2998-05-03 20:00:00', 1, '', '',
                   FALSE, FALSE, FALSE, '', '', '', 'public', '2000-01-01 00:00:00');
             INSERT INTO payout_account (stripe_account_id, details_submitted, charges_enabled, payouts_enabled,
                   creation_time, modification_time, sphere_id)
             VALUES ('acct_fake', TRUE, TRUE, TRUE, '2000-01-01 00:00:00', '2000-01-01 00:00:00', 1);
             INSERT INTO ticket_type (id, name, description, price, currency, quantity, sales_start, sales_end,
                   is_archived, \"order\", creation_time, modification_time, event_id)
             VALUES (1, 'Weekend pass', '', 12000, 'pln', NULL, NULL, NULL, FALSE, 0,
                     '2000-01-01 00:00:00', '2000-01-01 00:00:00', 1),
                    (2, 'Saturday only', '', 5000, 'pln', 1, NULL, NULL, FALSE, 1,
                     '2000-01-01 00:00:00', '2000-01-01 00:00:00', 1);"
        )
        .unprepared()
        .await?;
        for id in 1..=RACERS {
            let (email, username, key, data) = (
                if id == 1 {
                    "buyer@example.com".to_owned()
                } else {
                    format!("buyer{id}@shop.test")
                },
                format!("buyer{id}"),
                session_key(id),
                session_data(id),
            );
            db::query!(
                "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                       user_type, username, discord_username, avatar_url, claim_token, email_verified,
                       pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
                 VALUES ({id}, {PASSWORD}, FALSE, '2000-01-01 00:00:00', {email}, TRUE, FALSE, {username},
                       {username}, 'active', {username}, '', '', '', TRUE, '', '',
                       '00000000-0000-0000-0000-000000000000', 'en', 'gravatar', '')"
            )
            .insert()
            .await?;
            db::query!(
                "INSERT INTO django_session (session_key, session_data, expire_date)
                 VALUES ({key}, {data}, '2999-01-01 00:00:00')"
            )
            .insert()
            .await?;
        }
        db::query!("INSERT INTO sphere_managers (sphere_id, user_id, role) VALUES (1, 1, 'manager')")
            .insert()
            .await?;
        Ok(())
    }

    /// A Checkout Session for each request, numbered, as Stripe would answer.
    fn stripe() -> client::HttpFake {
        let made = std::sync::atomic::AtomicUsize::new(0);
        client::fake()
            .with(EXPIRE, json!({"id": "cs_expired", "object": "checkout.session"}))
            .with(CHECKOUT, move |_request: &client::Request| {
                let number = made.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                json!({
                    "id": format!("cs_fake_{number}"),
                    "object": "checkout.session",
                    "url": format!("https://checkout.stripe.test/c/cs_fake_{number}"),
                })
            })
            .with(REFUNDS, json!({"id": "re_fake", "object": "refund"}))
            .prevent_stray_requests()
    }

    async fn buy(app: &Application, user_id: Option<i64>, form: &[(&str, &str)]) -> TestResponse {
        let request = app.post("/event/con/tickets/do/buy").header("host", HOST);
        let request = match user_id {
            Some(id) => request.cookie("sessionid", session_key(id)),
            None => request.header("cf-connecting-ip", "203.0.113.7"),
        };
        request.form(form.to_vec()).await
    }

    async fn scalar(sql: &'static str) -> laravel::Result<i64> {
        Ok(db::default_connection()?
            .query(sql)
            .scalar::<i64>()
            .await?
            .unwrap_or_default())
    }

    async fn text(sql: &'static str) -> laravel::Result<String> {
        Ok(db::default_connection()?
            .query(sql)
            .scalar::<String>()
            .await?
            .unwrap_or_default())
    }

    /// Stripe's signature over `body`, as `stripe.WebhookSignature` checks it.
    fn signed(body: &str) -> String {
        let timestamp = laravel::now().timestamp().as_second();
        let mut mac = Hmac::<Sha256>::new_from_slice(WEBHOOK_SECRET.as_bytes()).expect("any key");
        mac.update(format!("{timestamp}.{body}").as_bytes());
        format!("t={timestamp},v1={}", hex(&mac.finalize().into_bytes()))
    }

    async fn deliver(app: &Application, kind: &str, object: Value) -> String {
        let body = json!({"type": kind, "account": "acct_fake", "data": {"object": object}}).to_string();
        let response = app
            .post("/hooks/stripe/connect")
            .header("stripe-signature", signed(&body))
            .header("content-type", "application/json")
            .body(body)
            .await;
        response.assert_status(200);
        response.json()["outcome"].as_str().unwrap_or_default().to_owned()
    }

    fn session(id: &str, payment_status: &str) -> Value {
        json!({"id": id, "object": "checkout.session", "mode": "payment", "payment_status": payment_status,
               "payment_intent": "pi_fake_1", "customer_details": {"email": "buyer@example.com"}})
    }

    /// The fixture's form with this run's order reference and expiry put back to Django's.
    fn as_django_sent(form: &[(String, String)], reference: &str, django_expiry: &str) -> Vec<(String, String)> {
        form.iter()
            .map(|(key, value)| {
                let value = if key == "expires_at" {
                    django_expiry.to_owned()
                } else {
                    value.replace(reference, "REF")
                };
                (key.clone(), value)
            })
            .collect()
    }

    fn sent_form(request: &client::Request) -> Vec<(String, String)> {
        url::form_urlencoded::parse(request.body()).into_owned().collect()
    }

    #[laravel::test(app = shop_app)]
    async fn a_buyer_goes_to_checkout_with_the_seats_held_as_django_asks_stripe(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        let http = stripe();

        let response = buy(
            &app,
            Some(1),
            &[("quantity-1", "2"), ("quantity-2", "1"), ("quantity-9", "")],
        )
        .await;

        response.assert_redirect_to("https://checkout.stripe.test/c/cs_fake_0");
        assert_eq!(
            text("SELECT status || ':' || stripe_checkout_session_id || ':' || CAST(total AS TEXT) || ':' || CAST(platform_fee AS TEXT) FROM ticket_order").await?,
            "pending:cs_fake_0:29000:1015"
        );
        assert_eq!(
            scalar("SELECT SUM(quantity) FROM ticket_order_line").await?,
            3,
            "two weekend passes and the one Saturday seat"
        );
        let reference = text("SELECT reference FROM ticket_order").await?;
        let django: Vec<Value> = serde_json::from_str(include_str!("fixtures/stripe_django_requests.json"))?;
        let expected = &django[0];
        let sent = http.sent();
        assert_eq!(sent.len(), 1);
        let request = &sent[0];
        assert_eq!(
            request.url(),
            format!(
                "https://api.stripe.com{}",
                expected["path"].as_str().unwrap_or_default()
            )
        );
        for header in ["stripe-account", "stripe-version", "content-type"] {
            assert_eq!(
                request.header(header).unwrap_or_default(),
                expected["headers"][header].as_str().unwrap_or_default(),
                "{header} as Django's SDK sends it"
            );
        }
        assert_eq!(request.header("authorization"), Some("Bearer sk_test_fake"));
        assert!(
            request.header("idempotency-key").is_some_and(|key| !key.is_empty()),
            "a key per POST, as the SDK adds"
        );
        let form = sent_form(request);
        let expiry = form
            .iter()
            .find(|(key, _)| key == "expires_at")
            .map_or_else(String::new, |(_, value)| value.clone());
        let hold = expiry
            .parse::<i64>()
            .unwrap_or_default()
            .saturating_sub(laravel::now().timestamp().as_second());
        assert!(
            (30 * 60..=31 * 60).contains(&hold),
            "the hold runs 31 minutes, past Stripe's 30-minute minimum: {hold}"
        );
        let django_form: Vec<(String, String)> = serde_json::from_value(expected["form"].clone())?;
        let django_expiry = django_form
            .iter()
            .find(|(key, _)| key == "expires_at")
            .map_or_else(String::new, |(_, value)| value.clone());
        assert_eq!(
            as_django_sent(&form, &reference, &django_expiry),
            django_form,
            "field for field, in Django's order"
        );

        let shop = app.get("/event/con/tickets/").header("host", HOST).await;
        shop.assert_successful();
        let inertia = shop.assert_inertia();
        assert_eq!(
            inertia.prop("page.offers.1.state"),
            Some(&json!("sold_out")),
            "the one Saturday seat is held"
        );
        Ok(())
    }

    #[laravel::test(app = shop_app)]
    async fn the_last_seat_goes_to_one_of_many_buyers_at_once(app: Application) -> laravel::Result<()> {
        seed().await?;
        if db::default_connection()?.driver() == db::Driver::Postgres {
            // NOTE: an order's write waits before it lands, so every racer counts the seats while
            // the first holder's write is still open: only the lock decides who gets the seat.
            db::default_connection()?
                .query(
                    "CREATE FUNCTION slow_hold() RETURNS trigger LANGUAGE plpgsql AS
                       $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$;
                     CREATE TRIGGER slow_hold BEFORE INSERT ON ticket_order
                       FOR EACH ROW EXECUTE FUNCTION slow_hold();",
                )
                .unprepared()
                .await?;
        }
        let http = stripe();
        let form = [("quantity-2", "1")];

        let responses = tokio::join!(
            buy(&app, Some(1), &form),
            buy(&app, Some(2), &form),
            buy(&app, Some(3), &form),
            buy(&app, Some(4), &form),
            buy(&app, Some(5), &form),
            buy(&app, Some(6), &form),
        );
        let to_checkout = [
            responses.0,
            responses.1,
            responses.2,
            responses.3,
            responses.4,
            responses.5,
        ]
        .iter()
        .filter(|response| {
            response
                .header("location")
                .is_some_and(|location| location.starts_with("https://checkout.stripe.test/"))
        })
        .count();

        assert_eq!(to_checkout, 1, "one buyer goes on to pay");
        assert_eq!(
            scalar("SELECT COALESCE(SUM(l.quantity), 0) FROM ticket_order_line l JOIN ticket_order o ON o.id = l.order_id WHERE o.status = 'pending'").await?,
            1,
            "one seat, one hold on it"
        );
        assert_eq!(http.sent().len(), 1, "Stripe is asked once");
        Ok(())
    }

    #[laravel::test(app = shop_app)]
    async fn a_failed_checkout_gives_the_seat_back(app: Application) -> laravel::Result<()> {
        seed().await?;
        let _http = client::fake().with(CHECKOUT, 500).prevent_stray_requests();

        buy(&app, Some(2), &[("quantity-2", "1")])
            .await
            .assert_redirect_to("/event/con/tickets/");

        assert_eq!(text("SELECT status FROM ticket_order").await?, "failed");
        let shop = app.get("/event/con/tickets/").header("host", HOST).await;
        assert_eq!(
            shop.assert_inertia().prop("page.offers.1.state"),
            Some(&json!("on_sale"))
        );
        Ok(())
    }

    #[laravel::test(app = shop_app)]
    async fn a_buy_out_of_bounds_holds_nothing_and_asks_stripe_nothing(app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = stripe();

        for form in [
            vec![("quantity-1", "0")],
            vec![("quantity-1", "11")],
            vec![("quantity-2", "2")],
            vec![("quantity-77", "1")],
            vec![("quantity-1", "-1")],
        ] {
            buy(&app, Some(2), &form)
                .await
                .assert_redirect_to("/event/con/tickets/");
        }

        assert_eq!(scalar("SELECT COUNT(*) FROM ticket_order").await?, 0);
        http.assert_nothing_sent();
        Ok(())
    }

    #[laravel::test(app = shop_app)]
    async fn a_guest_network_holds_three_orders_at_most(app: Application) -> laravel::Result<()> {
        seed().await?;
        let _http = stripe();

        for _ in 0..3 {
            let response = buy(&app, None, &[("quantity-1", "1")]).await;
            assert!(
                response
                    .header("location")
                    .is_some_and(|to| to.starts_with("https://checkout.stripe.test/"))
            );
        }
        buy(&app, None, &[("quantity-1", "1")])
            .await
            .assert_redirect_to("/event/con/tickets/");

        assert_eq!(
            scalar("SELECT COUNT(*) FROM ticket_order WHERE buyer_id IS NULL").await?,
            3
        );
        assert_eq!(
            scalar("SELECT COUNT(DISTINCT guest_client) FROM ticket_order WHERE LENGTH(guest_client) = 64").await?,
            1,
            "the network's key, never its address"
        );
        Ok(())
    }

    #[laravel::test(app = shop_app)]
    async fn leaving_checkout_expires_it_and_frees_the_seat_once(app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = stripe();
        buy(&app, Some(2), &[("quantity-2", "1")]).await;
        let reference = text("SELECT reference FROM ticket_order").await?;
        let cancel = format!("/event/con/tickets/orders/{reference}/do/cancel");

        app.get(&cancel)
            .header("host", HOST)
            .cookie("sessionid", session_key(3))
            .await
            .assert_status(404);
        app.get(&cancel)
            .header("host", HOST)
            .cookie("sessionid", session_key(2))
            .await
            .assert_redirect_to("/event/con/tickets/");
        app.get(&cancel)
            .header("host", HOST)
            .cookie("sessionid", session_key(2))
            .await
            .assert_redirect_to(format!("/event/con/tickets/orders/{reference}/"));

        assert_eq!(text("SELECT status FROM ticket_order").await?, "expired");
        let expiries = http
            .sent()
            .iter()
            .filter(|request| request.url().ends_with("/cs_fake_0/expire"))
            .count();
        assert_eq!(expiries, 1, "Stripe's session is expired once");
        let late = deliver(&app, "checkout.session.completed", session("cs_fake_0", "paid")).await;
        assert_eq!(late, "refunded", "money taken for an order given up on goes back");
        assert_eq!(
            scalar("SELECT COUNT(*) FROM ticket").await?,
            0,
            "no ticket for a seat that was let go"
        );
        assert_eq!(
            scalar("SELECT COUNT(*) FROM rust_job WHERE kind = 'stripe_refund'").await?,
            1
        );
        Ok(())
    }

    #[laravel::test(app = shop_app)]
    async fn a_payment_issues_its_tickets_once_whatever_the_order_of_stripes_events(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        let _http = stripe();
        buy(&app, Some(1), &[("quantity-1", "2")]).await;

        assert_eq!(
            deliver(&app, "checkout.session.completed", session("cs_fake_0", "unpaid")).await,
            "awaiting_payment"
        );
        let (first, second) = tokio::join!(
            deliver(
                &app,
                "checkout.session.async_payment_succeeded",
                session("cs_fake_0", "paid")
            ),
            deliver(
                &app,
                "checkout.session.async_payment_succeeded",
                session("cs_fake_0", "paid")
            ),
        );
        let mut outcomes: [String; 2] = (first, second).into();
        outcomes.sort();
        assert_eq!(
            outcomes,
            ["paid", "stale"],
            "one delivery pays, its duplicate finds it paid"
        );
        assert_eq!(
            deliver(&app, "checkout.session.expired", session("cs_fake_0", "unpaid")).await,
            "stale"
        );
        assert_eq!(
            deliver(
                &app,
                "checkout.session.async_payment_failed",
                session("cs_fake_0", "unpaid")
            )
            .await,
            "stale"
        );

        assert_eq!(text("SELECT status FROM ticket_order").await?, "paid");
        assert_eq!(
            scalar("SELECT COUNT(*) FROM ticket WHERE holder_id = 1").await?,
            2,
            "one ticket a seat"
        );
        assert_eq!(
            scalar("SELECT COUNT(*) FROM rust_job WHERE kind = 'mail'").await?,
            1,
            "the order's link is mailed once, as it leaves Checkout"
        );
        Ok(())
    }

    #[laravel::test(app = shop_app)]
    async fn the_panel_lists_the_newest_hundred_orders_but_counts_all_sales(app: Application) -> laravel::Result<()> {
        seed().await?;
        db::query!(
            "WITH RECURSIVE orders(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM orders WHERE id < 102)
             INSERT INTO ticket_order (id, reference, email, guest_client, status, currency, total, platform_fee,
                   stripe_account_id, stripe_checkout_session_id, stripe_payment_intent_id, hold_until,
                   creation_time, modification_time, event_id)
             SELECT id, 'order-' || id, 'buyer@example.com', '', CASE WHEN id = 102 THEN 'pending' ELSE 'paid' END,
                    'pln', CASE WHEN id = 101 THEN 17000 ELSE 12000 END, 0, 'acct_fake', '', '',
                    '2000-01-01', '2000-01-01', '2000-01-01', 1 FROM orders;
             INSERT INTO ticket_order_line (quantity, unit_price, order_id, ticket_type_id) VALUES (1, 5000, 101, 2);
             INSERT INTO ticket_order_line (quantity, unit_price, order_id, ticket_type_id)
             SELECT 1, 12000, id, 1 FROM ticket_order;"
        )
        .unprepared()
        .await?;

        let page = app
            .get("/panel/event/con/tickets/")
            .header("host", HOST)
            .cookie("sessionid", session_key(1))
            .await;
        page.assert_status(200);
        let props = page.assert_inertia().page().props.clone();
        let orders = props["orders"].as_array().expect("orders");
        assert_eq!(orders.len(), 100);
        assert_eq!(orders[0]["id"], 101);
        assert_eq!(
            orders[0]["lines"],
            json!([
                {"name": "Saturday only", "quantity": 1},
                {"name": "Weekend pass", "quantity": 1}
            ])
        );
        assert_eq!(orders[99]["id"], 2);
        assert_eq!(orders[99]["lines"], json!([{"name": "Weekend pass", "quantity": 1}]));
        assert_eq!(props["moreOrders"], true);
        assert_eq!(props["summary"]["tickets"], 102);
        Ok(())
    }

    #[laravel::test(app = shop_app)]
    async fn the_panel_refunds_a_paid_order_of_its_event_once(app: Application) -> laravel::Result<()> {
        seed().await?;
        let http = stripe();
        buy(&app, Some(2), &[("quantity-1", "1")]).await;
        deliver(&app, "checkout.session.completed", session("cs_fake_0", "paid")).await;
        let order = scalar("SELECT id FROM ticket_order").await?;
        let refund = format!("/panel/event/con/tickets/orders/{order}/do/refund");

        app.post(&refund)
            .header("host", HOST)
            .cookie("sessionid", session_key(1))
            .await
            .assert_redirect_to("/panel/event/con/tickets/");
        app.post(&refund)
            .header("host", HOST)
            .cookie("sessionid", session_key(1))
            .await
            .assert_redirect_to("/panel/event/con/tickets/");

        assert_eq!(text("SELECT status FROM ticket_order").await?, "refunded");
        let refunds: Vec<Vec<(String, String)>> = http
            .sent()
            .iter()
            .filter(|request| request.url() == REFUNDS)
            .map(sent_form)
            .collect();
        let django: Vec<Value> = serde_json::from_str(include_str!("fixtures/stripe_django_requests.json"))?;
        let django_refund: Vec<(String, String)> = serde_json::from_value(django[2]["form"].clone())?;
        assert_eq!(refunds.len(), 1, "the second click finds it refunded");
        assert_eq!(refunds[0], django_refund, "the form Django's refund sends");
        assert_eq!(
            deliver(
                &app,
                "charge.refunded",
                json!({"payment_intent": "pi_fake_1", "refunded": true})
            )
            .await,
            "stale"
        );
        Ok(())
    }
}
