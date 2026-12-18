//! Django admin's change forms for the models no page edits, as maintainer tools: a model is
//! described once (its table, the sphere a row belongs to, the fields staff may set) and
//! answers `list_*`, `create_*`, `update_*` and `delete_*` from that description, with its
//! catalog entry written from it too. Every id a call names is read within the sphere the call
//! names, so a foreign or unknown id is `NotFound` and writes nothing.

use laravel::db::{self, AnyRow, Value as Bound, sqlx::AssertSqlSafe};
use serde_json::{Map, Value, json};

use crate::cascade::{self, Deletion};
use crate::dialect::{DjangoDuration, DjangoUuid, JsonText, micros_from_text, on_postgres};
use crate::http::context::stored;
use crate::http::handlers::panel_category_config::normalize;
use crate::mcp::args::Args;
use crate::mcp::json::{dumps, iso};
use crate::mcp::tools::{Outcome, ToolError, record_models, refuse};
use crate::stamp::Stamp;
use crate::write;

/// What a field holds, and how a call may set it.
#[derive(Clone, Copy)]
pub(super) enum Kind {
    /// A string of at most this many characters.
    Text(usize),
    /// A string with no limit.
    LongText,
    Bool,
    /// An integer within these bounds.
    Int(i64, i64),
    /// An integer within these bounds, or null.
    OptionalInt(i64, i64),
    Choice(&'static [&'static str]),
    /// A timezone-aware instant, or null.
    OptionalTime,
    /// A timezone-aware instant.
    Time,
    /// The id of a row of `table`, which must sit in the call's sphere when `sphere` (an
    /// expression over the alias `x`) says where it sits.
    Ref {
        table: &'static str,
        sphere: Option<&'static str>,
    },
    /// As `Ref`, or null.
    OptionalRef {
        table: &'static str,
        sphere: Option<&'static str>,
    },
    /// The sphere the row moves to: written to `sphere_id`, which the call's own `sphere_id`
    /// (where the row sits now) cannot name.
    Move,
    /// A category's allowed lengths: ISO 8601 durations, kept as the category page keeps them.
    Durations,
    /// A Django `DurationField`, sent as whole minutes within these bounds.
    Minutes(i64, i64),
    /// The rows of `table` a many-to-many names through `join`: the call sends every id, and
    /// the set is replaced.
    Many {
        join: &'static str,
        owner: &'static str,
        column: &'static str,
        table: &'static str,
        sphere: Option<&'static str>,
    },
}

impl Kind {
    /// Whether a new row takes the field: a move and a many-to-many need the row first.
    const fn on_create(self) -> bool {
        !matches!(self, Self::Move | Self::Many { .. })
    }
}

/// A column staff may set, its JSON-schema description, and whether a new row needs it.
pub(super) struct Field {
    pub(super) name: &'static str,
    pub(super) kind: Kind,
    pub(super) required: bool,
    pub(super) about: &'static str,
}

pub(super) const fn field(name: &'static str, kind: Kind, required: bool, about: &'static str) -> Field {
    Field {
        name,
        kind,
        required,
        about,
    }
}

/// What a new row holds in a column staff do not set: Django's model default.
#[derive(Clone, Copy)]
pub(super) enum Preset {
    Text(&'static str),
    Flag(bool),
    /// The moment the row is made.
    Now,
    /// A fresh `UUIDField` value.
    Uuid,
    /// Django's `make_password(None)`: the account signs in through the provider only.
    UnusablePassword,
}

/// Which actions a model answers, by tool name.
pub(super) struct Tools {
    pub(super) list: Option<&'static str>,
    pub(super) create: Option<&'static str>,
    pub(super) update: Option<&'static str>,
    pub(super) delete: Option<&'static str>,
}

pub(super) struct Model {
    pub(super) table: &'static str,
    /// What a row is called in descriptions.
    pub(super) noun: &'static str,
    /// The sphere a row (alias `t`) belongs to; `None` for rows that belong to no sphere.
    pub(super) sphere: Option<&'static str>,
    pub(super) fields: &'static [Field],
    /// Columns a `search` argument matches, in any case.
    pub(super) search: &'static [&'static str],
    /// Columns written by the save itself: set on create, and on every save.
    pub(super) created_stamp: Option<&'static str>,
    pub(super) modified_stamp: Option<&'static str>,
    /// Columns no two rows share (with the other columns named after each): Django's unique
    /// constraints, checked before the write so the refusal says which.
    pub(super) unique: &'static [&'static [&'static str]],
    pub(super) tools: Tools,
    /// Extra columns a listing shows that staff do not set.
    pub(super) shown: &'static [&'static str],
}

pub(super) const EVENT_SPHERE: &str = "(SELECT e.sphere_id FROM event e WHERE e.id = t.event_id)";
const ENCOUNTER_SPHERE: &str = "(SELECT e.sphere_id FROM encounter e WHERE e.id = t.encounter_id)";
const CONFIG_SPHERE: &str = "(SELECT e.sphere_id FROM enrollment_config c JOIN event e ON e.id = c.event_id
                              WHERE c.id = t.enrollment_config_id)";
pub(super) const CONFIG_REF_SPHERE: &str = "(SELECT e.sphere_id FROM event e WHERE e.id = x.event_id)";

const TAG_NAME: Kind = Kind::Text(255);
pub(super) const SLUG: Kind = Kind::Text(50);

