//! Django's sphere reads: `list_spheres` (maintainers), `get_sphere` and
//! `list_announcements`.

use laravel::db;
use serde::Serialize;
use serde_json::{Value, json};

use crate::http::handlers::sphere_announcements as announcements;
use crate::mcp::args::Args;
use crate::mcp::json::{dumps, iso, pretty};
use crate::mcp::tools::{Actor, Outcome, ToolError, refuse};
use crate::stamp::Stamp;

/// Django's `media_url`: an uploaded file's URL, empty when there is none.
pub(super) fn media(stored: &str) -> String {
    if stored.is_empty() {
        String::new()
    } else {
        crate::http::handlers::feed::media_url(stored)
    }
}

#[derive(Serialize, db::FromRow)]
struct SphereListItem {
    pk: i64,
    name: String,
    domain: String,
}

/// Django's `ListSpheresTool`: every sphere by name.
pub(super) async fn list_spheres(args: Args) -> Outcome {
    refuse!(args.finish());
    let spheres: Vec<SphereListItem> = db::query!(
        "SELECT sphere.id AS pk, sphere.name AS name, django_site.domain AS domain
           FROM sphere JOIN django_site ON django_site.id = sphere.site_id ORDER BY sphere.name, sphere.id"
    )
    .select_as()
    .await?;
    Ok(Ok(pretty(&spheres)))
}

#[expect(
    clippy::struct_excessive_bools,
    reason = "a row of Django's table: independent flags the tool reports as they are"
)]
#[derive(db::FromRow)]
struct SphereRow {
    allow_facilitator_session_edit: bool,
    require_session_space: bool,
    parley_enabled: bool,
    parley_organizers_enabled: bool,
    parley_events_enabled: bool,
    event_cover_buttons_at_bottom: bool,
    visibility: String,
    encounters_policy: String,
    name: String,
    pk: i64,
    site_domain: String,
    site_name: String,
    site_pk: i64,
    logo: String,
    logo_original_name: String,
}

pub(super) async fn sphere_row(sphere_id: i64) -> laravel::Result<Option<SphereRowView>> {
    let row: Option<SphereRow> = db::query!(
        "SELECT s.allow_facilitator_session_edit AS allow_facilitator_session_edit,
                s.require_session_space AS require_session_space, s.parley_enabled AS parley_enabled,
                s.parley_organizers_enabled AS parley_organizers_enabled,
                s.parley_events_enabled AS parley_events_enabled,
                s.event_cover_buttons_at_bottom AS event_cover_buttons_at_bottom,
                s.visibility AS visibility, s.encounters_policy AS encounters_policy, s.name AS name, s.id AS pk,
                site.domain AS site_domain, site.name AS site_name, site.id AS site_pk,
                s.logo AS logo, s.logo_original_name AS logo_original_name
           FROM sphere s JOIN django_site site ON site.id = s.site_id WHERE s.id = {sphere_id}"
    )
    .select_one_as()
    .await?;
    Ok(row.map(SphereRowView))
}

/// A sphere as Django's `SphereRepository.read` gives it.
pub(super) struct SphereRowView(SphereRow);

impl SphereRowView {
    pub(super) fn encounters_policy(&self) -> &str {
        &self.0.encounters_policy
    }

    pub(super) const fn chat(&self) -> (bool, bool) {
        (self.0.parley_enabled, self.0.parley_events_enabled)
    }

    /// Django's `SphereDTO`, fields in its order.
    pub(super) fn view(self) -> Value {
        let row = self.0;
        json!({
            "allow_facilitator_session_edit": row.allow_facilitator_session_edit,
            "require_session_space": row.require_session_space,
            "parley_enabled": row.parley_enabled,
            "parley_organizers_enabled": row.parley_organizers_enabled,
            "parley_events_enabled": row.parley_events_enabled,
            "event_cover_buttons_at_bottom": row.event_cover_buttons_at_bottom,
            "visibility": row.visibility,
            "encounters_policy": row.encounters_policy,
            "name": row.name,
            "pk": row.pk,
            "site": { "domain": row.site_domain, "name": row.site_name, "pk": row.site_pk },
            "logo_url": media(&row.logo),
            "logo_original_name": row.logo_original_name,
        })
    }
}

/// Django's `OrganizerGetSphereTool`.
pub(super) async fn get_sphere(actor: &Actor, args: Args) -> Outcome {
    refuse!(args.finish());
    let sphere_id = refuse!(actor.sphere());
    let sphere = refuse!(sphere_row(sphere_id).await?.ok_or(ToolError::NotFound));
    Ok(Ok(pretty(&sphere.view())))
}

