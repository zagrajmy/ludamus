//! Django's errata (`ErrataPageView`, `ErratumAcknowledgeActionView`,
//! `ErratumImportantActionView`): everything the agenda gained, lost or moved after it went
//! public, read out of the schedule change log, each ticked off once announced or starred to
//! show first. A move is the two rows it was logged as and is always written whole; a batch
//! naming a row of another event, a row from before publication or half a move writes nothing.

use std::collections::{HashMap, HashSet};

use laravel::db;
use laravel::http::Redirect;
use laravel::inertia::{self, props};
use laravel::prelude::*;
use serde::Serialize;
use ts_rs::TS;

use crate::http::context::{Context, Locale};
use crate::http::panel::{Panel, Writes, pages, panel, query_pairs, safe_next};
use crate::stamp::Stamp;
use crate::write;

#[derive(db::FromRow)]
struct LogRow {
    id: i64,
    session_id: i64,
    session_title: String,
    user_name: String,
    creation_time: Stamp,
    old_space_name: Option<String>,
    old_start_time: Option<Stamp>,
    new_space_name: Option<String>,
    new_start_time: Option<Stamp>,
    moved_from_id: Option<i64>,
    acknowledgement_time: Option<Stamp>,
    acknowledged_by_name: String,
    important: bool,
}

/// Django's `ErratumKind`.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "ErratumKind")]
enum Kind {
    Added,
    Moved,
    Removed,
}

/// Django's `ErratumDTO`, its times printed as `SHORT_DATETIME_FORMAT`.
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct Erratum {
    // Comma-joined, as the page posts them: a move's two rows travel together.
    log_pks: String,
    kind: Kind,
    session_id: i64,
    session_title: String,
    user_name: String,
    created: String,
    old_space_name: Option<String>,
    old_start: String,
    new_space_name: Option<String>,
    new_start: String,
    acknowledged_by_name: Option<String>,
    important: bool,
}

struct Read {
    pks: Vec<i64>,
    kind: Kind,
    first: usize,
    last: usize,
    acknowledged_by_name: Option<String>,
    important: bool,
}

/// Django's `_read_moves`: the row a move left is read with the row it landed on.
fn read_moves(logs: &[LogRow]) -> Vec<Read> {
    let at: HashMap<i64, usize> = logs.iter().enumerate().map(|(index, log)| (log.id, index)).collect();
    let left_behind: HashSet<i64> = logs.iter().filter_map(|log| log.moved_from_id).collect();
    logs.iter()
        .enumerate()
        .filter(|(_, log)| !left_behind.contains(&log.id))
        .map(|(last, log)| {
            let before = log.moved_from_id.and_then(|id| at.get(&id).copied());
            let first = before.unwrap_or(last);
            let rows: Vec<&LogRow> = before
                .iter()
                .filter_map(|&index| logs.get(index))
                .chain([log])
                .collect();
            let kind = if before.is_some() {
                Kind::Moved
            } else if log.new_start_time.is_some() {
                Kind::Added
            } else {
                Kind::Removed
            };
            let announced = rows.iter().all(|row| row.acknowledgement_time.is_some());
            Read {
                pks: rows.iter().map(|row| row.id).collect(),
                kind,
                first,
                last,
                acknowledged_by_name: Some(log.acknowledged_by_name.clone())
                    .filter(|name| announced && !name.is_empty()),
                important: rows.iter().any(|row| row.important),
            }
        })
        .collect()
}

