//! Which targets each organizer grant may supply, independently of the holder's other roles.

use laravel::db;
use laravel::testing::TestResponse;
use laravel::testing::prelude::*;
use serde_json::{Value, json};

use super::{
    HOST, MAINTAINER, MANAGER, STRANGER, call, count, event_name, insert_category, insert_event, insert_space, mcp_app,
    organizer_token, outcome, seed, space_count, sphere_state, token,
};

fn sphere_organizer_token(user_id: i64, sphere_id: i64) -> String {
    token(&json!({ "user_id": user_id, "scope": "sphere_organizer", "sphere_id": sphere_id }))
}

fn manager_grants(event_id: i64) -> [String; 2] {
    [
        format!("Bearer {}", organizer_token(MANAGER, 1, event_id)),
        format!("Bearer {}", sphere_organizer_token(MANAGER, 1)),
    ]
}

async fn tool(app: &Application, bearer: &str, name: &str, args: Value) -> TestResponse {
    app.post("/mcp/organizer/")
        .header("Authorization", bearer)
        .json(call(name, &args))
        .await
}

#[laravel::test(app = mcp_app)]
async fn list_events_ignores_unrelated_extra_arguments(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    for bearer in manager_grants(events.ours) {
        let response = tool(&app, &bearer, "list_events", json!({ "client_note": "ignored" })).await;
        let listed = outcome(&response.assert_json_path("result.isError", false).json());
        assert_eq!(listed.as_array().map(Vec::len), Some(1));
        assert_eq!(listed[0]["slug"], "ours");
    }
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn organizer_reads_reject_undeclared_targets_even_when_the_ids_match(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    for bearer in manager_grants(events.ours) {
        for args in [json!({ "sphere_id": 1 }), json!({ "event_id": events.ours })] {
            tool(&app, &bearer, "list_events", args)
                .await
                .assert_json_path("result.isError", true);
        }
        tool(
            &app,
            &bearer,
            "list_spaces",
            json!({ "event_id": events.ours, "sphere_id": 1 }),
        )
        .await
        .assert_json_path("result.isError", true);
    }
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn both_grants_can_read_another_event_in_the_same_sphere(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let second = insert_event(1, "second").await?;
    insert_space(second, "Hall").await?;
    for bearer in manager_grants(events.ours) {
        let response = tool(&app, &bearer, "list_spaces", json!({ "event_id": second })).await;
        let spaces = outcome(&response.assert_json_path("result.isError", false).json());
        assert_eq!(spaces[0]["name"], "Hall");
        tool(&app, &bearer, "list_spaces", json!({ "event_id": events.foreign }))
            .await
            .assert_json_path("result.content.0.text", "Resource not found");
    }
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn nested_extras_do_not_retarget_a_session_import(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let category = insert_category(events.ours, "rpg").await?;
    let bearer = format!("Bearer {}", sphere_organizer_token(MANAGER, 1));
    let args = json!({
        "event_id": events.ours,
        "sessions": [{
            "source_row_id": "row-1", "title": "Smoki", "category_id": category,
            "client_note": "ignored", "sphere_id": 2, "event_id": events.foreign
        }]
    });
    tool(&app, &bearer, "create_sessions", args)
        .await
        .assert_json_path("result.isError", false);
    let rows = "SELECT COUNT(*) FROM session WHERE event_id = $1";
    assert_eq!(count(rows, events.ours).await?, 1);
    assert_eq!(count(rows, events.foreign).await?, 0);
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn an_organizer_token_reaches_only_its_own_sphere(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let bearer = format!("Bearer {}", organizer_token(MANAGER, 1, events.ours));

    for slug in ["ours", "ou\0rs"] {
        tool(&app, &bearer, "get_event", json!({ "slug": slug }))
            .await
            .assert_ok()
            .assert_json_path("result.isError", false);
    }
    tool(&app, &bearer, "get_event", json!({ "slug": "theirs" }))
        .await
        .assert_json_path("result.isError", true)
        .assert_json_path("result.content.0.text", "Resource not found");
    for name in [
        "list_spaces",
        "list_time_slots",
        "list_tracks",
        "list_proposal_categories",
        "list_personal_data_fields",
        "list_sessions",
        "list_facilitators",
        "list_maps",
    ] {
        tool(&app, &bearer, name, json!({ "event_id": events.foreign }))
            .await
            .assert_json_path("result.isError", true)
            .assert_json_path("result.content.0.text", "Resource not found");
    }
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn a_token_that_no_longer_stands_is_refused(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    for stale in [
        organizer_token(STRANGER, 1, events.ours),
        organizer_token(MANAGER, 1, events.foreign),
        organizer_token(MANAGER, 2, events.foreign),
        token(&json!({ "user_id": MAINTAINER })),
    ] {
        app.post("/mcp/organizer/")
            .header("Authorization", format!("Bearer {stale}"))
            .json(&ping)
            .await
            .assert_status(401)
            .assert_header_contains(
                "www-authenticate",
                "/.well-known/oauth-protected-resource/mcp/organizer",
            );
    }
    app.post("/mcp/")
        .header(
            "Authorization",
            format!("Bearer {}", token(&json!({ "user_id": MANAGER }))),
        )
        .json(&ping)
        .await
        .assert_status(401);
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn sphere_organizer_requires_an_explicit_grant_and_current_access(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    let request = |host: &str, signed: &str| {
        app.post("/mcp/organizer/")
            .header("Host", host)
            .header("Authorization", format!("Bearer {signed}"))
            .json(&ping)
    };
    let manager = sphere_organizer_token(MANAGER, 1);
    let superuser = sphere_organizer_token(MAINTAINER, 1);
    request(HOST, &manager).await.assert_ok();
    request(HOST, &superuser).await.assert_ok();
    request("other.test", &superuser).await.assert_status(401);
    request("other.test", &organizer_token(MANAGER, 1, events.ours))
        .await
        .assert_status(401);
    app.post("/mcp/")
        .header("Authorization", format!("Bearer {superuser}"))
        .json(&ping)
        .await
        .assert_status(401);
    for refused in [
        sphere_organizer_token(STRANGER, 1),
        token(&json!({ "scope": "organizer", "user_id": MANAGER, "sphere_id": 1 })),
        token(&json!({ "scope": "sphere_organizer", "user_id": MANAGER })),
        token(&json!({ "scope": "sphere_organizer", "user_id": MANAGER, "sphere_id": 1, "event_id": null })),
        token(&json!({ "scope": "sphere_organizer", "user_id": MANAGER, "sphere_id": 1, "event_id": events.ours })),
    ] {
        request(HOST, &refused).await.assert_status(401);
    }
    db::query!("DELETE FROM sphere_managers WHERE user_id = {MANAGER}")
        .delete()
        .await?;
    db::query!("UPDATE \"user\" SET is_active = FALSE WHERE id = {MAINTAINER}")
        .update()
        .await?;
    request(HOST, &manager).await.assert_status(401);
    request(HOST, &superuser).await.assert_status(401);
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn sphere_organizer_lists_only_organizer_tools_with_explicit_events(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let bearer = format!("Bearer {}", sphere_organizer_token(MAINTAINER, 1));
    let list = |authorization: &str| {
        app.post("/mcp/organizer/")
            .header("Authorization", authorization)
            .json(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }))
    };
    let legacy = list(&format!("Bearer {}", organizer_token(MANAGER, 1, events.ours)))
        .await
        .json();
    let listed = list(&bearer).await.json();
    let tools = listed["result"]["tools"].as_array().expect("organizer catalog");
    let original = legacy["result"]["tools"].as_array().expect("event catalog");
    assert_eq!(
        tools.iter().map(|tool| &tool["name"]).collect::<Vec<_>>(),
        original
            .iter()
            .map(|tool| &tool["name"])
            .filter(|name| *name != "get_current_event")
            .collect::<Vec<_>>()
    );
    for tool in tools {
        let schema = &tool["inputSchema"];
        assert!(schema["properties"].get("sphere_id").is_none(), "{tool}");
        if matches!(
            tool["name"].as_str(),
            Some("update_event" | "create_space" | "get_konwencik_settings" | "list_spaces")
        ) {
            assert_eq!(schema["properties"]["event_id"]["type"], "integer");
            assert!(
                schema["required"]
                    .as_array()
                    .is_some_and(|keys| keys.contains(&json!("event_id"))),
                "{tool}"
            );
        }
    }
    for name in ["get_current_event", "list_spheres", "set_user_staff", "hard_delete"] {
        tool(&app, &bearer, name, json!({}))
            .await
            .assert_json_path("error.code", -32602);
    }
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn sphere_organizer_selects_an_event_per_call_but_legacy_tokens_stay_bound(
    app: Application,
) -> laravel::Result<()> {
    let events = seed().await?;
    let second = insert_event(1, "second").await?;
    let [legacy, bearer] = manager_grants(events.ours);
    tool(&app, &bearer, "get_sphere", json!({}))
        .await
        .assert_json_path("result.isError", false);
    let response = tool(&app, &bearer, "list_events", json!({})).await;
    let listed = outcome(&response.assert_json_path("result.isError", false).json());
    let rows = listed.as_array().expect("list_events returns an array");
    assert_eq!(rows.len(), 2);
    for (slug, name) in [("ours", "First"), ("second", "Second")] {
        let event = rows
            .iter()
            .find(|row| row["slug"] == slug)
            .expect("event in this sphere");
        let event_id = event["pk"].as_i64().expect("list_events returns a write target");
        tool(
            &app,
            &bearer,
            "update_event",
            json!({ "event_id": event_id, "name": name }),
        )
        .await
        .assert_json_path("result.isError", false);
    }
    assert_eq!(event_name(events.ours).await?.as_deref(), Some("First|"));
    assert_eq!(event_name(second).await?.as_deref(), Some("Second|"));
    tool(
        &app,
        &bearer,
        "create_space",
        json!({ "event_id": second, "name": "Hall" }),
    )
    .await
    .assert_json_path("result.isError", false);
    assert_eq!(space_count(second).await?, Some(1));
    assert_eq!(space_count(events.ours).await?, Some(0));
    for args in [
        json!({ "event_id": second, "name": "Taken" }),
        json!({ "sphere_id": 2, "name": "Taken" }),
    ] {
        for write in ["update_event", "create_space"] {
            tool(&app, &legacy, write, args.clone())
                .await
                .assert_json_path("result.isError", true);
        }
    }
    assert_eq!(space_count(events.ours).await?, Some(0));
    assert_eq!(space_count(second).await?, Some(1));
    for args in [json!({ "event_id": second }), json!({ "sphere_id": 2 })] {
        tool(&app, &legacy, "get_current_event", args)
            .await
            .assert_json_path("result.isError", true);
    }
    let current = outcome(&tool(&app, &legacy, "get_current_event", json!({})).await.json());
    assert_eq!(current["name"], "First");
    assert_eq!(event_name(second).await?.as_deref(), Some("Second|"));
    Ok(())
}

#[laravel::test(app = mcp_app)]
async fn sphere_organizer_rejects_bad_targets_before_writing(app: Application) -> laravel::Result<()> {
    let events = seed().await?;
    let deleted = insert_event(1, "deleted").await?;
    db::query!("UPDATE event SET deleted_at = '2030-02-01 00:00:00.000000' WHERE id = {deleted}")
        .update()
        .await?;
    let bearer = format!("Bearer {}", sphere_organizer_token(MANAGER, 1));
    tool(&app, &bearer, "update_event", json!({ "name": "Taken" }))
        .await
        .assert_json_path("result.content.0.text", "Invalid arguments: event_id: Field required");
    for invalid in [json!(true), json!("1"), json!(null), json!(0), json!(-1)] {
        tool(
            &app,
            &bearer,
            "update_event",
            json!({ "event_id": invalid, "name": "Taken" }),
        )
        .await
        .assert_json_path("result.isError", true);
    }
    for event_id in [events.foreign, deleted, 99999] {
        tool(
            &app,
            &bearer,
            "update_event",
            json!({ "event_id": event_id, "name": "Taken", "parley_enabled": false }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        tool(
            &app,
            &bearer,
            "create_space",
            json!({ "event_id": event_id, "name": "Taken" }),
        )
        .await
        .assert_json_path("result.content.0.text", "Resource not found");
        assert_eq!(space_count(event_id).await?, Some(0));
    }
    for event_id in [events.ours, events.foreign] {
        tool(
            &app,
            &bearer,
            "update_event",
            json!({ "sphere_id": 2, "event_id": event_id, "name": "Taken" }),
        )
        .await
        .assert_json_path("result.isError", true);
    }
    for args in [
        json!({ "sphere_id": 2, "visibility": "unlisted" }),
        json!({ "event_id": events.ours, "visibility": "unlisted" }),
    ] {
        tool(&app, &bearer, "update_sphere_settings", args)
            .await
            .assert_json_path("result.isError", true);
    }
    assert_eq!(sphere_state(1).await?.as_deref(), Some("public||0"));
    assert_eq!(sphere_state(2).await?.as_deref(), Some("public||0"));
    assert_eq!(event_name(events.ours).await?.as_deref(), Some("ours|"));
    assert_eq!(event_name(events.foreign).await?.as_deref(), Some("theirs|"));
    assert_eq!(event_name(deleted).await?.as_deref(), Some("deleted|"));
    assert_eq!(count("SELECT COUNT(*) FROM rust_job WHERE $1 = 1", 1).await?, 0);
    Ok(())
}
