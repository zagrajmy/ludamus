//! Django admin's change forms for models a page or one of Django's own tools already edits in
//! part: the fields only the admin sets, as maintainer tools described the way `records`
//! describes its own. Django's tools keep their schemas, so these stand beside them.

use crate::mcp::tools::records::{
    CONFIG_REF_SPHERE, EVENT, EVENT_ABOUT, EVENT_SPHERE, Kind, Model, Preset, SLUG, Tools, field,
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

const fn create_only(name: &'static str) -> Tools {
    Tools {
        list: None,
        create: Some(name),
        update: None,
        delete: None,
    }
}

const USER: Kind = Kind::OptionalRef {
    table: "user",
    sphere: None,
};

/// The columns a new row of the tool's model holds beyond its fields: Django's defaults for
/// what the admin's add form leaves alone. Nullable columns are left out, and so null.
pub(super) fn presets(tool: &str) -> &'static [(&'static str, Preset)] {
    match tool {
        "create_sphere" => &[
            ("logo", Preset::Text("")),
            ("logo_original_name", Preset::Text("")),
            ("allow_facilitator_session_edit", Preset::Flag(true)),
            ("require_session_space", Preset::Flag(false)),
            ("parley_enabled", Preset::Flag(true)),
            ("parley_organizers_enabled", Preset::Flag(true)),
            ("parley_events_enabled", Preset::Flag(false)),
            ("event_cover_buttons_at_bottom", Preset::Flag(false)),
            ("visibility", Preset::Text("public")),
            ("encounters_policy", Preset::Text("none")),
        ],
        "create_user" => &[
            ("password", Preset::UnusablePassword),
            ("is_superuser", Preset::Flag(false)),
            ("is_staff", Preset::Flag(false)),
            ("is_active", Preset::Flag(true)),
            ("date_joined", Preset::Now),
            ("discord_username", Preset::Text("")),
            ("avatar_url", Preset::Text("")),
            ("avatar_source", Preset::Text("provider")),
            ("uploaded_avatar", Preset::Text("")),
            ("claim_token", Preset::Text("")),
            ("email_verified", Preset::Flag(false)),
            ("pending_email", Preset::Text("")),
            ("age_band", Preset::Text("unknown")),
            ("privacy_revision", Preset::Uuid),
        ],
        "create_ticket_order" => &[
            ("guest_client", Preset::Text("")),
            ("stripe_checkout_session_id", Preset::Text("")),
            ("stripe_payment_intent_id", Preset::Text("")),
        ],
        "create_chat_report" => &[
            ("created_at", Preset::Now),
            ("decision", Preset::Text("")),
            ("decision_text", Preset::Text("")),
            ("ground", Preset::Text("")),
            ("legal_provision", Preset::Text("")),
            ("status", Preset::Text("open")),
        ],
        _ => &[],
    }
}

pub(super) const MODELS: &[Model] = &[
    Model {
        table: "sphere",
        noun: "sphere",
        sphere: None,
        fields: &[
            field("name", Kind::Text(255), true, "The sphere's name"),
            field(
                "site_id",
                Kind::Ref {
                    table: "django_site",
                    sphere: None,
                },
                true,
                "The site it answers on (see list_sites, create_site); one sphere a site",
            ),
        ],
        search: &[],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["site_id"]],
        tools: create_only("create_sphere"),
        shown: &[],
    },
    Model {
        table: "user",
        noun: "account",
        sphere: None,
        fields: &[
            field("username", Kind::Text(150), true, "Unique sign-in name"),
            field("slug", SLUG, true, "Unique; the profile's address"),
            field("name", Kind::Text(255), false, "The name others see"),
            field("email", Kind::Text(254), false, "The account's address"),
            field("language", Kind::Text(16), false, "The mail language: en, pl, or empty"),
            field(
                "user_type",
                Kind::Choice(&["active", "connected", "anonymous"]),
                false,
                "active: signs in; connected: a companion someone manages; anonymous",
            ),
            field("manager_id", USER, false, "Who manages this companion, or null"),
        ],
        search: &[],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["username"], &["slug"]],
        tools: create_only("create_user"),
        shown: &[],
    },
    Model {
        table: "ticket_order",
        noun: "ticket order",
        sphere: Some(EVENT_SPHERE),
        fields: &[
            field("event_id", EVENT, true, EVENT_ABOUT),
            field("reference", Kind::Text(32), true, "The order's reference, unique"),
            field(
                "currency",
                Kind::Text(3),
                true,
                "The ISO 4217 code it is paid in, e.g. PLN",
            ),
            field(
                "total",
                COUNT,
                true,
                "What the buyer pays, in the currency's minor unit",
            ),
            field("platform_fee", COUNT, true, "The platform's share of the total"),
            field(
                "stripe_account_id",
                Kind::Text(255),
                true,
                "The connected Stripe account that is paid",
            ),
            field("hold_until", Kind::Time, true, "Until when its seats are held unpaid"),
            field(
                "status",
                Kind::Choice(&["pending", "awaiting_payment", "paid", "expired", "failed", "refunded"]),
                false,
                "Where the order stands; no payment is taken or given back by setting it",
            ),
            field("email", Kind::Text(254), false, "Where the buyer is written to"),
            field("buyer_id", USER, false, "The buyer's account (see find_users), or null"),
        ],
        search: &[],
        created_stamp: Some("creation_time"),
        modified_stamp: Some("modification_time"),
        unique: &[&["reference"]],
        tools: create_only("create_ticket_order"),
        shown: &[],
    },
    Model {
        table: "parley_report",
        noun: "chat report",
        sphere: Some("t.sphere_id"),
        fields: &[
            field(
                "reporter_id",
                Kind::Ref {
                    table: "user",
                    sphere: None,
                },
                true,
                "The account that reports (see find_users)",
            ),
            field("room_id", Kind::Text(64), true, "The chat room the message is in"),
            field("message_id", COUNT, true, "The message's id within its room"),
            field("reason", Kind::Text(255), false, "Why it is reported"),
            field("reported_user_id", USER, false, "The message's author, or null"),
            field(
                "author_name",
                Kind::Text(255),
                false,
                "The author's name as the chat showed it",
            ),
            field("body", Kind::LongText, false, "The message as reported"),
            field(
                "written_at",
                Kind::OptionalTime,
                false,
                "When the message was written, or null",
            ),
        ],
        search: &[],
        created_stamp: None,
        modified_stamp: None,
        unique: &[],
        tools: create_only("create_chat_report"),
        shown: &["status"],
    },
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
