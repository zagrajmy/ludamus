//! Django's `moderation_mail.py`: the staff alert and the reporter's receipt for a notice,
//! the outcome a reporter hears, the statement of reasons the person affected gets, and a
//! staff answer from the case inbox. Every subject starts with the case reference and
//! every message asks for replies at the staff address, so an answer lands beside its case.
//! Django sends these once the transaction commits; here each is a mail job written in the
//! caller's transaction (`crate::jobs`).

use crate::http::context::Locale;
use crate::jobs::{self, Job, Mail};

pub(crate) const STAFF_EMAIL: &str = "staff@zagrajmy.net";
const UKE_URL: &str = "https://www.uke.gov.pl/";

/// Django's `NoticeCategory`, in the form's order; `category_label` names each.
pub(crate) const CATEGORIES: [&str; 8] = [
    "child_sexual_abuse",
    "child_safety",
    "threats_or_hate",
    "harassment",
    "privacy",
    "intellectual_property",
    "fraud",
    "other",
];
/// Django's `URGENT_NOTICE_CATEGORIES`, which may also come without a name and email.
pub(crate) const URGENT_CATEGORIES: [&str; 2] = ["child_sexual_abuse", "child_safety"];

pub(crate) fn reference(case_id: i64) -> String {
    format!("Z-{case_id}")
}

pub(crate) fn locale_of(language: &str) -> Locale {
    if language.starts_with("en") {
        Locale::En
    } else {
        Locale::Pl
    }
}

/// Each label spelled out in its own `t` call, so the catalog script finds it.
pub(crate) fn category_label(locale: Locale, category: &str) -> String {
    match category {
        "child_sexual_abuse" => locale.t("Child sexual abuse material"),
        "child_safety" => locale.t("Grooming or other danger to a child"),
        "threats_or_hate" => locale.t("Threats, incitement to violence or hate"),
        "harassment" => locale.t("Harassment, stalking or defamation"),
        "privacy" => locale.t("Someone's personal data or image shared without consent"),
        "intellectual_property" => locale.t("Copyright or trademark infringement"),
        "fraud" => locale.t("Fraud, scam or phishing"),
        _ => locale.t("Other illegal content"),
    }
}

fn decision_phrase(locale: Locale, decision: &str) -> String {
    match decision {
        "no_action" => locale.t("no action"),
        "warning" => locale.t("a warning"),
        "content_removed" => locale.t("removal of your content"),
        "account_suspended" => locale.t("suspension of your account"),
        _ => locale.t("removal of your account"),
    }
}

fn ground_phrase(locale: Locale, ground: &str) -> String {
    match ground {
        "illegal_content" => locale.t("the content is illegal under Polish or European Union law"),
        "terms_false_data" => locale.t("§ 4.1(1) of the Terms of Service: giving false information"),
        "terms_multiple_accounts" => locale.t("§ 4.1(2) of the Terms of Service: creating more than one account"),
        "terms_fake_signups" => locale.t("§ 4.1(3) of the Terms of Service: enrolling with no intention to attend"),
        "terms_disruption" => locale.t("§ 4.1(4) of the Terms of Service: disrupting the service"),
        "terms_misuse" => locale.t("§ 4.1(5) of the Terms of Service: using the service against its purpose"),
        "terms_others_rights" => locale.t("§ 4.1(6) of the Terms of Service: violating other users' rights"),
        "terms_unauthorised_access" => {
            locale.t("§ 4.1(8) of the Terms of Service: trying to reach other users' data without permission")
        }
        _ => locale.t("§ 4.1(7) of the Terms of Service: posting content that is unlawful or offends common decency"),
    }
}

fn subject(case_id: i64, title: &str) -> String {
    format!("[{}] {title}", reference(case_id))
}

fn redress(locale: Locale) -> String {
    locale
        .t("If you disagree, reply to this email or write to %(contact)s and a person will look at it again. You can also take the matter to a Polish court, or complain to the Office of Electronic Communications (UKE), Poland's Digital Services Coordinator: %(uke_url)s")
        .replace("%(contact)s", STAFF_EMAIL)
        .replace("%(uke_url)s", UKE_URL)
}

pub(crate) fn site_url(root_domain: &str, path: &str) -> String {
    let scheme = if root_domain.contains("localhost") {
        "http"
    } else {
        "https"
    };
    format!("{scheme}://{root_domain}{path}")
}

