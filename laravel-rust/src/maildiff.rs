//! The mails this server composes, for the data Django's own mailer renders in the comparison
//! script (`test_maildiff36.py` beside the report): with `MAILDIFF_OUT` set, the test writes
//! them as JSON in the shape that script writes, so the two diff line for line. Without it, the
//! test still checks one of each kind against Django's text.

#[cfg(test)]
mod tests {
    use laravel::time::Timestamp;

    use crate::encounter_mail::{Encounter, Guest, Reason, Sender, guest_for, message};
    use crate::http::context::Locale;
    use crate::http::handlers::accept::{Accepted, acceptance_copy};
    use crate::http::handlers::sphere_mail::{Unsubscribe, announcement, subscription_mail};
    use crate::jobs::Mail;
    use crate::shadowban_notice::{Names, copy};

    const POSTAL_ADDRESS: &str = "Zagrajmy, ul. Kostki 6, 00-001 Warszawa";

    fn app() -> laravel::Application {
        crate::app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://jobs.test".to_owned()),
                ("DB_CONNECTION", "sqlite".to_owned()),
                ("DATABASE_URL", "sqlite::memory:".to_owned()),
                ("DJANGO_SECRET_KEY", "mail-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
                ("MAIL_POSTAL_ADDRESS", POSTAL_ADDRESS.to_owned()),
            ])
            .create()
    }

    fn at(text: &str) -> Timestamp {
        text.parse().expect("a fixed time")
    }

    fn encounter() -> Encounter {
        Encounter {
            id: 7,
            share_code: "ABCDEFGH".to_owned(),
            title: "Sesja: Wiedźmin, rozdział 1".to_owned(),
            description: "Bring dice; snacks, too.\nSecond line".to_owned(),
            place: "Klub Gier, ul. Długa 5".to_owned(),
            start: at("2030-06-01T16:30:00Z"),
            end: at("2030-06-01T18:30:00Z"),
            creator_id: 1,
            sphere_id: 1,
        }
    }

    fn sender(reply_email: &str) -> Sender {
        Sender {
            organizer_name: "Org Anizator".to_owned(),
            origin: "https://jobs.test".to_owned(),
            reply_email: reply_email.to_owned(),
            from_email: "noreply@zagrajmy.net".to_owned(),
            secret: "mail-test-secret".to_owned(),
        }
    }

    /// Django's `_subject_line`, which the framework's message applies as it builds.
    fn subject(mail: &Mail) -> String {
        mail.subject.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    fn entry(kind: &str, mail: &Mail) -> serde_json::Value {
        let headers: serde_json::Map<String, serde_json::Value> = mail
            .headers
            .iter()
            .map(|(name, value)| (name.clone(), serde_json::Value::String(value.clone())))
            .collect();
        let mut entry = serde_json::json!({
            "kind": kind,
            "to": [mail.to],
            "subject": subject(mail),
            "body": mail.body,
            "headers": headers,
        });
        if let (Some(calendar), Some(fields)) = (&mail.calendar, entry.as_object_mut()) {
            fields.insert("ics".to_owned(), calendar.ics.clone().into());
            fields.insert(
                "ics_type".to_owned(),
                format!("text/calendar; method={}; charset=utf-8", calendar.method).into(),
            );
        }
        entry
    }

    fn shadowban_cases() -> [Names; 3] {
        let names = |list: &[&str]| list.iter().map(|name| (*name).to_owned()).collect::<Vec<_>>();
        [
            Names {
                event: names(&["Ala", "Ola"]),
                session: Vec::new(),
            },
            Names {
                event: Vec::new(),
                session: names(&["Ela"]),
            },
            Names {
                event: names(&["Ala"]),
                session: names(&["Ela", "Iza"]),
            },
        ]
    }

    fn rendered() -> Vec<serde_json::Value> {
        let now = Timestamp::from_second(1_906_300_000).unwrap_or_default();
        let guest = Guest {
            name: "Gracz Jeden".to_owned(),
            ..guest_for("", "gracz@example.com", true)
        };
        let mut out = Vec::new();
        for (locale, language) in [(Locale::En, "en"), (Locale::Pl, "pl")] {
            for reason in [
                Reason::Created,
                Reason::Invited,
                Reason::Joined,
                Reason::Changed,
                Reason::Left,
                Reason::Uninvited,
                Reason::Deleted,
                Reason::Full,
            ] {
                let mail = message(locale, (&encounter(), reason, &guest), &sender(""), now);
                out.push(entry(&format!("encounter-{reason:?}-{language}").to_lowercase(), &mail));
            }
        }
        let invitee = Guest {
            partstat: "NEEDS-ACTION",
            invited_only: true,
            ..guest_for("", "gracz@example.com", true)
        };
        let mail = message(
            Locale::En,
            (&encounter(), Reason::Invited, &invitee),
            &sender("rsvp@zagrajmy.net"),
            now,
        );
        out.push(entry("encounter-invited-reply", &mail));
        for (locale, language) in [(Locale::En, "en"), (Locale::Pl, "pl")] {
            for names in shadowban_cases() {
                let (title, body) = copy(locale, "Summer Con", "Dungeon, part 1", &names);
                let notice = Mail::new(
                    format!("s{language}@example.com"),
                    title,
                    format!("{body}\n\nhttps://jobs.test/event/event1/"),
                );
                out.push(entry(&format!("shadowban-{language}"), &notice));
            }
        }
        let (title, body) = announcement(Locale::En, "testserver", "Summer Con");
        let unsubscribe = Unsubscribe {
            user_id: 1,
            sphere_id: 1,
            sphere_name: "testserver".to_owned(),
        };
        let announced = subscription_mail(
            Locale::En,
            (
                "user1@example.com".to_owned(),
                title,
                format!("{body}\n\nhttps://jobs.test/event/event1/"),
            ),
            &unsubscribe,
            ("jobs.test", now),
        );
        out.push(entry("announcement-en", &announced));
        out.extend(acceptances());
        out
    }

    /// The anonymous proposer's acceptance mail, placed or not, with a title past the bell's limit.
    fn acceptances() -> Vec<serde_json::Value> {
        let long = "Sesja ".repeat(60);
        let mut out = Vec::new();
        for language in ["en", "pl"] {
            for placed in [true, false] {
                for title in ["Dungeon, part 1", long.as_str()] {
                    let accepted = Accepted {
                        session_id: 999,
                        title,
                        event_name: "Summer Con",
                        contact_email: "p@example.com",
                        contact_language: language,
                        placed,
                    };
                    let (subject, body) = acceptance_copy(language, &accepted);
                    let mail = Mail::new("p@example.com".to_owned(), subject, format!("{body}\n\nURL"));
                    let kind = format!("acceptance-{language}-{}", if placed { "True" } else { "False" });
                    out.push(entry(&kind, &mail));
                }
            }
        }
        out
    }

    /// A leader's signup for a member: seated (`notify_party_enrolled`) or held
    /// (`notify_seat_held`), as the member's bell and mail.
    fn party_mails() -> Vec<serde_json::Value> {
        use crate::http::handlers::enroll::seating::{party_enrolled_copy, seat_held_copy};
        let mut out = Vec::new();
        let mail = |(title, body): (String, String), url: &str| {
            Mail::new("gracz@example.com".to_owned(), title, format!("{body}\n\n{url}"))
        };
        for (locale, language) in [(Locale::En, "en"), (Locale::Pl, "pl")] {
            let enrolled = mail(
                party_enrolled_copy(locale, "Oona Brisk", "Lantern Walk", false),
                "https://jobs.test/event/fair/?session=7",
            );
            out.push(entry(&format!("party-enrolled-{language}"), &enrolled));
            let waiting = mail(
                party_enrolled_copy(locale, "Oona Brisk", "Lantern Walk", true),
                "https://jobs.test/event/fair/?session=7",
            );
            out.push(entry(&format!("party-waitlisted-{language}"), &waiting));
            let held = mail(
                seat_held_copy(locale, "Oona Brisk", "Lantern Walk", at("2030-06-01T16:30:00Z")),
                "https://jobs.test/offer/TOKEN/claim/",
            );
            out.push(entry(&format!("seat-held-{language}"), &held));
        }
        out
    }

    fn field<'a>(entries: &'a [serde_json::Value], kind: &str, name: &str) -> &'a str {
        entries
            .iter()
            .find(|entry| entry["kind"] == kind)
            .and_then(|entry| entry[name].as_str())
            .unwrap_or_default()
    }

    #[laravel::test(app = app)]
    fn mails_read_as_djangos(_app: laravel::Application) {
        let mut entries = rendered();
        entries.extend(party_mails());
        if let Ok(path) = std::env::var("MAILDIFF_OUT") {
            let json = serde_json::to_string_pretty(&entries).expect("the entries are JSON");
            std::fs::write(path, json).expect("MAILDIFF_OUT is writable");
        }
        assert_eq!(
            field(&entries, "encounter-invited-en", "body"),
            "Org Anizator invites you to Sesja: Wiedźmin, rozdział 1. Accept in your calendar or sign up on the encounter page.\n\nJune 1, 2030, 6:30 p.m.\nKlub Gier, ul. Długa 5\n\nhttps://jobs.test/e/ABCDEFGH/"
        );
        assert_eq!(
            field(&entries, "encounter-deleted-pl", "subject"),
            "Odwołane: Sesja: Wiedźmin, rozdział 1"
        );
        assert!(
            field(&entries, "encounter-invited-reply", "ics").contains(
                "ORGANIZER;CN=\"Org Anizator\":mailto:rsvp+zuehrey3oguum4kn@zagrajmy.net\r\nATTENDEE;CN=\"gracz@example.com\";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;\r\n RSVP=TRUE:mailto:gracz@example.com\r\n"
            )
        );
        assert_eq!(
            field(&entries, "shadowban-pl", "subject"),
            "Osoba z cichym banem dołączyła do Summer Con"
        );
        assert!(field(&entries, "announcement-en", "body").ends_with(POSTAL_ADDRESS));
        assert_eq!(
            field(&entries, "seat-held-en", "subject"),
            "Oona Brisk saved you a seat in Lantern Walk"
        );
        assert_eq!(
            field(&entries, "party-waitlisted-pl", "subject"),
            "Oona Brisk zapisuje Cię na listę oczekujących na Lantern Walk"
        );
        assert!(
            !field(&entries, "party-waitlisted-en", "body").contains("confirmed spot"),
            "a waitlisted member is not told they have a seat"
        );
    }
}