/// The event's log rows since publication, newest first; nothing before it is public.
async fn errata_logs(event_id: i64) -> laravel::Result<Option<Vec<LogRow>>> {
    let published =
        db::query!("SELECT publication_time FROM event WHERE id = {event_id} AND publication_time IS NOT NULL")
            .scalar::<Stamp>()
            .await?;
    let Some(since) = published else {
        return Ok(None);
    };
    let rows = db::query!(
        "SELECT l.id AS id, l.session_id AS session_id, s.title AS session_title,
                COALESCE(u.name, '') AS user_name, l.creation_time AS creation_time,
                os.name AS old_space_name, l.old_start_time AS old_start_time,
                ns.name AS new_space_name, l.new_start_time AS new_start_time,
                l.moved_from_id AS moved_from_id, l.acknowledgement_time AS acknowledgement_time,
                COALESCE(a.name, '') AS acknowledged_by_name, l.important AS important
           FROM schedule_change_log l
           JOIN session s ON s.id = l.session_id
           LEFT JOIN \"user\" u ON u.id = l.user_id
           LEFT JOIN \"user\" a ON a.id = l.acknowledged_by_id
           LEFT JOIN space os ON os.id = l.old_space_id
           LEFT JOIN space ns ON ns.id = l.new_space_id
          WHERE l.event_id = {event_id} AND l.creation_time >= {since}
          ORDER BY l.creation_time DESC, l.id DESC"
    )
    .select_as()
    .await?;
    Ok(Some(rows))
}

/// Django's `SHORT_DATETIME_FORMAT` (Polish `d-m-Y  H:i`, its two spaces collapsed as HTML shows them).
fn short_datetime(context: &Context, stored: Option<&Stamp>) -> String {
    let format = match context.locale {
        Locale::Pl => "d-m-Y H:i",
        Locale::En => "m/d/Y P",
    };
    stored
        .and_then(|stored| context.local(stored))
        .map_or_default(|at| crate::dates::render(context.locale, &at, format))
}

pub(crate) async fn index(Params(slug): Params<String>, request: Request) -> laravel::Result<Response> {
    let panel = panel!(request, slug, false);
    let logs = errata_logs(panel.event.id).await?;
    let published = logs.is_some();
    let logs = logs.unwrap_or_default();
    let mut reads = read_moves(&logs);
    // Django's order: still to announce, then important, then newest.
    reads.sort_by(|one, other| {
        let key = |read: &Read| {
            let last = logs.get(read.last);
            (
                read.acknowledged_by_name.is_none(),
                read.important,
                last.map(|log| log.creation_time.clone()),
                last.map(|log| log.id),
            )
        };
        key(other).cmp(&key(one))
    });
    let pending_count = reads.iter().filter(|read| read.acknowledged_by_name.is_none()).count();
    let pages = pages(
        &query_pairs(panel.context.query.as_deref()),
        i64::try_from(reads.len()).unwrap_or(0),
    );
    let skip = usize::try_from(pages.offset()).unwrap_or(0);
    let take = usize::try_from(pages.per_page()).unwrap_or(0);
    let context = &panel.context;
    let errata: Vec<Erratum> = reads
        .into_iter()
        .skip(skip)
        .take(take)
        .filter_map(|read| {
            let (first, last) = (logs.get(read.first)?, logs.get(read.last)?);
            Some(Erratum {
                log_pks: read.pks.iter().map(ToString::to_string).collect::<Vec<_>>().join(","),
                kind: read.kind,
                session_id: last.session_id,
                session_title: last.session_title.clone(),
                user_name: last.user_name.clone(),
                created: short_datetime(context, Some(&last.creation_time)),
                old_space_name: first.old_space_name.clone(),
                old_start: short_datetime(context, first.old_start_time.as_ref()),
                new_space_name: last.new_space_name.clone(),
                new_start: short_datetime(context, last.new_start_time.as_ref()),
                acknowledged_by_name: read.acknowledged_by_name,
                important: read.important,
            })
        })
        .collect();
    panel.set_title("Errata");
    let chrome = panel.chrome().await?;
    let shell = panel.shell().await?;
    let full_path = context
        .query
        .as_ref()
        .map_or_else(|| context.path.clone(), |query| format!("{}?{query}", context.path));
    Ok(inertia::render(
        "Panel/Errata",
        props! { shell, chrome, errata, pendingCount => pending_count, published, pages, fullPath => full_path },
    )
    .into_response())
}