#[derive(db::FromRow)]
struct AnnouncementRow {
    pk: i64,
    sphere_id: i64,
    title: String,
    content: String,
    is_published: bool,
    notified_at: Option<Stamp>,
    creation_time: Stamp,
    modification_time: Stamp,
}

/// Django's `AnnouncementDTO`.
#[derive(Serialize)]
struct AnnouncementView {
    pk: i64,
    sphere_id: i64,
    title: String,
    content: String,
    is_published: bool,
    notified_at: Option<String>,
    creation_time: String,
    modification_time: String,
}

impl From<AnnouncementRow> for AnnouncementView {
    fn from(row: AnnouncementRow) -> Self {
        Self {
            pk: row.pk,
            sphere_id: row.sphere_id,
            title: row.title,
            content: row.content,
            is_published: row.is_published,
            notified_at: row.notified_at.as_deref().map(iso),
            creation_time: iso(&row.creation_time),
            modification_time: iso(&row.modification_time),
        }
    }
}

/// Django's `OrganizerListAnnouncementsTool`: drafts too, newest first.
pub(super) async fn list_announcements(actor: &Actor, args: Args) -> Outcome {
    refuse!(args.finish());
    let sphere_id = refuse!(actor.sphere());
    let rows: Vec<AnnouncementRow> = db::query!(
        "SELECT id AS pk, sphere_id, title, content, is_published, notified_at, creation_time, modification_time
           FROM announcement WHERE sphere_id = {sphere_id} ORDER BY creation_time DESC, id DESC"
    )
    .select_as()
    .await?;
    let items: Vec<AnnouncementView> = rows.into_iter().map(AnnouncementView::from).collect();
    Ok(Ok(pretty(&items)))
}

async fn announcement(sphere_id: i64, id: i64) -> laravel::Result<Result<String, ToolError>> {
    let row: Option<AnnouncementRow> = db::query!(
        "SELECT id AS pk, sphere_id, title, content, is_published, notified_at, creation_time, modification_time
           FROM announcement WHERE id = {id} AND sphere_id = {sphere_id}"
    )
    .select_one_as()
    .await?;
    Ok(row
        .map(|row| pretty(&AnnouncementView::from(row)))
        .ok_or(ToolError::NotFound))
}

/// Django's `_AnnouncementBody`, read in its field order.
fn announcement_body(args: &mut Args) -> (String, String, bool) {
    let title = args.text("title", 255);
    let content = args.text("content", 50_000);
    let published = args.flag("is_published", false);
    (title, content, published)
}

async fn sphere_exists(sphere_id: i64) -> laravel::Result<bool> {
    Ok(sphere_row(sphere_id).await?.is_some())
}

/// Django's `CreateAnnouncementTool` (maintainers). Django then schedules the subscriber
/// fanout for a published one; that reaction is not ported.
pub(super) async fn create_announcement(mut args: Args) -> Outcome {
    let (title, content, published) = announcement_body(&mut args);
    let sphere_id = args.int("sphere_id");
    refuse!(args.finish());
    if !sphere_exists(sphere_id).await? {
        return Ok(Err(ToolError::NotFound));
    }
    let id = announcements::insert(sphere_id, &title, &content, published).await?;
    tracing::info!(
        sphere_id,
        announcement_id = id,
        published,
        "announcement created over MCP"
    );
    announcement(sphere_id, id).await
}

/// Django's `UpdateAnnouncementTool`: only an announcement of the named sphere.
pub(super) async fn update_announcement(mut args: Args) -> Outcome {
    let (title, content, published) = announcement_body(&mut args);
    let sphere_id = args.int("sphere_id");
    let id = args.int("announcement_id");
    refuse!(args.finish());
    if announcements::rewrite(sphere_id, id, &title, &content, published).await? == 0 {
        return Ok(Err(ToolError::NotFound));
    }
    tracing::info!(
        sphere_id,
        announcement_id = id,
        published,
        "announcement updated over MCP"
    );
    announcement(sphere_id, id).await
}

/// Django's `DeleteAnnouncementTool`: `{"deleted": <id>}`.
pub(super) async fn delete_announcement(mut args: Args) -> Outcome {
    let sphere_id = args.int("sphere_id");
    let id = args.int("announcement_id");
    refuse!(args.finish());
    if announcements::remove(sphere_id, id).await? == 0 {
        return Ok(Err(ToolError::NotFound));
    }
    tracing::info!(sphere_id, announcement_id = id, "announcement deleted over MCP");
    Ok(Ok(dumps(&json!({ "deleted": id }))))
}
