//! The tables the record tools cover, and what each column accepts.

use crate::mcp::tools::record_models;

/// What a field holds, and how a call may set it.
#[derive(Clone, Copy)]
pub(crate) enum Kind {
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
    pub(super) const fn on_create(self) -> bool {
        !matches!(self, Self::Move | Self::Many { .. })
    }
}

/// A column staff may set, its JSON-schema description, and whether a new row needs it.
pub(crate) struct Field {
    pub(crate) name: &'static str,
    pub(crate) kind: Kind,
    pub(crate) required: bool,
    pub(crate) about: &'static str,
}

pub(crate) const fn field(name: &'static str, kind: Kind, required: bool, about: &'static str) -> Field {
    Field {
        name,
        kind,
        required,
        about,
    }
}

/// What a new row holds in a column staff do not set: Django's model default.
#[derive(Clone, Copy)]
pub(crate) enum Preset {
    Text(&'static str),
    Flag(bool),
    /// The moment the row is made.
    Now,
}

/// Which actions a model answers, by tool name.
pub(crate) struct Tools {
    pub(crate) list: Option<&'static str>,
    pub(crate) create: Option<&'static str>,
    pub(crate) update: Option<&'static str>,
    /// What the delete tools (`deletes.rs`) call the model, when staff may delete its rows.
    pub(crate) delete: Option<&'static str>,
}

pub(crate) struct Model {
    pub(crate) table: &'static str,
    /// What a row is called in descriptions.
    pub(crate) noun: &'static str,
    /// The sphere a row (alias `t`) belongs to; `None` for rows that belong to no sphere.
    pub(crate) sphere: Option<&'static str>,
    pub(crate) fields: &'static [Field],
    /// Columns a `search` argument matches, in any case.
    pub(crate) search: &'static [&'static str],
    /// Columns written by the save itself: set on create, and on every save.
    pub(crate) created_stamp: Option<&'static str>,
    pub(crate) modified_stamp: Option<&'static str>,
    /// Columns no two rows share (with the other columns named after each): Django's unique
    /// constraints, checked before the write so the refusal says which.
    pub(crate) unique: &'static [&'static [&'static str]],
    pub(crate) tools: Tools,
    /// Extra columns a listing shows that staff do not set.
    pub(crate) shown: &'static [&'static str],
}

pub(crate) const EVENT_SPHERE: &str = "(SELECT e.sphere_id FROM event e WHERE e.id = t.event_id)";

pub(super) const ENCOUNTER_SPHERE: &str = "(SELECT e.sphere_id FROM encounter e WHERE e.id = t.encounter_id)";

pub(super) const CONFIG_SPHERE: &str = "(SELECT e.sphere_id FROM enrollment_config c JOIN event e ON e.id = c.event_id
                              WHERE c.id = t.enrollment_config_id)";
pub(crate) const CONFIG_REF_SPHERE: &str = "(SELECT e.sphere_id FROM event e WHERE e.id = x.event_id)";

pub(super) const TAG_NAME: Kind = Kind::Text(255);

pub(crate) const SLUG: Kind = Kind::Text(50);

/// The column a field writes, where the call names it otherwise.
pub(super) fn column(name: &'static str) -> &'static str {
    match name {
        "to_sphere_id" => "sphere_id",
        "offer_claim_window_minutes" => "offer_claim_window",
        other => other,
    }
}

pub(super) const MOVE: Field = field(
    "to_sphere_id",
    Kind::Move,
    false,
    "The sphere to move the row to (see list_spheres)",
);

pub(crate) const EVENT: Kind = Kind::Ref {
    table: "event",
    sphere: Some("x.sphere_id"),
};

pub(crate) const EVENT_ABOUT: &str = "The event it belongs to, within the sphere (see list_events)";

pub(crate) const MODELS: &[Model] = &[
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
            delete: Some("tag_category"),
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
            delete: Some("tag"),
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
            delete: Some("external_tool"),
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
            delete: Some("sphere_plan"),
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
            delete: Some("payout_account"),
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
            delete: Some("user_enrollment_config"),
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
            delete: Some("domain_enrollment_config"),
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
            delete: Some("statement_of_reasons"),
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
            delete: Some("content_notice"),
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
            delete: Some("chat_report"),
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
            delete: Some("ticket_order"),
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
            delete: Some("user"),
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
            delete: Some("site"),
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
            delete: Some("sphere"),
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
            delete: Some("proposal_category"),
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
            delete: Some("facilitator"),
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
            delete: Some("encounter"),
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
            delete: Some("encounter_rsvp"),
        },
        shown: &["creation_time"],
    },
];

/// Which model and action a tool name stands for.
pub(super) fn models() -> impl Iterator<Item = &'static Model> {
    MODELS.iter().chain(record_models::MODELS)
}

pub(crate) fn find(name: &str) -> Option<(&'static Model, Action)> {
    models().find_map(|model| {
        let tools = &model.tools;
        [
            (tools.list, Action::List),
            (tools.create, Action::Create),
            (tools.update, Action::Update),
        ]
        .into_iter()
        .find(|(tool, _)| *tool == Some(name))
        .map(|(_, action)| (model, action))
    })
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Action {
    List,
    Create,
    Update,
}