struct Moderation {
    subject: String,
    body: String,
    // From the staff address (a staff answer), or from the default sender.
    from_staff: bool,
}

/// Queues the mail in the surrounding transaction (Django's `transaction.on_commit`); the job
/// worker sends it once that commits.
async fn send(to: &str, mail: Moderation, case_id: i64, kind: &str) -> laravel::Result<()> {
    let job = Mail {
        to: to.to_owned(),
        subject: mail.subject,
        body: mail.body,
        from: mail.from_staff.then(|| STAFF_EMAIL.to_owned()),
        reply_to: Some(STAFF_EMAIL.to_owned()),
        headers: Vec::new(),
        calendar: None,
    };
    jobs::dispatch(&Job::Mail(job)).await?;
    tracing::info!(case = %reference(case_id), kind, "moderation mail queued");
    Ok(())
}

/// What a new notice or chat report tells staff, in the site's language.
pub(crate) struct StaffAlert<'a> {
    pub(crate) case_id: i64,
    // The notice's or the chat report's row, which the admin link opens.
    pub(crate) record_id: i64,
    // A notice's category; a chat report has none.
    pub(crate) category: Option<&'a str>,
    // The notice's URL or the reported message's room.
    pub(crate) location: &'a str,
    pub(crate) explanation: &'a str,
    pub(crate) root_domain: &'a str,
}

/// Django's `DjangoModerationMailer.alert_staff`.
pub(crate) async fn alert_staff(alert: StaffAlert<'_>) -> laravel::Result<()> {
    let locale = Locale::Pl;
    let (title, mut facts, admin) = alert.category.map_or_else(
        || {
            (
                locale.t("New chat report"),
                vec![locale.t("Chat room: %(room)s").replace("%(room)s", alert.location)],
                format!("/admin/db_main/parleyreport/{}/change/", alert.record_id),
            )
        },
        |category| {
            (
                locale
                    .t("New notice of illegal content: %(category)s")
                    .replace("%(category)s", &category_label(locale, category)),
                vec![locale.t("Content: %(url)s").replace("%(url)s", alert.location)],
                format!("/admin/db_main/contentnotice/{}/change/", alert.record_id),
            )
        },
    );
    let mut subject = subject(alert.case_id, &title);
    if alert
        .category
        .is_some_and(|category| URGENT_CATEGORIES.contains(&category))
    {
        subject = locale.t("[CHILD SAFETY] %(subject)s").replace("%(subject)s", &subject);
        facts.push(
            locale.t(
                "Read it first. Child sexual abuse material and suspected abuse also go to Dyżurnet.pl or the police.",
            ),
        );
    }
    if !alert.explanation.is_empty() {
        facts.push(
            locale
                .t("Explanation:\n%(text)s")
                .replace("%(text)s", alert.explanation),
        );
    }
    let admin = site_url(alert.root_domain, &admin);
    facts.push(locale.t("Decide in the admin: %(url)s").replace("%(url)s", &admin));
    let mail = Moderation {
        subject,
        body: facts.join("\n\n"),
        from_staff: false,
    };
    send(STAFF_EMAIL, mail, alert.case_id, "staff_alert").await
}

pub(crate) async fn send_receipt(case_id: i64, address: &str, language: &str, category: &str) -> laravel::Result<()> {
    let locale = locale_of(language);
    let body = [
        locale
            .t("Thank you. We received your report of content that may be illegal (%(category)s). Its reference is %(reference)s.")
            .replace("%(category)s", &category_label(locale, category))
            .replace("%(reference)s", &reference(case_id)),
        locale.t(
            "Zagrajmy staff will review it and write to you with the decision. To add anything, reply to this email.",
        ),
    ]
    .join("\n\n");
    let mail = Moderation {
        subject: subject(case_id, &locale.t("We received your report")),
        body,
        from_staff: false,
    };
    send(address, mail, case_id, "receipt").await
}

