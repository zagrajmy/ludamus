//! Django admin's change forms for models a page or one of Django's own tools already edits in
//! part: the fields only the admin sets, as maintainer tools described the way `records`
//! describes its own. Django's tools keep their schemas, so these stand beside them.

use crate::mcp::tools::records::{
    CONFIG_REF_SPHERE, EVENT, EVENT_ABOUT, EVENT_SPHERE, Kind, Model, SLUG, Tools, field,
};

const SESSION_SPHERE: &str = "(SELECT e.sphere_id FROM session s JOIN event e ON e.id = s.event_id
                               WHERE s.id = t.session_id)";

const COUNT: Kind = Kind::Int(0, i64::MAX);

const fn update_only(name: &'static str) -> Tools {
    Tools {
        list: None,
        create: None,
        update: Some(name),
        delete: None,
    }
}

const fn update_and_delete(update: &'static str, delete: &'static str) -> Tools {
    Tools {
        list: None,
        create: None,
        update: Some(update),
        delete: Some(delete),
    }
}

pub(super) const MODELS: &[Model] = &[
    Model {
        table: "event",
        noun: "event",
        sphere: Some("t.sphere_id"),
        fields: &[field(
            "to_sphere_id",
            Kind::Move,
            false,
            "The sphere to move the event to (see list_spheres)",
        )],
        search: &[],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["slug", "sphere_id"]],
        tools: update_and_delete("move_event", "delete_event"),
        shown: &["name", "slug"],
    },
    Model {
        table: "space",
        noun: "space",
        sphere: Some(EVENT_SPHERE),
        fields: &[
            field("slug", SLUG, false, "Unique within the event"),
            field("order", COUNT, false, "Its place among its siblings in the venue"),
            field("programme_order", COUNT, false, "Its column in the programme"),
            field("event_id", EVENT, false, EVENT_ABOUT),
        ],
        search: &[],
        created_stamp: None,
        modified_stamp: Some("modification_time"),
        unique: &[&["slug", "event_id"]],
        tools: update_and_delete("admin_update_space", "delete_space"),
        shown: &["name"],
    },
    Model {
        table: "session",
        noun: "session",
        sphere: Some(EVENT_SPHERE),
        fields: &[
            field("title", Kind::Text(255), false, "The session's title"),
            field("slug", SLUG, false, "Unique within the event"),
            field("description", Kind::LongText, false, "What the programme says about it"),
            field(
                "status",
                Kind::Choice(&["pending", "accepted", "on_hold", "rejected"]),
                false,
                "Where the proposal stands; nobody is mailed",
            ),
            field(
                "category_id",
                Kind::OptionalRef {
                    table: "proposal_category",
                    sphere: Some(CONFIG_REF_SPHERE),
                },
                false,
                "Its proposal category (see list_proposal_categories), or null",
            ),
            field(
                "presenter_id",
                Kind::OptionalRef {
                    table: "user",
                    sphere: None,
                },
                false,
                "The account that proposed it (see find_users), or null",
            ),
            field(
                "contact_email",
                Kind::Text(254),
                false,
                "Where an anonymous proposer is reached",
            ),
            field(
                "contact_language",
                Kind::Text(16),
                false,
                "The language they are written to in",
            ),
            field(
                "duration",
                Kind::Text(20),
                false,
                "Its length, as ISO 8601 such as PT2H",
            ),
            field("participants_limit", COUNT, false, "Seats; 0 for no limit"),
            field("min_age", COUNT, false, "The youngest age it is for; 0 for any"),
            field(
                "ident",
                Kind::Text(64),
                false,
                "The import's own id; unique within the event unless empty",
            ),
            field(
                "schedule_confirmed",
                Kind::Bool,
                false,
                "Whether its place in the timetable is confirmed",
            ),
            field(
                "acceptance_mailed_at",
                Kind::OptionalTime,
                false,
                "When the acceptance mail went out; null to let it go again",
            ),
            field(
                "deleted_at",
                Kind::OptionalTime,
                false,
                "When it was put in the bin; null takes it out",
            ),
            field("event_id", EVENT, false, EVENT_ABOUT),
            field(
                "facilitators",
                Kind::Many {
                    join: "session_facilitators",
                    owner: "session_id",
                    column: "facilitator_id",
                    table: "facilitator",
                    sphere: Some(CONFIG_REF_SPHERE),
                },
                false,
                "Every facilitator who runs it (see list_facilitators); the set is replaced",
            ),
            field(
                "time_slots",
                Kind::Many {
                    join: "session_time_slots",
                    owner: "session_id",
                    column: "timeslot_id",
                    table: "time_slot",
                    sphere: Some(CONFIG_REF_SPHERE),
                },
                false,
                "Every time slot it can run in (see list_time_slots); the set is replaced",
            ),
            field(
                "tracks",
                Kind::Many {
                    join: "session_tracks",
                    owner: "session_id",
                    column: "track_id",
                    table: "track",
                    sphere: Some(CONFIG_REF_SPHERE),
                },
                false,
                "Every track it belongs to (see list_tracks); the set is replaced",
            ),
        ],
        search: &[],
        created_stamp: None,
        modified_stamp: Some("modification_time"),
        unique: &[&["slug", "event_id"], &["ident", "event_id"]],
        tools: update_and_delete("admin_update_session", "delete_session"),
        shown: &[],
    },
    Model {
        table: "agenda_item",
        noun: "agenda item",
        sphere: Some(SESSION_SPHERE),
        fields: &[field(
            "session_id",
            Kind::Ref {
                table: "session",
                sphere: Some(CONFIG_REF_SPHERE),
            },
            false,
            "The session that holds the place (see list_sessions); one place a session",
        )],
        search: &[],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["session_id"]],
        tools: Tools {
            list: Some("list_agenda_items"),
            create: None,
            update: Some("update_agenda_item"),
            delete: Some("delete_agenda_item"),
        },
        shown: &["space_id", "start_time", "end_time"],
    },
    Model {
        table: "event_proposal_settings",
        noun: "event's proposal settings",
        sphere: Some(EVENT_SPHERE),
        fields: &[field("event_id", EVENT, false, EVENT_ABOUT)],
        search: &["description"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["event_id"]],
        tools: Tools {
            list: Some("list_proposal_settings"),
            create: None,
            update: Some("move_proposal_settings"),
            delete: None,
        },
        shown: &["description", "allow_anonymous_proposals"],
    },
    Model {
        table: "enrollment_config",
        noun: "enrollment config's event",
        sphere: Some(EVENT_SPHERE),
        fields: &[field("event_id", EVENT, false, EVENT_ABOUT)],
        search: &[],
        created_stamp: None,
        modified_stamp: None,
        unique: &[],
        tools: update_only("move_enrollment_config"),
        shown: &["start_time", "end_time"],
    },
    Model {
        table: "ticket_type",
        noun: "ticket type",
        sphere: Some(EVENT_SPHERE),
        fields: &[
            field(
                "currency",
                Kind::Text(3),
                false,
                "The ISO 4217 code its price is in, e.g. PLN",
            ),
            field("order", COUNT, false, "Its place in the event's list of tickets"),
            field("event_id", EVENT, false, EVENT_ABOUT),
        ],
        search: &[],
        created_stamp: None,
        modified_stamp: Some("modification_time"),
        unique: &[],
        tools: update_and_delete("admin_update_ticket_type", "delete_ticket_type"),
        shown: &["name"],
    },
];
