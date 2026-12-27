//! The looking-for-group board (Django's `board/views.py` over `ListingService`): the tag
//! facets beside the board's results, and the header image a listing's author uploads.
//!
//! The facet tests read the page's props, which Django's `BoardSearchDTO` gives the template.
//! The upload tests name another author's listing or another sphere's host and check that
//! nothing is stored on disk or in the row.

#[cfg(test)]
mod support;

#[cfg(test)]
mod board {

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use hmac::{Hmac, KeyInit, Mac};
    use laravel::db;
    use laravel::http::client::Attachment;
    use laravel::testing::prelude::*;
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};

    const SECRET: &str = "board-test-secret";
    const HOST: &str = "board.test";
    const OTHER_HOST: &str = "other.test";
    const SESSION_KEY: &str = "author-session-key";
    const PASSWORD: &str = "pbkdf2_sha256$1$salt$hash";
    const AUTHOR: i64 = 1;
    const SOMEONE_ELSE: i64 = 2;

    /// A one-pixel PNG, the smallest image the upload check takes.
    const PNG: &str = "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63606060000000040001f61738550000000049454e44ae426082";

    // Tag ids: "Game system" holds Fantasy (D&D and Mörk Borg under it) and Sci-fi; "Length"
    // holds One-shot and Campaign; "Archive" holds a tag no listing picked.
    const FANTASY: i64 = 10;
    const DND: i64 = 11;
    const MORK: i64 = 12;
    const SCIFI: i64 = 13;
    const ONE_SHOT: i64 = 20;
    const CAMPAIGN: i64 = 21;
    const UNUSED: i64 = 30;

    fn board_app() -> Application {
        let database = crate::support::database("board", "");
        let media = format!("{}/media", database.mail_dir);
        let app = app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", format!("http://{HOST}")),
                ("DB_CONNECTION", database.connection),
                ("DATABASE_URL", database.url),
                ("MAIL_FILE_DIR", database.mail_dir),
                ("MEDIA_ROOT", media),
                ("DJANGO_SECRET_KEY", SECRET.to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
                ("MAIL_MAILER", "file".to_owned()),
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

    fn png() -> Vec<u8> {
        PNG.as_bytes()
            .chunks(2)
            .filter_map(|pair| std::str::from_utf8(pair).ok())
            .filter_map(|pair| u8::from_str_radix(pair, 16).ok())
            .collect()
    }

    /// What `django.contrib.sessions` stores for a signed-in user, signed as Django signs it.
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

    async fn insert_user(id: i64, name: &str) -> laravel::Result<()> {
        let email = format!("{name}@board.test");
        db::query!(
            "INSERT INTO \"user\" (id, password, is_superuser, date_joined, email, is_active, is_staff, name, slug,
                   user_type, username, discord_username, avatar_url, claim_token, email_verified,
                   pending_email, age_band, privacy_revision, language, avatar_source, uploaded_avatar)
             VALUES ({id}, {PASSWORD}, FALSE, '2030-01-01 00:00:00.000000', {email}, TRUE, FALSE, {name}, {name},
                   'active', {name}, '', '', '', TRUE, '', '', '00000000000000000000000000000000', 'en', 'gravatar', '')"
        )
        .insert()
        .await?;
        Ok(())
    }

    /// The root sphere on `board.test`, another on `other.test`, the author signed in, someone
    /// else, and the tags.
    async fn seed() -> laravel::Result<()> {
        crate::support::build_schema().await?;
        db::query!(
            "INSERT INTO django_site (id, name, domain) VALUES (1, 'Board', 'board.test'), (2, 'Other', 'other.test');
             INSERT INTO sphere (id, name, site_id, allow_facilitator_session_edit, logo, logo_original_name,
                   encounters_policy, event_cover_buttons_at_bottom, visibility, parley_enabled,
                   parley_events_enabled, parley_organizers_enabled, require_session_space)
             VALUES (1, 'Board', 1, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE),
                    (2, 'Other', 2, FALSE, '', '', 'disabled', FALSE, 'public', FALSE, FALSE, FALSE, FALSE);
             INSERT INTO tag_category (id, name, slug) VALUES (1, 'Game system', 'game-system'),
                    (2, 'Length', 'length'), (3, 'Archive', 'archive');
             INSERT INTO tag (id, name, slug, search_key, parent_id, category_id) VALUES
                    (10, 'Fantasy', 'fantasy', 'fantasy', NULL, 1),
                    (11, 'D&D', 'dnd', 'd&d', 10, 1),
                    (12, 'Mörk Borg', 'mork-borg', 'mork borg', 10, 1),
                    (13, 'Sci-fi', 'sci-fi', 'sci-fi', NULL, 1),
                    (20, 'One-shot', 'one-shot', 'one-shot', NULL, 2),
                    (21, 'Campaign', 'campaign', 'campaign', NULL, 2),
                    (30, 'Unused', 'unused', 'unused', NULL, 3);"
        )
        .unprepared()
        .await?;
        insert_user(AUTHOR, "author").await?;
        insert_user(SOMEONE_ELSE, "someone").await?;
        let data = session_data(AUTHOR);
        db::query!(
            "INSERT INTO django_session (session_key, session_data, expire_date)
             VALUES ({SESSION_KEY}, {data}, '2999-01-01 00:00:00.000000')"
        )
        .insert()
        .await?;
        Ok(())
    }

    async fn insert_listing(title: &str, (author, sphere): (i64, i64), tags: &[i64]) -> laravel::Result<i64> {
        let id = db::query!(
            "INSERT INTO listing (seeking, title, what, description, seats, medium, place, starts_at, when_text,
                   contact, status, opened_at, header_image, header_image_original_name, creation_time,
                   author_id, sphere_id, party_id)
             VALUES ('players', {title}, 'Dungeon', '', NULL, '', '', NULL, 'Fridays', 'email', 'open',
                   '2030-01-01 00:00:00', '', '', '2030-01-01 00:00:00', {author}, {sphere}, NULL)
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .unwrap_or_default();
        for tag in tags {
            db::query!("INSERT INTO listing_picked_tags (listing_id, tag_id) VALUES ({id}, {tag})")
                .insert()
                .await?;
        }
        Ok(id)
    }

    async fn party_formed(app: &Application, id: i64) -> Value {
        let page = app.get(format!("/board/{id}/")).await;
        page.assert_ok();
        page.assert_inertia().page().props["listing"]["card"]["partyFormed"].clone()
    }

    #[laravel::test(app = board_app)]
    async fn a_party_can_form_through_the_listing_or_any_of_its_responses(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_user(3, "another").await?;
        let listing = insert_listing("Dragons", (AUTHOR, 1), &[]).await?;
        let other = insert_listing("Stars", (AUTHOR, 1), &[]).await?;
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (1, 'Crew', '2030-01-01', 1, 'crew-token');
             INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_invites', 'invited', 2, 1);"
        )
        .unprepared()
        .await?;
        db::query!(
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id, user_id, party_id)
             VALUES ('', 'email', 'waiting', '', '2030-01-01', {listing}, 2, NULL),
                    ('', 'email', 'invited', '', '2030-01-01', {listing}, 3, 1),
                    ('', 'email', 'waiting', '', '2030-01-01', {other}, 2, NULL)"
        )
        .insert()
        .await?;
        assert_eq!(party_formed(&app, listing).await, false);
        db::query!("UPDATE party_membership SET status = 'active' WHERE member_id = 2")
            .update()
            .await?;
        assert_eq!(party_formed(&app, listing).await, true);
        assert_eq!(party_formed(&app, other).await, false);
        db::query!("UPDATE listing SET party_id = 1 WHERE id = {other}")
            .update()
            .await?;
        assert_eq!(party_formed(&app, other).await, true);
        Ok(())
    }

    /// Four open listings: D&D one-shot, Mörk Borg campaign, Sci-fi one-shot, and an untagged
    /// campaign. The board shows the newest first.
    async fn four_listings() -> laravel::Result<[i64; 4]> {
        Ok([
            insert_listing("Dragons", (AUTHOR, 1), &[DND, ONE_SHOT]).await?,
            insert_listing("Grim", (AUTHOR, 1), &[MORK, CAMPAIGN]).await?,
            insert_listing("Stars", (AUTHOR, 1), &[SCIFI, ONE_SHOT]).await?,
            insert_listing("Plain", (AUTHOR, 1), &[CAMPAIGN]).await?,
        ])
    }

    /// The board's props for a query string.
    async fn board(app: &Application, query: &str) -> Value {
        let response = app.get(format!("/board/?{query}")).await;
        response.assert_ok();
        let page = response.assert_inertia();
        json!({
            "facets": page.prop("facets").cloned().unwrap_or(Value::Null),
            "listings": page
                .prop("listings")
                .and_then(Value::as_array)
                .map(|cards| cards.iter().filter_map(|card| card.get("title").cloned()).collect::<Vec<_>>()),
            "filtered": page.prop("filtered").cloned().unwrap_or(Value::Null),
        })
    }

    fn facet(id: i64, name: &str, (count, selected, expanded): (i64, bool, bool), children: &[Value]) -> Value {
        json!({ "id": id, "name": name, "count": count, "selected": selected, "expanded": expanded, "children": children })
    }

    fn category(slug: &str, name: &str, tags: &[Value]) -> Value {
        json!({ "slug": slug, "name": name, "tags": tags })
    }

    #[laravel::test(app = board_app)]
    async fn board_cards_list_only_explicit_tags_in_name_order(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_listing("Dragons", (AUTHOR, 1), &[ONE_SHOT, DND]).await?;
        insert_listing("Plain", (AUTHOR, 1), &[]).await?;
        insert_listing("Elsewhere", (AUTHOR, 2), &[UNUSED]).await?;

        let response = app.get("/board/").await;
        let page = response.assert_inertia();
        let cards = page.prop("listings").and_then(Value::as_array).expect("board listings");
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0]["tags"], json!([]));
        assert_eq!(cards[1]["tags"], json!(["D&D", "One-shot"]));
        Ok(())
    }

    /// Django's `_BoardFacets`: each category's tags as a tree by name, a parent counting the
    /// listings under it, and a category that offers no choice (Archive's tag no listing picked)
    /// left out.
    #[laravel::test(app = board_app)]
    async fn the_board_offers_each_categorys_tags_with_counts(app: Application) -> laravel::Result<()> {
        seed().await?;
        four_listings().await?;
        insert_listing("Elsewhere", (AUTHOR, 2), &[UNUSED, DND]).await?;

        let page = board(&app, "").await;

        let game = category(
            "game-system",
            "Game system",
            &[
                facet(
                    FANTASY,
                    "Fantasy",
                    (2, false, false),
                    &[
                        facet(DND, "D&D", (1, false, false), &[]),
                        facet(MORK, "Mörk Borg", (1, false, false), &[]),
                    ],
                ),
                facet(SCIFI, "Sci-fi", (1, false, false), &[]),
            ],
        );
        let length = category(
            "length",
            "Length",
            &[
                facet(CAMPAIGN, "Campaign", (2, false, false), &[]),
                facet(ONE_SHOT, "One-shot", (2, false, false), &[]),
            ],
        );
        assert_eq!(page["facets"], json!([game, length]));
        assert_eq!(page["filtered"], json!(false));
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn a_later_page_has_sorted_card_tags_and_counts_other_pages(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_listing("Last page", (AUTHOR, 1), &[SCIFI, CAMPAIGN]).await?;
        for number in 1..=10 {
            insert_listing(&format!("Table {number}"), (SOMEONE_ELSE, 1), &[DND]).await?;
        }
        insert_listing("Elsewhere", (AUTHOR, 2), &[UNUSED]).await?;

        let response = app.get("/board/?page_size=10&page=2").await;
        response.assert_ok();
        let page = response.assert_inertia();
        let cards = page.prop("listings").and_then(Value::as_array).expect("board cards");
        assert_eq!(cards.len(), 1);
        let card = cards.first().expect("the oldest listing");
        assert_eq!(card["title"], "Last page");
        assert_eq!(card["tags"], json!(["Campaign", "Sci-fi"]));
        let first = board(&app, "page_size=10").await;
        assert_eq!(page.prop("facets"), Some(&first["facets"]));
        assert_eq!(first["facets"][0]["tags"][0]["count"], 10);

        let empty = board(&app, &format!("q=missing&tag={UNUSED}")).await;
        assert_eq!(empty["listings"], json!([]));
        assert_eq!(
            empty["facets"],
            json!([category(
                "archive",
                "Archive",
                &[facet(UNUSED, "Unused", (0, true, false), &[])]
            )])
        );
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn a_tag_on_a_closed_listing_follows_the_closed_filter(app: Application) -> laravel::Result<()> {
        seed().await?;
        let closed = insert_listing("Closed", (AUTHOR, 1), &[SCIFI]).await?;
        let draft = insert_listing("Unpublished", (AUTHOR, 1), &[SCIFI]).await?;
        insert_listing("Open", (AUTHOR, 1), &[DND]).await?;
        db::query!("UPDATE listing SET status = 'closed' WHERE id = {closed}")
            .update()
            .await?;
        db::query!("UPDATE listing SET status = 'draft' WHERE id = {draft}")
            .update()
            .await?;

        let hidden = board(&app, &format!("tag={SCIFI}")).await;
        assert_eq!(hidden["listings"], json!([]));
        let shown = board(&app, &format!("closed=1&tag={SCIFI}")).await;
        assert_eq!(shown["listings"], json!(["Closed"]));
        Ok(())
    }

    /// Picking a tag keeps the listings that carry it or a tag under it; the picked category
    /// still counts against every listing, so its other tags stay on offer, while another
    /// category counts only against what the pick leaves and drops when that leaves no choice.
    #[laravel::test(app = board_app)]
    async fn a_picked_tag_narrows_the_board_and_the_other_categories(app: Application) -> laravel::Result<()> {
        seed().await?;
        four_listings().await?;

        let parent = board(&app, &format!("tag={FANTASY}")).await;
        assert_eq!(parent["listings"], json!(["Grim", "Dragons"]));
        assert_eq!(parent["filtered"], json!(true));

        let child = board(&app, &format!("tag={DND}")).await;
        assert_eq!(child["listings"], json!(["Dragons"]));
        let game = category(
            "game-system",
            "Game system",
            &[
                facet(
                    FANTASY,
                    "Fantasy",
                    (2, false, true),
                    &[
                        facet(DND, "D&D", (1, true, false), &[]),
                        facet(MORK, "Mörk Borg", (1, false, false), &[]),
                    ],
                ),
                facet(SCIFI, "Sci-fi", (1, false, false), &[]),
            ],
        );
        assert_eq!(
            child["facets"],
            json!([game]),
            "Length offers one-shot alone: no choice"
        );

        let both = board(&app, &format!("tag={DND}&tag={ONE_SHOT}")).await;
        assert_eq!(both["listings"], json!(["Dragons"]));
        let narrowed_game = category(
            "game-system",
            "Game system",
            &[
                facet(
                    FANTASY,
                    "Fantasy",
                    (1, false, true),
                    &[facet(DND, "D&D", (1, true, false), &[])],
                ),
                facet(SCIFI, "Sci-fi", (1, false, false), &[]),
            ],
        );
        let length = category(
            "length",
            "Length",
            &[facet(ONE_SHOT, "One-shot", (1, true, false), &[])],
        );
        assert_eq!(both["facets"], json!([narrowed_game, length]));
        Ok(())
    }

    /// Two tags of one category find either; a pick that leaves nothing still counts as a filter,
    /// so the board offers to clear it, and a picked tag with no listing stays on offer.
    #[laravel::test(app = board_app)]
    async fn tags_of_one_category_find_either_and_an_empty_pick_is_a_filter(app: Application) -> laravel::Result<()> {
        seed().await?;
        four_listings().await?;

        let either = board(&app, &format!("tag={MORK}&tag={SCIFI}")).await;
        assert_eq!(either["listings"], json!(["Stars", "Grim"]));

        let none = board(&app, &format!("tag={SCIFI}&tag={CAMPAIGN}")).await;
        assert_eq!(none["listings"], json!([]));
        assert_eq!(none["filtered"], json!(true));

        let unused = board(&app, &format!("tag={UNUSED}")).await;
        assert_eq!(unused["listings"], json!([]));
        assert_eq!(
            unused["facets"].as_array().and_then(|facets| facets.first()).cloned(),
            Some(category(
                "archive",
                "Archive",
                &[facet(UNUSED, "Unused", (0, true, false), &[])]
            ))
        );
        Ok(())
    }

    /// Django's `clean_tag`: a value that is not a whole number is dropped, not reported; the
    /// facets count only what search and the other filters leave.
    #[laravel::test(app = board_app)]
    async fn the_facets_follow_the_search_and_ignore_a_garbled_tag(app: Application) -> laravel::Result<()> {
        seed().await?;
        four_listings().await?;

        let garbled = board(&app, "tag=abc&tag=-1").await;
        assert_eq!(garbled["listings"], json!(["Plain", "Stars", "Grim", "Dragons"]));
        assert_eq!(garbled["filtered"], json!(false));

        let searched = board(&app, "q=dragons").await;
        assert_eq!(searched["listings"], json!(["Dragons"]));
        assert_eq!(searched["facets"], json!([]), "one listing offers no choice");
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn my_listings_keep_the_authors_own_tags_in_name_order(app: Application) -> laravel::Result<()> {
        seed().await?;
        let draft = insert_listing("Draft", (AUTHOR, 1), &[ONE_SHOT, DND]).await?;
        db::query!("UPDATE listing SET status = 'draft', opened_at = NULL WHERE id = {draft}")
            .update()
            .await?;
        insert_listing("Someone else", (SOMEONE_ELSE, 1), &[UNUSED]).await?;
        insert_listing("Elsewhere", (AUTHOR, 2), &[MORK]).await?;
        insert_listing("Plain", (AUTHOR, 1), &[]).await?;

        let response = app.get("/board/mine/").cookie("sessionid", SESSION_KEY).await;
        let page = response.assert_inertia();
        let listings = page.prop("listings").and_then(Value::as_array).expect("my listings");
        assert_eq!(listings.len(), 2);
        assert_eq!(listings[0]["title"], "Plain");
        assert_eq!(listings[0]["tags"], json!([]));
        assert_eq!(listings[1]["title"], "Draft");
        assert_eq!(listings[1]["tags"], json!(["D&D", "One-shot"]));
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn my_listings_need_no_tag_lookup_when_empty(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_listing("Someone else", (SOMEONE_ELSE, 1), &[DND]).await?;
        db::query!("ALTER TABLE listing_picked_tags RENAME TO unavailable_tags")
            .unprepared()
            .await?;

        let response = app.get("/board/mine/").cookie("sessionid", SESSION_KEY).await;
        assert_eq!(response.assert_inertia().prop("listings"), Some(&json!([])));
        Ok(())
    }

    /// A party invited through another response counts only on that same listing.
    #[laravel::test(app = board_app)]
    async fn response_tabs_scope_joined_parties_to_the_requested_listing(app: Application) -> laravel::Result<()> {
        seed().await?;
        insert_user(3, "invited").await?;
        let first = insert_listing("First", (AUTHOR, 1), &[]).await?;
        let second = insert_listing("Second", (AUTHOR, 1), &[]).await?;
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (7, 'Friday', '2030-01-01', 1, 'friday')"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_invites', 'active', 2, 7)"
        )
        .insert()
        .await?;
        db::query!(
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id, user_id, party_id)
             VALUES ('Hi', 'email', 'waiting', '', '2030-01-02', {first}, 2, NULL),
                    ('Hi', 'email', 'waiting', '', '2030-01-02', {second}, 2, NULL),
                    ('Hey', 'email', 'invited', '', '2030-01-02', {second}, 3, 7)"
        )
        .insert()
        .await?;

        for (id, tab, joined) in [(first, "waiting", 0), (second, "joined", 1), (first, "waiting", 0)] {
            let response = app
                .get(format!("/board/{id}/responses/?tab={tab}"))
                .cookie("sessionid", SESSION_KEY)
                .await;
            response.assert_ok();
            let page = response.assert_inertia();
            assert_eq!(page.prop("counts.joined"), Some(&json!(joined)));
            assert_eq!(page.prop("counts.waiting"), Some(&json!(1)));
            assert_eq!(page.prop("responses.0.userName"), Some(&json!("someone")));
            assert_eq!(page.prop("responses.0.stage"), Some(&json!(tab)));
        }
        Ok(())
    }

    /// The files stored under one folder of the test's `MEDIA_ROOT`.
    async fn media_files(folder: &str) -> laravel::Result<Vec<String>> {
        let root = format!("{}/media/{folder}", crate::support::mail_dir().await?);
        Ok(std::fs::read_dir(root).map_or_else(
            |_| Vec::new(),
            |entries| {
                entries
                    .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
                    .collect()
            },
        ))
    }

    #[derive(db::FromRow)]
    struct ListingFiles {
        header_image: String,
        header_image_original_name: String,
        title: String,
    }

    async fn header(id: i64) -> laravel::Result<ListingFiles> {
        Ok(
            db::query!("SELECT header_image, header_image_original_name, title FROM listing WHERE id = {id}")
                .select_one_as::<ListingFiles>()
                .await?
                .expect("the listing is there"),
        )
    }

    fn listing_form(title: &str) -> Vec<(&'static str, String)> {
        vec![
            ("seeking", "players".to_owned()),
            ("title", title.to_owned()),
            ("what", "Dungeon".to_owned()),
            ("when_text", "Fridays".to_owned()),
            ("contact", "email".to_owned()),
        ]
    }

    /// Django's `cover_image_field` on `ListingForm`: the picked image is stored under
    /// `listings/` with its own name kept, and the listing's page shows it.
    #[laravel::test(app = board_app)]
    async fn the_author_adds_a_header_image_the_listing_shows(app: Application) -> laravel::Result<()> {
        seed().await?;

        app.post("/board/create/")
            .cookie("sessionid", SESSION_KEY)
            .attach("header_image", Attachment::from_data(png(), "cover.png"))
            .form(listing_form("With a header"))
            .await
            .assert_redirect();
        let id = db::query!("SELECT id FROM listing WHERE title = 'With a header'")
            .scalar::<i64>()
            .await?
            .expect("the listing is saved");

        let stored = header(id).await?;
        assert!(stored.header_image.starts_with("listings/"), "{}", stored.header_image);
        let extension = std::path::Path::new(&stored.header_image).extension();
        assert!(
            extension.is_some_and(|extension| extension.eq_ignore_ascii_case("png")),
            "{}",
            stored.header_image
        );
        assert_eq!(stored.header_image_original_name, "cover.png");
        assert_eq!(media_files("listings").await?.len(), 1);

        let detail = app.get(format!("/board/{id}/")).cookie("sessionid", SESSION_KEY).await;
        let page = detail.assert_inertia();
        assert_eq!(
            page.prop("listing.headerImageUrl").and_then(Value::as_str),
            Some(format!("/media/{}", stored.header_image).as_str())
        );
        let edit = app
            .get(format!("/board/{id}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .await;
        let form = edit.assert_inertia();
        assert_eq!(
            form.prop("values.headerImageName").and_then(Value::as_str),
            Some("cover.png")
        );
        Ok(())
    }

    /// A header image Django stored is the listing's header here too; one without shows none.
    #[laravel::test(app = board_app)]
    async fn a_header_image_django_stored_is_shown(app: Application) -> laravel::Result<()> {
        seed().await?;
        let with = insert_listing("Stored by Django", (AUTHOR, 1), &[]).await?;
        db::query!(
            "UPDATE listing SET header_image = 'listings/0123abcd.webp', header_image_original_name = 'dragon.webp'
              WHERE id = {with}"
        )
        .update()
        .await?;
        let without = insert_listing("No header", (AUTHOR, 1), &[]).await?;

        let shown = app.get(format!("/board/{with}/")).await;
        assert_eq!(
            shown
                .assert_inertia()
                .prop("listing.headerImageUrl")
                .and_then(Value::as_str),
            Some("/media/listings/0123abcd.webp")
        );
        let bare = app.get(format!("/board/{without}/")).await;
        assert_eq!(bare.assert_inertia().prop("listing.headerImageUrl"), Some(&Value::Null));
        Ok(())
    }

    /// The upload belongs to the author's own listing on the root sphere: another author's
    /// listing, or the board asked for on another sphere's host, is a 404 that stores nothing,
    /// while the same upload on the author's own listing is stored.
    #[laravel::test(app = board_app)]
    async fn an_upload_reaches_only_the_authors_own_listing(app: Application) -> laravel::Result<()> {
        seed().await?;
        let foreign = insert_listing("Theirs", (SOMEONE_ELSE, 1), &[]).await?;

        app.post(format!("/board/{foreign}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .attach("header_image", Attachment::from_data(png(), "cover.png"))
            .form(listing_form("Taken over"))
            .await
            .assert_status(404);
        app.post(format!("http://{OTHER_HOST}/board/create/"))
            .cookie("sessionid", SESSION_KEY)
            .attach("header_image", Attachment::from_data(png(), "cover.png"))
            .form(listing_form("Off the root"))
            .await
            .assert_status(404);

        let theirs = header(foreign).await?;
        assert_eq!((theirs.header_image.as_str(), theirs.title.as_str()), ("", "Theirs"));
        let listings = db::query!("SELECT COUNT(*) FROM listing").scalar::<i64>().await?;
        assert_eq!(listings, Some(1));
        assert_eq!(media_files("listings").await?, Vec::<String>::new());

        let own = insert_listing("Mine", (AUTHOR, 1), &[]).await?;
        app.post(format!("/board/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .attach("header_image", Attachment::from_data(png(), "cover.png"))
            .form(listing_form("Mine"))
            .await
            .assert_redirect_to(format!("/board/{own}/"));
        let mine = header(own).await?;
        assert_eq!(
            media_files("listings").await?.len(),
            1,
            "the author's own edit stores it"
        );
        assert_eq!(mine.header_image_original_name, "cover.png");
        assert_eq!(header(foreign).await?.header_image, "");
        Ok(())
    }

    /// A file that is not an image is refused with the field's error and stored nowhere; the
    /// remove box clears the stored header, and an edit without either keeps it.
    #[laravel::test(app = board_app)]
    async fn an_edit_refuses_a_non_image_and_clears_on_request(app: Application) -> laravel::Result<()> {
        seed().await?;
        let own = insert_listing("Mine", (AUTHOR, 1), &[]).await?;
        db::query!(
            "UPDATE listing SET header_image = 'listings/kept.png', header_image_original_name = 'kept.png'
              WHERE id = {own}"
        )
        .update()
        .await?;

        app.post(format!("/board/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .attach(
                "header_image",
                Attachment::from_data(b"not an image".to_vec(), "notes.png"),
            )
            .form(listing_form("Mine"))
            .await
            .assert_invalid(&["header_image"]);
        assert_eq!(media_files("listings").await?, Vec::<String>::new());

        app.post(format!("/board/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form(listing_form("Mine, renamed"))
            .await
            .assert_redirect_to(format!("/board/{own}/"));
        assert_eq!(header(own).await?.header_image, "listings/kept.png");

        let mut clear = listing_form("Mine, renamed");
        clear.push(("header_image-clear", "on".to_owned()));
        app.post(format!("/board/{own}/edit/"))
            .cookie("sessionid", SESSION_KEY)
            .form(clear)
            .await
            .assert_redirect_to(format!("/board/{own}/"));
        let cleared = header(own).await?;
        assert_eq!(
            (
                cleared.header_image.as_str(),
                cleared.header_image_original_name.as_str()
            ),
            ("", "")
        );
        Ok(())
    }

    #[laravel::test(app = board_app)]
    async fn party_listings_include_both_sources_once_and_only_share_joined_contacts(
        app: Application,
    ) -> laravel::Result<()> {
        seed().await?;
        insert_user(3, "waiting").await?;
        db::query!(
            "INSERT INTO party (id, name, created_at, leader_id, invite_token)
             VALUES (1, 'Crew', '2030-01-01', 1, 'crew'), (2, 'Other', '2030-01-01', 2, 'other');
             INSERT INTO party_membership (consent_mode, status, member_id, party_id)
             VALUES ('accept_invites', 'active', 2, 1);"
        )
        .unprepared()
        .await?;
        let [direct, both, indirect, draft] = four_listings().await?;
        let other = insert_listing("Elsewhere", (SOMEONE_ELSE, 1), &[]).await?;
        db::query!(
            "UPDATE listing SET party_id = CASE WHEN id = {other} THEN 2 ELSE 1 END
              WHERE id IN ({direct}, {both}, {draft}, {other})"
        )
        .update()
        .await?;
        db::query!("UPDATE listing SET status = 'draft', opened_at = NULL WHERE id = {draft}")
            .update()
            .await?;
        db::query!("UPDATE listing SET status = 'closed', opened_at = '2030-02-01' WHERE id = {both}")
            .update()
            .await?;
        db::query!("UPDATE listing SET opened_at = '2030-03-01' WHERE id = {indirect}")
            .update()
            .await?;
        db::query!(
            "INSERT INTO listing_response (message, contact, status, decline_message, creation_time, listing_id, user_id, party_id)
             VALUES ('Yes', 'email', 'invited', '', '2030-02-02', {both}, 2, 1),
                    ('Yes', 'email', 'invited', '', '2030-03-02', {indirect}, 3, 1)"
        )
        .insert()
        .await?;

        let response = app
            .get("/crowd/profile/parties/1/")
            .cookie("sessionid", SESSION_KEY)
            .await;
        let page = response.assert_inertia();
        assert_eq!(
            page.prop("listings"),
            Some(&json!([
                {"id": indirect, "title": "Stars"},
                {"id": both, "title": "Grim"},
                {"id": direct, "title": "Dragons"}
            ]))
        );
        assert_eq!(
            page.prop("contacts"),
            Some(&json!([
                {"userId": SOMEONE_ELSE, "contact": {"contact": "email", "address": "someone@board.test"}}
            ]))
        );
        app.get("/crowd/profile/parties/2/")
            .cookie("sessionid", SESSION_KEY)
            .await
            .assert_status(404);
        Ok(())
    }
}