/// The column a field writes, where the call names it otherwise.
fn column(name: &'static str) -> &'static str {
    match name {
        "to_sphere_id" => "sphere_id",
        "offer_claim_window_minutes" => "offer_claim_window",
        other => other,
    }
}

const MOVE: Field = field(
    "to_sphere_id",
    Kind::Move,
    false,
    "The sphere to move the row to (see list_spheres)",
);

pub(super) const EVENT: Kind = Kind::Ref {
    table: "event",
    sphere: Some("x.sphere_id"),
};
pub(super) const EVENT_ABOUT: &str = "The event it belongs to, within the sphere (see list_events)";

const MICROSECONDS_PER_MINUTE: i64 = 60_000_000;

pub(super) const MODELS: &[Model] = &[
    Model {
        table: "tag_category",
        noun: "tag category",
        sphere: None,
        fields: &[
            field("name", TAG_NAME, true, "Shown above its tags"),
            field("slug", SLUG, true, "Unique; letters, digits, dashes"),
        ],
        search: &["name", "slug"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["slug"]],
        tools: Tools {
            list: Some("list_tag_categories"),
            create: Some("create_tag_category"),
            update: Some("update_tag_category"),
            delete: Some("delete_tag_category"),
        },
        shown: &[],
    },
    Model {
        table: "tag",
        noun: "tag",
        sphere: None,
        fields: &[
            field(
                "category_id",
                Kind::Ref {
                    table: "tag_category",
                    sphere: None,
                },
                true,
                "The tag category (see list_tag_categories)",
            ),
            field(
                "parent_id",
                Kind::OptionalRef {
                    table: "tag",
                    sphere: None,
                },
                false,
                "The broader tag this one narrows, or null",
            ),
            field("name", TAG_NAME, true, "The tag as people pick it"),
            field("slug", SLUG, true, "Unique within its category"),
        ],
        search: &["name", "search_key"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["slug", "category_id"]],
        tools: Tools {
            list: Some("list_tags"),
            create: Some("create_tag"),
            update: Some("update_tag"),
            delete: Some("delete_tag"),
        },
        shown: &[],
    },
    Model {
        table: "external_tool",
        noun: "external tool",
        sphere: None,
        fields: &[
            field("name", Kind::Text(255), true, "The tool's name"),
            field("slug", SLUG, true, "Unique; its address under /tools/"),
            field("url", Kind::Text(200), true, "Where the tool lives"),
            field(
                "allowed_domains",
                Kind::LongText,
                false,
                "Domains the tool may be framed from, one per line",
            ),
            field("is_active", Kind::Bool, false, "Whether the tool is offered"),
        ],
        search: &["name", "slug"],
        created_stamp: Some("creation_time"),
        modified_stamp: Some("modification_time"),
        unique: &[&["slug"]],
        tools: Tools {
            list: Some("list_external_tools"),
            create: Some("create_external_tool"),
            update: Some("update_external_tool"),
            delete: Some("delete_external_tool"),
        },
        shown: &[],
    },
    Model {
        table: "sphere_plan",
        noun: "sphere plan",
        sphere: Some("t.sphere_id"),
        fields: &[
            field(
                "technical_partner",
                Kind::Bool,
                false,
                "Whether the sphere is a Technical Partner",
            ),
            field(
                "ticket_fee_bps",
                Kind::OptionalInt(0, 350),
                false,
                "Ticket fee in basis points, at most 350; null: the standard 350",
            ),
            field(
                "yearly_price",
                Kind::OptionalInt(0, i64::MAX),
                false,
                "Yearly price in grosze; null: no fixed price",
            ),
            field(
                "source",
                Kind::Choice(&["manual", "stripe"]),
                false,
                "manual for a deal paid by transfer (Stripe webhooks leave it alone); stripe for one billed by a subscription",
            ),
            field(
                "paid_until",
                Kind::OptionalTime,
                false,
                "The deal holds until then; null: until someone ends it",
            ),
            field(
                "stripe_customer_id",
                Kind::Text(255),
                false,
                "The sphere's Stripe customer",
            ),
            field(
                "stripe_subscription_id",
                Kind::Text(255),
                false,
                "The Stripe subscription",
            ),
            MOVE,
        ],
        search: &["stripe_customer_id"],
        created_stamp: None,
        modified_stamp: Some("modification_time"),
        unique: &[&["sphere_id"]],
        tools: Tools {
            list: Some("list_sphere_plans"),
            create: Some("create_sphere_plan"),
            update: Some("update_sphere_plan"),
            delete: Some("delete_sphere_plan"),
        },
        shown: &[],
    },
    Model {
        table: "payout_account",
        noun: "payout account",
        sphere: Some("t.sphere_id"),
        fields: &[
            field(
                "stripe_account_id",
                Kind::Text(255),
                true,
                "The connected Stripe account (acct_...), unique",
            ),
            field(
                "details_submitted",
                Kind::Bool,
                false,
                "Whether Stripe has the organizer's details",
            ),
            field("charges_enabled", Kind::Bool, false, "Whether Stripe lets it charge"),
            field("payouts_enabled", Kind::Bool, false, "Whether Stripe pays it out"),
            MOVE,
        ],
        search: &["stripe_account_id"],
        created_stamp: Some("creation_time"),
        modified_stamp: Some("modification_time"),
        unique: &[&["sphere_id"], &["stripe_account_id"]],
        tools: Tools {
            list: Some("list_payout_accounts"),
            create: Some("create_payout_account"),
            update: Some("update_payout_account"),
            delete: Some("delete_payout_account"),
        },
        shown: &[],
    },
    Model {
        table: "user_enrollment_config",
        noun: "user enrollment config",
        sphere: Some(CONFIG_SPHERE),
        fields: &[
            field(
                "enrollment_config_id",
                Kind::Ref {
                    table: "enrollment_config",
                    sphere: Some(CONFIG_REF_SPHERE),
                },
                true,
                "The enrollment config (see list_enrollment_configs)",
            ),
            field("user_email", Kind::Text(254), true, "The person's email"),
            field(
                "allowed_slots",
                Kind::Int(0, i64::MAX),
                true,
                "How many sessions they may join",
            ),
            field(
                "fetched_from_api",
                Kind::Bool,
                false,
                "Whether the slots came from the membership API",
            ),
            field("last_check", Kind::OptionalTime, false, "When the API was last asked"),
        ],
        search: &["user_email"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["user_email", "enrollment_config_id"]],
        tools: Tools {
            list: Some("list_user_enrollment_configs"),
            create: Some("create_user_enrollment_config"),
            update: Some("update_user_enrollment_config"),
            delete: Some("delete_user_enrollment_config"),
        },
        shown: &[],
    },
    Model {
        table: "domain_enrollment_config",
        noun: "domain enrollment config",
        sphere: Some(CONFIG_SPHERE),
        fields: &[
            field(
                "enrollment_config_id",
                Kind::Ref {
                    table: "enrollment_config",
                    sphere: Some(CONFIG_REF_SPHERE),
                },
                true,
                "The enrollment config (see list_enrollment_configs)",
            ),
            field("domain", Kind::Text(255), true, "The email domain, e.g. example.com"),
            field(
                "allowed_slots_per_user",
                Kind::Int(0, i64::MAX),
                true,
                "How many sessions each person with that domain may join",
            ),
        ],
        search: &["domain"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["domain", "enrollment_config_id"]],
        tools: Tools {
            list: Some("list_domain_enrollment_configs"),
            create: Some("create_domain_enrollment_config"),
            update: Some("update_domain_enrollment_config"),
            delete: Some("delete_domain_enrollment_config"),
        },
        shown: &[],
    },
    Model {
        table: "statement_of_reasons",
        noun: "statement of reasons",
        sphere: None,
        fields: &[],
        search: &["facts", "decision", "ground"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[],
        tools: Tools {
            list: Some("list_statements_of_reasons"),
            create: None,
            update: None,
            delete: Some("delete_statement_of_reasons"),
        },
        shown: &[
            "case_id",
            "created_at",
            "user_id",
            "decision",
            "ground",
            "legal_provision",
            "facts",
            "from_report",
            "automated",
        ],
    },
    Model {
        table: "content_notice",
        noun: "content notice",
        sphere: None,
        fields: &[],
        search: &["url", "explanation", "reporter_email", "reporter_name"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[],
        tools: Tools {
            list: Some("list_content_notices"),
            create: None,
            update: None,
            delete: Some("delete_content_notice"),
        },
        shown: &[
            "case_id",
            "created_at",
            "category",
            "status",
            "url",
            "explanation",
            "reporter_email",
            "resolved_at",
        ],
    },
    Model {
        table: "parley_report",
        noun: "chat report",
        sphere: None,
        fields: &[],
        search: &["body", "author_name", "room_id"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[],
        tools: Tools {
            list: Some("list_chat_reports"),
            create: None,
            update: None,
            delete: Some("delete_chat_report"),
        },
        shown: &[
            "created_at",
            "room_id",
            "message_id",
            "sphere_id",
            "reporter_id",
            "reported_user_id",
            "body",
            "status",
            "resolved_at",
        ],
    },
    Model {
        table: "ticket_order",
        noun: "ticket order",
        sphere: Some(EVENT_SPHERE),
        fields: &[
            field("reference", Kind::Text(32), false, "The order's reference, unique"),
            field(
                "guest_client",
                Kind::Text(64),
                false,
                "The guest checkout's client mark",
            ),
            field(
                "claim_mailed_at",
                Kind::OptionalTime,
                false,
                "When the ticket claim mail went out; null to send it again",
            ),
        ],
        search: &[
            "email",
            "reference",
            "stripe_checkout_session_id",
            "stripe_payment_intent_id",
        ],
        created_stamp: None,
        modified_stamp: Some("modification_time"),
        unique: &[&["reference"]],
        tools: Tools {
            list: Some("list_ticket_orders"),
            create: None,
            update: Some("update_ticket_order"),
            delete: Some("delete_ticket_order"),
        },
        shown: &[
            "event_id",
            "buyer_id",
            "email",
            "status",
            "currency",
            "total",
            "platform_fee",
            "stripe_payment_intent_id",
            "paid_at",
            "refunded_at",
        ],
    },
    Model {
        table: "user",
        noun: "account",
        sphere: None,
        fields: &[
            field("email", Kind::Text(254), false, "The account's address"),
            field("email_verified", Kind::Bool, false, "Whether the address is confirmed"),
            field(
                "pending_email",
                Kind::Text(254),
                false,
                "An address waiting for confirmation",
            ),
            field(
                "email_verification_sent_at",
                Kind::OptionalTime,
                false,
                "When the confirmation mail went out",
            ),
            field("language", Kind::Text(16), false, "The mail language: en, pl, or empty"),
            field("name", Kind::Text(255), false, "The name others see"),
            field("slug", SLUG, false, "Unique; the profile's address"),
            field(
                "user_type",
                Kind::Choice(&["active", "connected", "anonymous"]),
                false,
                "active: signs in; connected: a companion someone manages; anonymous",
            ),
            field("username", Kind::Text(150), false, "Unique sign-in name"),
            field("discord_username", Kind::Text(150), false, "Discord handle"),
            field("avatar_url", Kind::Text(500), false, "The sign-in provider's picture"),
            field(
                "avatar_source",
                Kind::Choice(&["gravatar", "provider", "uploaded"]),
                false,
                "Which picture shows",
            ),
            field("uploaded_avatar", Kind::Text(100), false, "The uploaded picture's file"),
            field(
                "claim_token",
                Kind::Text(64),
                false,
                "A companion's claim link token; empty for none",
            ),
            field(
                "manager_id",
                Kind::OptionalRef {
                    table: "user",
                    sphere: None,
                },
                false,
                "Who manages this companion, or null",
            ),
        ],
        search: &["name", "email", "username"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["username"], &["slug"]],
        tools: Tools {
            list: None,
            create: None,
            update: Some("update_user"),
            delete: None,
        },
        shown: &[],
    },
    Model {
        table: "django_site",
        noun: "site",
        sphere: None,
        fields: &[
            field("domain", Kind::Text(100), true, "The host a sphere answers on, unique"),
            field("name", Kind::Text(50), true, "Display name"),
        ],
        search: &["domain", "name"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["domain"]],
        tools: Tools {
            list: Some("list_sites"),
            create: Some("create_site"),
            update: Some("update_site"),
            delete: Some("delete_site"),
        },
        shown: &[],
    },
    Model {
        table: "sphere",
        noun: "sphere",
        sphere: Some("t.id"),
        fields: &[
            field("name", Kind::Text(255), false, "The sphere's name"),
            field(
                "site_id",
                Kind::Ref {
                    table: "django_site",
                    sphere: None,
                },
                false,
                "The site (domain) it answers on (see list_sites)",
            ),
        ],
        search: &[],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["site_id"]],
        tools: Tools {
            list: None,
            create: None,
            update: Some("update_sphere"),
            delete: Some("delete_sphere"),
        },
        shown: &[],
    },
    Model {
        table: "proposal_category",
        noun: "proposal category",
        sphere: Some(EVENT_SPHERE),
        fields: &[
            field("name", Kind::Text(255), false, "The category's name"),
            field("slug", SLUG, false, "Unique within the event"),
            field("description", Kind::LongText, false, "Shown on the proposal form"),
            field("start_time", Kind::OptionalTime, false, "When proposals open"),
            field("end_time", Kind::OptionalTime, false, "When proposals close"),
            field(
                "max_participants_limit",
                Kind::Int(0, i64::MAX),
                false,
                "The most seats a proposal may ask",
            ),
            field(
                "min_participants_limit",
                Kind::Int(0, i64::MAX),
                false,
                "The fewest seats a proposal may ask",
            ),
            field(
                "asks_availability",
                Kind::Bool,
                false,
                "Whether the form asks when the host can run it",
            ),
            field(
                "promotion_mode",
                Kind::Choice(&["auto", "offer_claim"]),
                false,
                "auto seats the waiting list at once; offer_claim offers the seat for a while",
            ),
            field(
                "offer_claim_window_minutes",
                Kind::Minutes(1, 10_080),
                false,
                "How long an offered seat waits to be claimed, in minutes; a week at most",
            ),
            field(
                "durations",
                Kind::Durations,
                false,
                "The lengths a proposal may ask, as ISO 8601 durations such as PT2H30M",
            ),
            field("event_id", EVENT, false, EVENT_ABOUT),
        ],
        search: &["name", "slug"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["slug", "event_id"]],
        tools: Tools {
            list: None,
            create: None,
            update: Some("update_proposal_category"),
            delete: Some("delete_proposal_category"),
        },
        shown: &[],
    },
    Model {
        table: "facilitator",
        noun: "facilitator",
        sphere: Some(EVENT_SPHERE),
        fields: &[
            field("display_name", Kind::Text(255), false, "The name the programme shows"),
            field("slug", SLUG, false, "Unique within the event"),
            field("internal_comment", Kind::LongText, false, "Organizers' note"),
            field("is_collective", Kind::Bool, false, "Whether it names a group"),
            field(
                "organizer_id",
                Kind::OptionalRef {
                    table: "user",
                    sphere: None,
                },
                false,
                "The organizer who looks after them, or null",
            ),
            field(
                "accreditation_type",
                Kind::Choice(&["none", "standard", "guest", "honorary", "creator"]),
                false,
                "The accreditation they hold; creator is the one the agenda sync gives and takes",
            ),
            field(
                "user_id",
                Kind::OptionalRef {
                    table: "user",
                    sphere: None,
                },
                false,
                "The account the facilitator is, or null",
            ),
            field(
                "guild_id",
                Kind::OptionalRef {
                    table: "guild",
                    sphere: Some("x.sphere_id"),
                },
                false,
                "The sphere's guild they stand for, or null",
            ),
            field(
                "ident",
                Kind::Text(64),
                false,
                "The import's own id; unique within the event unless empty",
            ),
            field(
                "deleted_at",
                Kind::OptionalTime,
                false,
                "When they were put in the bin; null takes them out of it",
            ),
            field("event_id", EVENT, false, EVENT_ABOUT),
        ],
        search: &["display_name", "slug"],
        created_stamp: None,
        modified_stamp: None,
        unique: &[&["slug", "event_id"], &["ident", "event_id"]],
        tools: Tools {
            list: None,
            create: None,
            update: Some("update_facilitator"),
            delete: Some("delete_facilitator"),
        },
        shown: &[],
    },
    Model {
        table: "encounter",
        noun: "encounter",
        sphere: Some("t.sphere_id"),
        fields: &[
            field(
                "creator_id",
                Kind::Ref {
                    table: "user",
                    sphere: None,
                },
                true,
                "Who organizes it (see find_users)",
            ),
            field("title", Kind::Text(255), true, "The encounter's title"),
            field("description", Kind::LongText, false, "What it is about"),
            field("game", Kind::Text(255), false, "The game played"),
            field("start_time", Kind::Time, true, "When it starts"),
            field("end_time", Kind::OptionalTime, false, "When it ends, or null"),
            field("place", Kind::Text(255), false, "Where it happens"),
            field(
                "max_participants",
                Kind::Int(0, i64::MAX),
                false,
                "Seats; 0 for no limit",
            ),
            field("is_public", Kind::Bool, false, "Whether the sphere's page lists it"),
            field("share_code", Kind::Text(6), true, "The code in its /e/ link, unique"),
            MOVE,
        ],
        search: &["title"],
        created_stamp: Some("creation_time"),
        modified_stamp: None,
        unique: &[&["share_code"]],
        tools: Tools {
            list: Some("list_encounters"),
            create: Some("create_encounter"),
            update: Some("update_encounter"),
            delete: None,
        },
        shown: &[],
    },
    Model {
        table: "encounter_rsvp",
        noun: "encounter signup",
        sphere: Some(ENCOUNTER_SPHERE),
        fields: &[
            field(
                "encounter_id",
                Kind::Ref {
                    table: "encounter",
                    sphere: Some("x.sphere_id"),
                },
                true,
                "The encounter (see list_encounters)",
            ),
            field(
                "user_id",
                Kind::Ref {
                    table: "user",
                    sphere: None,
                },
                true,
                "The account signed up (see find_users)",
            ),
        ],
        search: &[],
        created_stamp: Some("creation_time"),
        modified_stamp: None,
        unique: &[&["encounter_id", "user_id"]],
        tools: Tools {
            list: Some("list_encounter_rsvps"),
            create: Some("create_encounter_rsvp"),
            update: Some("update_encounter_rsvp"),
            delete: Some("delete_encounter_rsvp"),
        },
        shown: &["creation_time"],
    },
];

/// Which model and action a tool name stands for.
fn models() -> impl Iterator<Item = &'static Model> {
    MODELS.iter().chain(record_models::MODELS)
}

pub(super) fn find(name: &str) -> Option<(&'static Model, Action)> {
    models().find_map(|model| {
        let tools = &model.tools;
        [
            (tools.list, Action::List),
            (tools.create, Action::Create),
            (tools.update, Action::Update),
            (tools.delete, Action::Delete),
        ]
        .into_iter()
        .find(|(tool, _)| *tool == Some(name))
        .map(|(_, action)| (model, action))
    })
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Action {
    List,
    Create,
    Update,
    Delete,
}

/// Every tool name the models answer, in the order the catalog lists them.
pub(super) fn names() -> impl Iterator<Item = &'static str> {
    models().flat_map(|model| {
        [
            model.tools.list,
            model.tools.create,
            model.tools.update,
            model.tools.delete,
        ]
        .into_iter()
        .flatten()
    })
}

fn schema_of(kind: Kind) -> Value {
    match kind {
        Kind::Text(max_length) => json!({ "maxLength": max_length, "type": "string" }),
        Kind::LongText => json!({ "type": "string" }),
        Kind::Bool => json!({ "type": "boolean" }),
        Kind::Int(minimum, maximum) | Kind::Minutes(minimum, maximum) => bounded(minimum, maximum),
        Kind::OptionalInt(minimum, maximum) => json!({ "anyOf": [bounded(minimum, maximum), { "type": "null" }] }),
        Kind::Choice(choices) => json!({ "enum": choices, "type": "string" }),
        Kind::Time => json!({ "format": "date-time", "type": "string" }),
        Kind::OptionalTime => json!({ "anyOf": [{ "format": "date-time", "type": "string" }, { "type": "null" }] }),
        Kind::Durations => json!({ "items": { "type": "string" }, "type": "array" }),
        Kind::Many { .. } => json!({ "items": { "type": "integer" }, "type": "array" }),
        Kind::Ref { .. } | Kind::Move => json!({ "type": "integer" }),
        Kind::OptionalRef { .. } => json!({ "anyOf": [{ "type": "integer" }, { "type": "null" }] }),
    }
}

fn bounded(minimum: i64, maximum: i64) -> Value {
    if maximum == i64::MAX {
        json!({ "minimum": minimum, "type": "integer" })
    } else {
        json!({ "maximum": maximum, "minimum": minimum, "type": "integer" })
    }
}

fn title(name: &str) -> String {
    name.split('_')
        .map(|word| {
            let mut letters = word.chars();
            letters.next().map_or_else(String::new, |first| {
                format!("{}{}", first.to_uppercase(), letters.as_str())
            })
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn property(name: &str, mut schema: Value, about: &str) -> Value {
    if let Value::Object(map) = &mut schema {
        map.insert("description".to_owned(), json!(about));
        map.insert("title".to_owned(), json!(title(name)));
    }
    schema
}

/// The catalog entry of one tool, as Django's pydantic models write theirs.
fn describe_tool(model: &Model, action: Action, name: &str) -> Value {
    let mut properties = Map::new();
    let mut required: Vec<&str> = Vec::new();
    if model.sphere.is_some() {
        properties.insert(
            "sphere_id".to_owned(),
            property(
                "sphere_id",
                json!({ "type": "integer" }),
                "The sphere the row belongs to (see list_spheres)",
            ),
        );
        required.push("sphere_id");
    }
    let noun = model.noun;
    let description = match action {
        Action::List => {
            properties.insert(
                "search".to_owned(),
                property(
                    "search",
                    json!({ "default": "", "type": "string" }),
                    "Only rows containing this text, in any case",
                ),
            );
            format!("List every {noun}, newest first; at most 200.")
        }
        Action::Create => {
            for field in model.fields.iter().filter(|field| field.kind.on_create()) {
                properties.insert(
                    field.name.to_owned(),
                    property(field.name, schema_of(field.kind), field.about),
                );
                if field.required {
                    required.push(field.name);
                }
            }
            format!("Add a {noun}, as Django's admin adds one.")
        }
        Action::Update => {
            properties.insert(
                "pk".to_owned(),
                property("pk", json!({ "type": "integer" }), "The row's id"),
            );
            required.push("pk");
            for field in model.fields {
                properties.insert(
                    field.name.to_owned(),
                    property(field.name, schema_of(field.kind), field.about),
                );
            }
            format!("Change a {noun}: only the fields sent change.")
        }
        Action::Delete => {
            properties.insert(
                "pk".to_owned(),
                property("pk", json!({ "type": "integer" }), "The row's id"),
            );
            required.push("pk");
            format!("Delete a {noun} and every row that cascades from it, as Django's admin deletes one.")
        }
    };
    json!({
        "name": name,
        "description": description,
        "inputSchema": {
            "properties": properties,
            "required": required,
            "title": format!("_{}Input", title(name).replace(' ', "")),
            "type": "object",
        },
    })
}

/// The catalog entries of every tool the models answer.
pub(super) fn describe() -> Vec<Value> {
    names()
        .filter_map(|name| find(name).map(|(model, action)| describe_tool(model, action, name)))
        .collect()
}

/// A value read from a call, ready to bind.
#[derive(Clone)]
enum Typed {
    Text(String),
    Bool(bool),
    Int(Option<i64>),
    Time(Option<Stamp>),
    /// JSON text for a `JSONField`.
    Json(String),
    /// Microseconds for a `DurationField`.
    Duration(i64),
    Uuid(DjangoUuid),
}

impl Typed {
    fn bound(&self) -> Bound<'_> {
        match self {
            Self::Text(text) => Bound::Text(Some(std::borrow::Cow::Borrowed(text.as_str()))),
            Self::Bool(flag) => Bound::Boolean(Some(*flag)),
            Self::Int(number) => Bound::BigInteger(*number),
            Self::Time(Some(stamp)) => <Bound<'_> as From<&Stamp>>::from(stamp),
            Self::Time(None) => <Stamp as db::Nullable>::null(),
            Self::Json(text) => <Bound<'_> as From<&JsonText<&str>>>::from(&JsonText(text.as_str())),
            Self::Duration(micros) => <Bound<'_> as From<&DjangoDuration>>::from(&DjangoDuration(*micros)),
            Self::Uuid(uuid) => <Bound<'_> as From<&DjangoUuid>>::from(uuid),
        }
    }
}

/// Reads the field from the call when it was sent; notes what is wrong with it.
fn read(args: &mut Args, field: &Field) -> Option<Typed> {
    let name = field.name;
    if !args.sent(name) {
        return None;
    }
    let nullable = matches!(
        field.kind,
        Kind::OptionalInt(..) | Kind::OptionalTime | Kind::OptionalRef { .. }
    );
    if nullable && args.is_null(name) {
        return Some(if matches!(field.kind, Kind::OptionalTime) {
            Typed::Time(None)
        } else {
            Typed::Int(None)
        });
    }
    match field.kind {
        Kind::Text(max_length) => {
            let text = args.string(name);
            if text.chars().count() > max_length {
                args.invalid_length(name, max_length);
            }
            Some(Typed::Text(text))
        }
        Kind::LongText => Some(Typed::Text(args.string(name))),
        Kind::Bool => Some(Typed::Bool(args.flag(name, false))),
        Kind::Int(minimum, maximum) | Kind::OptionalInt(minimum, maximum) => {
            let number = args.int(name);
            args.at_least(name, Some(number), minimum);
            if number > maximum {
                args.problem(name, &format!("Input should be less than or equal to {maximum}"));
            }
            Some(Typed::Int(Some(number)))
        }
        Kind::Ref { .. } | Kind::OptionalRef { .. } | Kind::Move => Some(Typed::Int(Some(args.int(name)))),
        Kind::Minutes(minimum, maximum) => {
            let minutes = args.int(name);
            args.at_least(name, Some(minutes), minimum);
            if minutes > maximum {
                args.problem(name, &format!("Input should be less than or equal to {maximum}"));
            }
            Some(Typed::Duration(minutes.saturating_mul(MICROSECONDS_PER_MINUTE)))
        }
        Kind::Durations => Some(Typed::Json(durations(args, name))),
        Kind::Many { .. } => None,
        Kind::Choice(choices) => Some(Typed::Text(args.choice(name, choices))),
        Kind::Time | Kind::OptionalTime => Some(Typed::Time(Some(args.datetime(name).stored))),
    }
}

/// The lengths sent, each rebuilt as the category page writes it (`normalize_duration`).
fn durations(args: &mut Args, name: &str) -> String {
    let sent: Vec<String> = args
        .raw(name)
        .and_then(|raw| serde_json::from_value(raw).ok())
        .unwrap_or_else(|| {
            args.problem(name, "Input should be a valid list");
            Vec::new()
        });
    let mut lengths: Vec<String> = Vec::new();
    for length in &sent {
        match normalize(length) {
            Some(length) if !lengths.contains(&length) => lengths.push(length),
            Some(_) => {}
            None => args.invalid(
                name,
                &format!("{length} is not a length such as PT2H30M, a day at most"),
            ),
        }
    }
    Value::from(lengths).to_string()
}

/// What a new row holds in a field the call left out: Django's model default.
fn default_of(field: &Field) -> Typed {
    match field.kind {
        Kind::Text(_) | Kind::LongText => Typed::Text(String::new()),
        Kind::Bool => Typed::Bool(false),
        Kind::Int(..) | Kind::OptionalInt(..) | Kind::Ref { .. } | Kind::OptionalRef { .. } | Kind::Move => {
            Typed::Int(None)
        }
        Kind::Durations | Kind::Many { .. } => Typed::Json("[]".to_owned()),
        Kind::Minutes(..) => Typed::Duration(0),
        Kind::Choice(choices) => Typed::Text(choices.first().copied().unwrap_or_default().to_owned()),
        Kind::Time | Kind::OptionalTime => Typed::Time(None),
    }
}

/// Builds SQL with the database's own placeholders.
struct Sql {
    text: String,
    values: Vec<Typed>,
}

impl Sql {
    fn new(text: &str) -> Self {
        Self {
            text: text.to_owned(),
            values: Vec::new(),
        }
    }

    fn push(&mut self, text: &str) -> &mut Self {
        self.text.push_str(text);
        self
    }

    fn bind(&mut self, value: Typed) -> &mut Self {
        // NOTE: Postgres takes an `interval` only through the cast; SQLite's integer passes it.
        let interval = matches!(value, Typed::Duration(_));
        self.values.push(value);
        if interval {
            self.text.push_str("CAST(");
        }
        if on_postgres() {
            self.text.push('$');
            self.text.push_str(&self.values.len().to_string());
        } else {
            self.text.push('?');
        }
        if interval {
            self.text.push_str(" AS INTERVAL)");
        }
        self
    }

    fn query(&self) -> laravel::Result<db::AnyQuery<'_>> {
        let mut query = db::default_connection()?.query(AssertSqlSafe(self.text.clone()));
        for value in &self.values {
            query = query.bind(value.bound());
        }
        Ok(query)
    }
}

fn quoted(name: &str) -> String {
    format!("\"{name}\"")
}

/// Whether a row of `table` with this id exists in `sphere_id` (when `sphere` says where it
/// sits).
async fn exists_in(table: &str, sphere: Option<&str>, id: i64, sphere_id: Option<i64>) -> laravel::Result<bool> {
    let mut sql = Sql::new(&format!("SELECT x.id FROM {} x WHERE x.id = ", quoted(table)));
    sql.bind(Typed::Int(Some(id)));
    if let (Some(expression), Some(sphere_id)) = (sphere, sphere_id) {
        sql.push(&format!(" AND {expression} = "));
        sql.bind(Typed::Int(Some(sphere_id)));
    }
    Ok(sql.query()?.scalar::<i64>().await?.is_some())
}

/// The row `pk` of the model, when it sits in the call's sphere.
async fn owned(model: &Model, pk: i64, sphere_id: Option<i64>) -> laravel::Result<bool> {
    let mut sql = Sql::new(&format!("SELECT t.id FROM {} t WHERE t.id = ", quoted(model.table)));
    sql.bind(Typed::Int(Some(pk)));
    if let (Some(expression), Some(sphere_id)) = (model.sphere, sphere_id) {
        sql.push(&format!(" AND {expression} = "));
        sql.bind(Typed::Int(Some(sphere_id)));
    }
    Ok(sql.query()?.scalar::<i64>().await?.is_some())
}

/// One row as a listing shows it: its id, the fields staff set and the columns shown.
fn row_json(model: &Model, row: &AnyRow) -> Value {
    let mut out = Map::new();
    out.insert("id".to_owned(), json!(row.try_get::<i64>("id").unwrap_or_default()));
    if model.sphere == Some("t.sphere_id") {
        out.insert(
            "sphere_id".to_owned(),
            json!(row.try_get::<i64>("sphere_id").unwrap_or_default()),
        );
    }
    for field in model.fields {
        let value = match field.kind {
            Kind::Move | Kind::Many { .. } => continue,
            Kind::Durations => row
                .try_get::<String>(field.name)
                .ok()
                .and_then(|text| serde_json::from_str(&text).ok())
                .unwrap_or_else(|| json!([])),
            Kind::Minutes(..) => json!(
                row.try_get::<String>(field.name)
                    .ok()
                    .and_then(|text| micros_from_text(&text))
                    .map(|micros| micros.checked_div(MICROSECONDS_PER_MINUTE).unwrap_or_default())
            ),
            Kind::Text(_) | Kind::LongText | Kind::Choice(_) => json!(row.try_get::<String>(field.name).ok()),
            Kind::Bool => json!(row.try_get::<bool>(field.name).ok()),
            Kind::Int(..) | Kind::OptionalInt(..) | Kind::Ref { .. } | Kind::OptionalRef { .. } => {
                json!(row.try_get::<Option<i64>>(field.name).ok().flatten())
            }
            Kind::Time | Kind::OptionalTime => json!(
                row.try_get::<Option<Stamp>>(field.name)
                    .ok()
                    .flatten()
                    .map(|stamp| iso(&stamp))
            ),
        };
        out.insert(field.name.to_owned(), value);
    }
    for column in model.shown {
        out.insert((*column).to_owned(), shown(row, column));
    }
    Value::Object(out)
}

/// Shown columns that hold a flag.
const FLAGS: &[&str] = &[
    "details_submitted",
    "charges_enabled",
    "payouts_enabled",
    "from_report",
    "automated",
    "allow_anonymous_proposals",
];

/// A shown column, read by what its name says it holds.
fn shown(row: &AnyRow, column: &str) -> Value {
    if column.ends_with("_at") || column.ends_with("_time") {
        return json!(
            row.try_get::<Option<Stamp>>(column)
                .ok()
                .flatten()
                .map(|stamp| iso(&stamp))
        );
    }
    if FLAGS.contains(&column) {
        return json!(row.try_get::<bool>(column).ok());
    }
    if column.ends_with("_id") && column != "room_id" && column != "stripe_account_id" {
        return json!(row.try_get::<Option<i64>>(column).ok().flatten());
    }
    json!(row.try_get::<Option<String>>(column).ok().flatten())
}

fn columns(model: &Model) -> String {
    let mut columns = vec!["t.id".to_owned()];
    if model.sphere == Some("t.sphere_id") {
        columns.push("t.sphere_id".to_owned());
    }
    columns.extend(model.fields.iter().filter_map(|field| match field.kind {
        Kind::Move | Kind::Many { .. } => None,
        Kind::Durations | Kind::Minutes(..) => Some(format!(
            "CAST(t.{} AS TEXT) AS {}",
            quoted(column(field.name)),
            quoted(field.name)
        )),
        Kind::Text(_)
        | Kind::LongText
        | Kind::Bool
        | Kind::Int(..)
        | Kind::OptionalInt(..)
        | Kind::Choice(_)
        | Kind::OptionalTime
        | Kind::Time
        | Kind::Ref { .. }
        | Kind::OptionalRef { .. } => Some(format!("t.{}", quoted(field.name))),
    }));
    columns.extend(model.shown.iter().map(|column| format!("t.{}", quoted(column))));
    columns.join(", ")
}

/// The most rows a listing returns.
const LIST_LIMIT: i64 = 200;

async fn list(model: &Model, sphere_id: Option<i64>, search: &str) -> laravel::Result<Value> {
    let mut sql = Sql::new(&format!(
        "SELECT {} FROM {} t WHERE 1 = 1",
        columns(model),
        quoted(model.table)
    ));
    if let (Some(expression), Some(sphere_id)) = (model.sphere, sphere_id) {
        sql.push(&format!(" AND {expression} = "));
        sql.bind(Typed::Int(Some(sphere_id)));
    }
    let search = search.trim().to_lowercase();
    if !search.is_empty() && !model.search.is_empty() {
        sql.push(" AND (");
        for (index, column) in model.search.iter().enumerate() {
            if index > 0 {
                sql.push(" OR ");
            }
            sql.push(&format!("LOWER(t.{}) LIKE ", quoted(column)));
            sql.bind(Typed::Text(format!("%{search}%")));
        }
        sql.push(")");
    }
    sql.push(&format!(" ORDER BY t.id DESC LIMIT {LIST_LIMIT}"));
    let rows = sql.query()?.select().await?;
    Ok(Value::Array(rows.iter().map(|row| row_json(model, row)).collect()))
}

async fn fetch(model: &Model, pk: i64) -> laravel::Result<Value> {
    let mut sql = Sql::new(&format!(
        "SELECT {} FROM {} t WHERE t.id = ",
        columns(model),
        quoted(model.table)
    ));
    sql.bind(Typed::Int(Some(pk)));
    let Some(row) = sql.query()?.select_one().await? else {
        return Ok(Value::Null);
    };
    let mut shown = row_json(model, &row);
    for field in model.fields {
        let Kind::Many {
            join, owner, column, ..
        } = field.kind
        else {
            continue;
        };
        let mut ids = Sql::new(&format!(
            "SELECT {0} FROM {1} WHERE {2} = ",
            quoted(column),
            quoted(join),
            quoted(owner)
        ));
        ids.bind(Typed::Int(Some(pk)))
            .push(&format!(" ORDER BY {}", quoted(column)));
        let ids: Vec<(i64,)> = ids.query()?.select_as().await?;
        if let Value::Object(map) = &mut shown {
            map.insert(
                field.name.to_owned(),
                ids.into_iter().map(|(id,)| id).collect::<Vec<_>>().into(),
            );
        }
    }
    Ok(shown)
}

/// Refuses values that name a foreign row or break a unique constraint.
async fn check(
    model: &Model,
    values: &[(&'static str, Typed)],
    pk: Option<i64>,
    sphere_id: Option<i64>,
) -> laravel::Result<Result<(), ToolError>> {
    for (name, value) in values {
        let Some(field) = model.fields.iter().find(|field| field.name == *name) else {
            continue;
        };
        if let (Kind::Ref { table, sphere } | Kind::OptionalRef { table, sphere }, Typed::Int(Some(id))) =
            (field.kind, value)
            && !exists_in(table, sphere, *id, sphere_id).await?
        {
            return Ok(Err(ToolError::NotFound));
        }
        if let (Kind::Move, Typed::Int(Some(id))) = (field.kind, value)
            && !exists_in("sphere", None, *id, None).await?
        {
            return Ok(Err(ToolError::NotFound));
        }
    }
    for columns in model.unique {
        let mut sql = Sql::new(&format!("SELECT t.id FROM {} t WHERE 1 = 1", quoted(model.table)));
        let mut complete = true;
        if columns.contains(&"ident") {
            // NOTE: Django's constraint leaves rows without an ident alone.
            sql.push(" AND t.ident <> ''");
        }
        for name in *columns {
            match values.iter().find(|(sent, _)| column(sent) == *name) {
                Some((_, value)) => {
                    sql.push(&format!(" AND t.{} = ", quoted(name)));
                    sql.bind(value.clone());
                }
                None if *name == "sphere_id" => {
                    sql.push(" AND t.sphere_id = ");
                    sql.bind(Typed::Int(sphere_id));
                }
                None => match pk {
                    Some(pk) => {
                        sql.push(&format!(
                            " AND t.{0} = (SELECT u.{0} FROM {1} u WHERE u.id = ",
                            quoted(name),
                            quoted(model.table)
                        ));
                        sql.bind(Typed::Int(Some(pk)));
                        sql.push(")");
                    }
                    None => complete = false,
                },
            }
        }
        if !complete
            || (pk.is_some()
                && !columns
                    .iter()
                    .any(|name| values.iter().any(|(sent, _)| column(sent) == *name)))
        {
            continue;
        }
        if let Some(pk) = pk {
            sql.push(" AND t.id <> ");
            sql.bind(Typed::Int(Some(pk)));
        }
        if sql.query()?.scalar::<i64>().await?.is_some() {
            return Ok(Err(ToolError::Message(format!(
                "A {} with this {} already exists.",
                model.noun,
                columns.join(" and ")
            ))));
        }
    }
    Ok(Ok(()))
}

/// Columns the save writes itself: Tag's search key from its name.
fn derived(model: &Model, values: &[(&'static str, Typed)]) -> Vec<(&'static str, Typed)> {
    let mut extra = Vec::new();
    if model.table == "tag"
        && let Some((_, Typed::Text(name))) = values.iter().find(|(column, _)| *column == "name")
    {
        extra.push((
            "search_key",
            Typed::Text(crate::http::handlers::board::search_key(name)),
        ));
    }
    extra
}

async fn create(model: &Model, sphere_id: Option<i64>, mut values: Vec<(&'static str, Typed)>) -> laravel::Result<i64> {
    let now = stored(laravel::now().timestamp());
    for field in model.fields.iter().filter(|field| field.kind.on_create()) {
        if !values.iter().any(|(name, _)| *name == field.name) {
            values.push((field.name, default_of(field)));
        }
    }
    values.extend(derived(model, &values));
    for (column, preset) in model.tools.create.map_or(&[][..], record_models::presets) {
        values.push((
            column,
            match preset {
                Preset::Text(text) => Typed::Text((*text).to_owned()),
                Preset::Flag(flag) => Typed::Bool(*flag),
                Preset::Now => Typed::Time(Some(now.clone())),
                Preset::Uuid => Typed::Uuid(DjangoUuid::random()),
                Preset::UnusablePassword => Typed::Text(crate::accounts::unusable_password()),
            },
        ));
    }
    if let Some(column) = model.created_stamp {
        values.push((column, Typed::Time(Some(now.clone()))));
    }
    if let Some(column) = model.modified_stamp {
        values.push((column, Typed::Time(Some(now))));
    }
    if model.sphere == Some("t.sphere_id") {
        values.push(("sphere_id", Typed::Int(sphere_id)));
    }
    let names: Vec<String> = values.iter().map(|(name, _)| quoted(column(name))).collect();
    let mut sql = Sql::new(&format!(
        "INSERT INTO {} ({}) VALUES (",
        quoted(model.table),
        names.join(", ")
    ));
    for (index, (_, value)) in values.into_iter().enumerate() {
        if index > 0 {
            sql.push(", ");
        }
        sql.bind(value);
    }
    sql.push(") RETURNING id");
    Ok(sql.query()?.insert_returning_id().await?.unwrap_or_default())
}

async fn update(model: &Model, pk: i64, mut values: Vec<(&'static str, Typed)>) -> laravel::Result<()> {
    values.extend(derived(model, &values));
    if let Some(column) = model.modified_stamp {
        values.push((column, Typed::Time(Some(stored(laravel::now().timestamp())))));
    }
    if values.is_empty() {
        return Ok(());
    }
    let mut sql = Sql::new(&format!("UPDATE {} SET ", quoted(model.table)));
    for (index, (name, value)) in values.into_iter().enumerate() {
        if index > 0 {
            sql.push(", ");
        }
        sql.push(&format!("{} = ", quoted(column(name))));
        sql.bind(value);
    }
    sql.push(" WHERE id = ");
    sql.bind(Typed::Int(Some(pk)));
    sql.query()?.update().await?;
    Ok(())
}

/// The many-to-many sets a call sent, each id read within the call's sphere.
fn sets_sent(model: &'static Model, args: &mut Args) -> Vec<(&'static Field, Vec<i64>)> {
    let mut sets = Vec::new();
    for field in model.fields {
        if matches!(field.kind, Kind::Many { .. }) && args.sent(field.name) {
            sets.push((field, args.ints(field.name)));
        }
    }
    sets
}

/// Whether every id a set names is a row of its table in the call's sphere.
async fn sets_exist(sets: &[(&'static Field, Vec<i64>)], sphere_id: Option<i64>) -> laravel::Result<bool> {
    for (field, ids) in sets {
        if let Kind::Many { table, sphere, .. } = field.kind {
            for id in ids {
                if !exists_in(table, sphere, *id, sphere_id).await? {
                    return Ok(false);
                }
            }
        }
    }
    Ok(true)
}

/// Replaces each set sent with the ids sent, as Django's admin saves a many-to-many.
async fn replace_sets(pk: i64, sets: &[(&'static Field, Vec<i64>)]) -> laravel::Result<()> {
    for (field, ids) in sets {
        let Kind::Many {
            join, owner, column, ..
        } = field.kind
        else {
            continue;
        };
        let mut clear = Sql::new(&format!("DELETE FROM {} WHERE {} = ", quoted(join), quoted(owner)));
        clear.bind(Typed::Int(Some(pk)));
        clear.query()?.update().await?;
        let mut unique = ids.clone();
        unique.sort_unstable();
        unique.dedup();
        for id in unique {
            let mut add = Sql::new(&format!(
                "INSERT INTO {} ({}, {}) VALUES (",
                quoted(join),
                quoted(owner),
                quoted(column)
            ));
            add.bind(Typed::Int(Some(pk)))
                .push(", ")
                .bind(Typed::Int(Some(id)))
                .push(")");
            add.query()?.insert().await?;
        }
    }
    Ok(())
}

async fn delete(model: &'static Model, sphere_id: Option<i64>, args: Args, pk: i64) -> Outcome {
    refuse!(args.finish());
    let deleted = write::transaction(async |_| {
        if !owned(model, pk, sphere_id).await? {
            return Ok(None);
        }
        Ok(Some(cascade::delete(model.table, pk).await?))
    })
    .await?;
    match deleted {
        None => Ok(Err(ToolError::NotFound)),
        Some(Deletion::Protected(table)) => Ok(Err(ToolError::Message(format!(
            "Cannot delete the {}: rows of {table} are protected from it.",
            model.noun
        )))),
        Some(Deletion::Deleted(rows)) => {
            let taken: u64 = rows.values().sum();
            tracing::info!(table = model.table, pk, rows = taken, "admin row deleted");
            Ok(Ok(dumps(&json!({ "deleted": pk }))))
        }
    }
}

async fn save(model: &'static Model, sphere_id: Option<i64>, mut args: Args, pk: Option<i64>) -> Outcome {
    let mut values = Vec::new();
    for field in model.fields {
        if pk.is_none() && !field.kind.on_create() {
            continue;
        }
        match read(&mut args, field) {
            Some(value) => values.push((field.name, value)),
            None if pk.is_none() && field.required => args.problem(field.name, "Field required"),
            None => {}
        }
    }
    let sets = if pk.is_some() {
        sets_sent(model, &mut args)
    } else {
        Vec::new()
    };
    refuse!(args.finish());
    let written = write::transaction(async |_| {
        if let Some(sphere_id) = sphere_id
            && !exists_in("sphere", None, sphere_id, None).await?
        {
            return Ok(Err(ToolError::NotFound));
        }
        if let Some(pk) = pk
            && !owned(model, pk, sphere_id).await?
        {
            return Ok(Err(ToolError::NotFound));
        }
        if !sets_exist(&sets, sphere_id).await? {
            return Ok(Err(ToolError::NotFound));
        }
        if let Err(refusal) = check(model, &values, pk, sphere_id).await? {
            return Ok(Err(refusal));
        }
        let id = match pk {
            Some(pk) => {
                update(model, pk, values).await?;
                replace_sets(pk, &sets).await?;
                pk
            }
            None => create(model, sphere_id, values).await?,
        };
        Ok(Ok(id))
    })
    .await;
    let id = refuse!(written?);
    tracing::info!(table = model.table, id, "admin row saved");
    Ok(Ok(dumps(&fetch(model, id).await?)))
}

/// Runs one of a model's tools.
pub(super) async fn call(model: &'static Model, action: Action, mut args: Args) -> Outcome {
    let sphere_id = model.sphere.map(|_| args.int("sphere_id"));
    match action {
        Action::List => {
            let search = args.string_or("search", "");
            refuse!(args.finish());
            if let Some(sphere_id) = sphere_id
                && !exists_in("sphere", None, sphere_id, None).await?
            {
                return Ok(Err(ToolError::NotFound));
            }
            Ok(Ok(dumps(&list(model, sphere_id, &search).await?)))
        }
        Action::Delete => {
            let pk = args.int("pk");
            delete(model, sphere_id, args, pk).await
        }
        Action::Create => save(model, sphere_id, args, None).await,
        Action::Update => {
            let pk = args.int("pk");
            save(model, sphere_id, args, Some(pk)).await
        }
    }
}