#[laravel::input]
pub(crate) struct ErratumInput {
    log_pk: Option<String>,
    acknowledged: Option<String>,
    important: Option<String>,
}

/// Django's `_posted_log_pks`: every id must parse, or the post is refused.
fn posted_log_pks(raw: Option<&str>) -> Option<Vec<i64>> {
    raw.unwrap_or_default()
        .split(',')
        .filter(|pk| !pk.is_empty())
        .map(|pk| pk.trim().parse::<i64>().ok().filter(|pk| *pk > 0))
        .collect()
}

/// Django's `_check_whole_errata`: the batch is a union of whole errata this event lists.
fn whole_errata(logs: &[LogRow], wanted: &HashSet<i64>) -> bool {
    let covered: HashSet<i64> = read_moves(logs)
        .into_iter()
        .filter(|read| read.pks.iter().all(|pk| wanted.contains(pk)))
        .flat_map(|read| read.pks)
        .collect();
    !wanted.is_empty() && covered == *wanted
}

enum Flag {
    Acknowledged(bool),
    Important(bool),
}

/// One errata flag on a batch, checked and written in one transaction.
async fn flag(panel: &Panel, log_pks: Vec<i64>, flag: Flag) -> laravel::Result<bool> {
    let event_id = panel.event.id;
    let user_id = panel.user_id;
    let now = panel.context.now_stored();
    write::transaction(async |_| {
        let wanted: HashSet<i64> = log_pks.iter().copied().collect();
        let logs = errata_logs(event_id).await?.unwrap_or_default();
        if !whole_errata(&logs, &wanted) {
            return Ok(false);
        }
        let ids = log_pks.clone();
        match flag {
            Flag::Acknowledged(true) => {
                db::query!(
                    "UPDATE schedule_change_log SET acknowledged_by_id = {user_id}, acknowledgement_time = {now}
                      WHERE event_id = {event_id} AND id IN ({...ids})"
                )
                .update()
                .await?;
            }
            Flag::Acknowledged(false) => {
                db::query!(
                    "UPDATE schedule_change_log SET acknowledged_by_id = NULL, acknowledgement_time = NULL
                      WHERE event_id = {event_id} AND id IN ({...ids})"
                )
                .update()
                .await?;
            }
            Flag::Important(important) => {
                db::query!(
                    "UPDATE schedule_change_log SET important = {important}
                      WHERE event_id = {event_id} AND id IN ({...ids})"
                )
                .update()
                .await?;
            }
        }
        Ok(true)
    })
    .await
}

async fn erratum_action(
    slug: String,
    request: Request,
    choose: fn(&ErratumInput) -> Flag,
) -> laravel::Result<Response> {
    let panel = panel!(request, slug, Writes::Errata);
    let input: ErratumInput = request.parse()?;
    let back = safe_next(&request, panel.url("errata/"));
    let written = match posted_log_pks(input.log_pk.as_deref()) {
        Some(pks) => flag(&panel, pks, choose(&input)).await?,
        None => false,
    };
    if !written {
        tracing::info!(
            event_id = panel.event.id,
            by = panel.user_id,
            "erratum flag refused: not whole errata of this event"
        );
        return Ok(StatusCode::UNPROCESSABLE_ENTITY.into_response());
    }
    tracing::info!(event_id = panel.event.id, by = panel.user_id, "erratum flag written");
    Ok(Redirect::to(back).into_response())
}

/// Django's `erratum-acknowledge` and `erratum-important`, one route with the action named.
pub(crate) async fn action(
    Params((slug, action)): Params<(String, String)>,
    request: Request,
) -> laravel::Result<Response> {
    let choose: fn(&ErratumInput) -> Flag = match action.as_str() {
        "acknowledge" => |input| Flag::Acknowledged(input.acknowledged.as_deref() == Some("1")),
        "important" => |input| Flag::Important(input.important.as_deref() == Some("1")),
        _ => return Ok(StatusCode::NOT_FOUND.into_response()),
    };
    erratum_action(slug, request, choose).await
}
