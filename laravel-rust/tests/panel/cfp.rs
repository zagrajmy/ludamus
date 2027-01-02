use laravel::db;
use laravel::testing::prelude::*;

use super::{SESSION_KEY, count, insert_accepted_session, insert_category, insert_required_select, panel_app, seed};

#[laravel::test(app = panel_app)]
async fn a_binned_proposal_keeps_its_category(app: Application) -> laravel::Result<()> {
    let event = seed().await?.ours;
    let category = insert_category(event, "rpg").await?;
    let session = insert_accepted_session(event, "game").await?;
    db::query!("UPDATE session SET category_id = {category}, deleted_at = '2030-01-02 00:00:00' WHERE id = {session}")
        .update()
        .await?;

    let page = app
        .get("/panel/event/ours/cfp/")
        .cookie("sessionid", SESSION_KEY)
        .cookie("django_language", "en")
        .await;
    let props = page.assert_inertia();
    assert_eq!(
        props
            .prop("categories.0.undeletable")
            .and_then(serde_json::Value::as_str),
        Some("Has proposals")
    );
    assert_eq!(
        props.prop("categories.0.proposals").and_then(serde_json::Value::as_i64),
        Some(1)
    );
    app.post("/panel/event/ours/cfp/rpg/do/delete")
        .cookie("sessionid", SESSION_KEY)
        .await
        .assert_redirect_to("/panel/event/ours/cfp/");
    assert_eq!(
        count(
            "SELECT COUNT(*) FROM session WHERE category_id = $1 AND deleted_at IS NOT NULL",
            category
        )
        .await?,
        1
    );
    Ok(())
}

#[laravel::test(app = panel_app)]
async fn fields_append_to_each_category_and_the_category_can_reorder_them(app: Application) -> laravel::Result<()> {
    let event = seed().await?.ours;
    let busy = insert_category(event, "busy").await?;
    let empty = insert_category(event, "empty").await?;
    let genre = insert_required_select(event, busy).await?;
    db::query!(r#"UPDATE session_field_requirement SET "order" = 4 WHERE field_id = {genre}"#)
        .update()
        .await?;
    app.post("/panel/event/ours/cfp/session-fields/create/")
        .cookie("sessionid", SESSION_KEY)
        .form([
            ("name", "Tone"),
            ("question", "Tone?"),
            ("field_type", "select"),
            ("options", " Calm \n\nLoud"),
            (&format!("category_{busy}"), "required"),
            (&format!("category_{empty}"), "optional"),
        ])
        .await
        .assert_redirect_to("/panel/event/ours/cfp/session-fields/");
    let tone = count(
        "SELECT id FROM session_field WHERE event_id = $1 AND slug = 'tone'",
        event,
    )
    .await?;
    assert_eq!(
        count(
            r#"SELECT COUNT(*) FROM session_field_option WHERE field_id = $1 AND label = value
                         AND ((label = 'Calm' AND "order" = 0) OR (label = 'Loud' AND "order" = 1))"#,
            tone
        )
        .await?,
        2
    );
    assert_eq!(
        count(
            r#"SELECT COUNT(*) FROM session_field_requirement WHERE field_id = $1
                         AND ((is_required AND "order" = 5) OR (NOT is_required AND "order" = 1))"#,
            tone
        )
        .await?,
        2
    );

    app.post("/panel/event/ours/cfp/busy/")
        .cookie("sessionid", SESSION_KEY)
        .form([
            ("name", "busy"),
            ("min_participants_limit", "1"),
            ("max_participants_limit", "6"),
            (&format!("session_field_{tone}"), "optional"),
            (&format!("session_field_{genre}"), "required"),
            ("session_field_order", &format!("{tone},{genre}")),
        ])
        .await
        .assert_redirect_to("/panel/event/ours/cfp/");
    let ordered = db::query!(
        r#"SELECT COUNT(*) FROM session_field_requirement WHERE category_id = {busy}
             AND ((field_id = {tone} AND NOT is_required AND "order" = 0)
               OR (field_id = {genre} AND is_required AND "order" = 1))"#
    )
    .scalar::<i64>()
    .await?;
    assert_eq!(ordered, Some(2));
    Ok(())
}

#[laravel::test(app = panel_app)]
async fn personal_choices_keep_their_order_and_can_be_cleared(app: Application) -> laravel::Result<()> {
    let event = seed().await?.ours;
    app.post("/panel/event/ours/cfp/personal-data/create/")
        .cookie("sessionid", SESSION_KEY)
        .form([
            ("name", "Language"),
            ("question", "Language?"),
            ("field_type", "select"),
            ("options", " PL \nEN"),
        ])
        .await
        .assert_redirect_to("/panel/event/ours/cfp/personal-data/");
    let field = count("SELECT id FROM personal_data_field WHERE event_id = $1", event).await?;
    assert_eq!(
        count(
            r#"SELECT COUNT(*) FROM personal_data_field_option WHERE field_id = $1 AND label = value
                         AND ((label = 'PL' AND "order" = 0) OR (label = 'EN' AND "order" = 1))"#,
            field
        )
        .await?,
        2
    );
    app.post("/panel/event/ours/cfp/personal-data/language/edit/")
        .cookie("sessionid", SESSION_KEY)
        .form([
            ("name", "Language"),
            ("question", "Language?"),
            ("allow_custom", "on"),
            ("options", ""),
        ])
        .await
        .assert_redirect_to("/panel/event/ours/cfp/personal-data/");
    assert_eq!(
        count(
            "SELECT COUNT(*) FROM personal_data_field_option WHERE field_id = $1",
            field
        )
        .await?,
        0
    );
    Ok(())
}