pub(crate) async fn send_outcome(
    case_id: i64,
    address: &str,
    language: &str,
    actioned: bool,
    text: &str,
) -> laravel::Result<()> {
    let locale = locale_of(language);
    let verdict = if actioned {
        locale.t("We reviewed your report %(reference)s and acted on the content.")
    } else {
        locale.t("We reviewed your report %(reference)s and decided not to act on the content.")
    }
    .replace("%(reference)s", &reference(case_id));
    let body = [
        verdict,
        locale.t("Why:\n%(text)s").replace("%(text)s", text),
        redress(locale),
    ]
    .join("\n\n");
    let mail = Moderation {
        subject: subject(case_id, &locale.t("Decision on your report")),
        body,
        from_staff: false,
    };
    send(address, mail, case_id, "outcome").await
}

/// The parts of a decision a statement of reasons words.
pub(crate) struct Statement<'a> {
    pub(crate) decision: &'a str,
    pub(crate) ground: &'a str,
    pub(crate) legal_provision: &'a str,
    /// The suspension's last day as `YYYY-MM-DD`; the mail words it in the reader's format.
    pub(crate) suspended_until: Option<String>,
    pub(crate) facts: &'a str,
    pub(crate) root_domain: &'a str,
    /// Whether a report led to the decision, or staff acted on their own.
    pub(crate) from_report: bool,
}

/// Django's `date_format(day, "DATE_FORMAT")`; a day that does not parse prints as given.
fn long_date(locale: Locale, iso: &str) -> String {
    let format = match locale {
        Locale::En => "N j, Y",
        Locale::Pl => "j E Y",
    };
    crate::http::context::parse_stored(&format!("{iso} 00:00:00")).map_or_else(
        || iso.to_owned(),
        |at| crate::dates::render(locale, &at.to_zoned_datetime(laravel::time::tz::TimeZone::UTC), format),
    )
}

/// Django's `_statement_body` for a decision staff reached without automated means.
pub(crate) fn statement_body(locale: Locale, statement: &Statement<'_>) -> String {
    let mut decision = decision_phrase(locale, statement.decision);
    if let Some(date) = statement.suspended_until.as_deref().map(|iso| long_date(locale, iso)) {
        decision = locale
            .t("%(decision)s until %(date)s")
            .replace("%(decision)s", &decision)
            .replace("%(date)s", &date);
    }
    let mut ground = ground_phrase(locale, statement.ground);
    if !statement.legal_provision.is_empty() {
        ground = locale
            .t("%(ground)s, under %(provision)s")
            .replace("%(ground)s", &ground)
            .replace("%(provision)s", statement.legal_provision);
    }
    let terms = site_url(statement.root_domain, "/terms-of-service/");
    [
        locale
            .t("Zagrajmy staff decided on %(decision)s.")
            .replace("%(decision)s", &decision),
        locale
            .t("What happened:\n%(facts)s")
            .replace("%(facts)s", statement.facts),
        if statement.from_report {
            locale.t("This decision followed a report from someone else.")
        } else {
            locale.t("We took this decision on our own initiative.")
        },
        locale.t("No automated means were used to find the content or reach this decision."),
        locale
            .t("Ground: %(ground)s. Terms of Service: %(url)s")
            .replace("%(ground)s", &ground)
            .replace("%(url)s", &terms),
        redress(locale),
    ]
    .join("\n\n")
}

pub(crate) async fn send_statement(
    case_id: i64,
    address: &str,
    language: &str,
    statement: &Statement<'_>,
) -> laravel::Result<()> {
    let locale = locale_of(language);
    let mail = Moderation {
        subject: subject(case_id, &locale.t("A moderation decision about your account")),
        body: statement_body(locale, statement),
        from_staff: false,
    };
    send(address, mail, case_id, "statement_of_reasons").await
}

/// The subject of a staff answer: never the case title, which may quote a reporter.
pub(crate) fn reply_subject(case_id: i64) -> String {
    subject(case_id, &Locale::Pl.t("Reply from Zagrajmy staff"))
}

/// HACK: Django sends the answer with `<case-<nonce>@zagrajmy.net>` as its Message-ID, the
/// nonce the case's mail row keeps; the framework names every message itself and refuses
/// the header, so the row's nonce and the sent message are not linked here.
pub(crate) async fn send_reply(case_id: i64, to: &str, subject: String, body: String) -> laravel::Result<()> {
    let mail = Moderation {
        subject,
        body,
        from_staff: true,
    };
    send(to, mail, case_id, "staff_reply").await
}
