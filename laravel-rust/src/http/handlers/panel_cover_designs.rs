//! The cover designer's saved designs (Django's `cover_designs.py`): the list it starts
//! from, and their images. Both answer only a manager of the current event's sphere, and
//! only with that sphere's designs. Images go through here, same-origin, so the
//! designer's canvas can read them back and still save a cover. Event settings keep the
//! designs (`keep`, called beside a new cover).

use crate::write;
use laravel::db;
use laravel::http::header;
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::cover_design::CoverDesign;
use crate::http::panel::panel;
use crate::stamp::Stamp;
use crate::uploads;

/// Django's `LISTED_DESIGNS`: the latest design of each event, newest first.
const LISTED_DESIGNS: i64 = 12;

/// One earlier design, as Django's `src/cover-designer/history.ts` reads it.
#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct ListedDesign {
    id: i64,
    event: String,
    created: String,
    preview: String,
    #[ts(type = "Record<string, unknown>")]
    design: serde_json::Value,
    assets: Vec<String>,
}

#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct ListedDesigns {
    designs: Vec<ListedDesign>,
}

#[derive(db::FromRow)]
struct DesignRow {
    id: i64,
    event: String,
    created_at: Stamp,
    preview: String,
    data: String,
    asset_count: i64,
}

/// Django's `EventCoverDesignsView`.
pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let sphere_id = panel.context.sphere.id;
    let rows: Vec<DesignRow> = db::query!(
        "SELECT d.id AS id, e.name AS event, d.created_at AS created_at, d.preview AS preview, CAST(d.data AS TEXT) AS data,
                (SELECT COUNT(*) FROM cover_design_asset a WHERE a.design_id = d.id) AS asset_count
           FROM cover_design d JOIN event e ON e.id = d.event_id
          WHERE e.sphere_id = {sphere_id} AND e.deleted_at IS NULL
            AND d.id = (SELECT n.id FROM cover_design n WHERE n.event_id = d.event_id
                         ORDER BY n.created_at DESC, n.id DESC LIMIT 1)
          ORDER BY d.created_at DESC, d.id DESC
          LIMIT {LISTED_DESIGNS}"
    )
    .select_as()
    .await?;
    let designs = rows
        .into_iter()
        .map(|row| ListedDesign {
            id: row.id,
            event: row.event,
            created: format!("{}+00:00", row.created_at.replacen(' ', "T", 1)),
            preview: format!("/media/{}", row.preview),
            design: serde_json::from_str(&row.data).unwrap_or_default(),
            assets: (0..row.asset_count)
                .map(|position| {
                    format!(
                        "/panel/event/{slug}/settings/cover-designs/{}/images/{position}",
                        row.id
                    )
                })
                .collect(),
        })
        .collect();
    Ok(Json(ListedDesigns { designs }).into_response())
}

/// Django's `EventCoverDesignAssetView`: one image of a saved design of this sphere.
pub(crate) async fn asset(
    Params((slug, design_id, position)): Params<(String, i64, i64)>,
    request: Request,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let sphere_id = panel.context.sphere.id;
    let image: Option<String> = db::query!(
        "SELECT a.image FROM cover_design_asset a
           JOIN cover_design d ON d.id = a.design_id JOIN event e ON e.id = d.event_id
          WHERE a.design_id = {design_id} AND a.position = {position}
            AND e.sphere_id = {sphere_id} AND e.deleted_at IS NULL"
    )
    .scalar::<String>()
    .await?;
    let image = image.ok_or_else(|| laravel::abort(404))?;
    let path = uploads::media_root().join(&image);
    let bytes = std::fs::read(&path).map_err(|error| {
        tracing::warn!(%error, design_id, position, "cover design image missing");
        laravel::abort(404)
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, crate::http::handlers::media::content_type(&path)),
            (header::CACHE_CONTROL, "private, max-age=3600"),
        ],
        bytes,
    )
        .into_response())
}

/// A design to keep beside the cover it made: the design as posted, and its images.
pub(crate) struct Draft {
    pub(crate) raw: String,
    pub(crate) preview: Vec<u8>,
    pub(crate) preview_name: String,
    pub(crate) assets: Vec<(Vec<u8>, String)>,
}

/// Django's `CoverDesignRepository.create`: the files first, then the rows; a failed
/// row write removes the files it would have pointed to.
pub(crate) async fn keep(event_id: i64, draft: Draft, now: &Stamp) -> laravel::Result<i64> {
    let mut written = vec![uploads::store("coverdesigns", &draft.preview_name, &draft.preview)?];
    for (bytes, name) in &draft.assets {
        match uploads::store("coverdesignassets", name, bytes) {
            Ok(path) => written.push(path),
            Err(error) => {
                discard(&written);
                return Err(error);
            }
        }
    }
    let raw = draft.raw;
    let stored = written.clone();
    let saved = write::transaction(async |tx| {
        let (preview, images) = stored.split_first().ok_or_else(|| laravel::abort(500))?;
        let raw = crate::dialect::JsonText(&raw);
        let design_id = db::query!(
            tx,
            "INSERT INTO cover_design (data, preview, created_at, event_id)
             VALUES ({raw}, {preview}, {now}, {event_id}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .ok_or_else(|| laravel::abort(500))?;
        for (position, image) in images.iter().enumerate() {
            let position = i64::try_from(position).unwrap_or_default();
            db::query!(
                tx,
                "INSERT INTO cover_design_asset (position, image, design_id)
                 VALUES ({position}, {image}, {design_id})"
            )
            .insert()
            .await?;
        }
        Ok(design_id)
    })
    .await;
    if saved.is_err() {
        discard(&written);
    }
    saved
}

fn discard(written: &[String]) {
    for stored in written {
        if let Err(error) = std::fs::remove_file(uploads::media_root().join(stored)) {
            tracing::error!(%error, stored, "cover design: a file outlived a failed save");
        }
    }
}

/// Django's `clean_cover_design`: whether a posted design is one the designer can open.
pub(crate) fn readable(raw: &str) -> Option<CoverDesign> {
    CoverDesign::parse(raw)
}
