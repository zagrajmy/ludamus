//! Console commands: what Django's admin did and this app has no page for (the Django admin is
//! not ported, and these changes must still bring something in step), and Django's sweep
//! commands, which an external cron runs under `SCHEDULER_MODE=cron`, and Django's other
//! maintenance commands.

use laravel::console::{Commands, Console, command};

/// Every console command this app adds.
pub(crate) fn register(commands: &mut Commands) {
    commands.add::<staff>();
    commands.add::<expire_offers>();
    commands.add::<fanout_announcements>();
    commands.add::<close_stale_listings>();
    commands.add::<purge_encounter_invitees>();
    commands.add::<forget_parley_report_copies>();
    commands.add::<forget_case_mail>();
    commands.add::<send_printables_reminders>();
    commands.add::<send_verification_reminders>();
    commands.add::<announce_published_events>();
    commands.add::<export_konwencik>();
    commands.add::<import_tags>();
    commands.add::<monthly_active_recipients>();
}

/// Make someone staff, or with `--revoke` stop them being staff, named by username or email:
/// the maintainer MCP tool `set_user_staff`, from a shell.
#[command("user:staff")]
pub(crate) async fn staff(
    /// The person's username or email, in any case.
    identifier: String,
    /// Take staff away instead of giving it.
    #[arg(long)]
    revoke: bool,
    console: &mut Console,
) -> laravel::Result<u8> {
    let identifier = identifier.trim().to_owned();
    let is_staff = !revoke;
    let started = std::time::Instant::now();
    let (changed, meter) =
        crate::wide_event::scoped(crate::admin::set_flag(&identifier, crate::admin::Flag::Staff, is_staff)).await;
    let error = changed.as_ref().err().map(ToString::to_string);
    crate::wide_event::command("user:staff", started.elapsed(), error.as_deref(), meter);
    let Some(user_id) = changed? else {
        console.error(format!("No user found with the username or email {identifier}."));
        return Ok(1);
    };
    console.info(format!("User {user_id} is staff: {is_staff}."));
    Ok(0)
}

/// Runs `sweep` once and prints Django's sentence for it.
async fn sweep(sweep: crate::jobs::Sweep, console: &mut Console) -> laravel::Result<u8> {
    let summary = crate::jobs::run_sweep_now(sweep, laravel::time::Timestamp::now()).await?;
    // NOTE: Django writes the sentence to stdout, in its SUCCESS style.
    console.markup(format!("<fg=green>{}</>", laravel::console::escape_markup(&summary)));
    Ok(0)
}

/// Django's sweep commands, one per sweep, under Django's names.
macro_rules! sweep_commands {
    ($($name:ident $command:literal = $sweep:ident: $about:literal;)*) => {$(
        #[doc = $about]
        #[command($command)]
        pub(crate) async fn $name(console: &mut Console) -> laravel::Result<u8> {
            sweep(crate::jobs::Sweep::$sweep, console).await
        }
    )*};
}

sweep_commands! {
    expire_offers "expire_offers" = ExpireOffers: "Expire lapsed waiting-list offers and promote the next waiter.";
    fanout_announcements "fanout_announcements" = AnnouncementFanout: "Deliver published announcements to their subscribers' bells.";
    close_stale_listings "close_stale_listings" = CloseStaleListings: "Close board listings open past their lifetime.";
    purge_encounter_invitees "purge_encounter_invitees" = PurgeEncounterInvitees: "Delete removed or orphaned encounter invitees past the daily window.";
    forget_parley_report_copies "forget_parley_report_copies" = ForgetParleyReportCopies: "Clear reported chat messages' copied words a year after writing.";
    forget_case_mail "forget_case_mail" = ForgetCaseMail: "Delete staff case mail three years after it came or went.";
    send_printables_reminders "send_printables_reminders" = PrintablesReminders: "Email organizers to print their materials before the event starts.";
    send_verification_reminders "send_verification_reminders" = VerificationReminders: "Email unverified users a fresh email-verification link.";
    announce_published_events "announce_published_events" = SphereAnnouncements: "Notify sphere subscribers about newly published events.";
    export_konwencik "export_konwencik" = KonwencikExport: "Export the agenda of every sync-enabled event to Konwencik.";
}

/// Import global tags from a CSV file (category,name,slug,parent).
#[command("import_tags")]
pub(crate) async fn import_tags(
    /// The CSV file.
    file: String,
    /// Update the name and parent of tags whose slug already exists.
    #[arg(long)]
    force: bool,
    console: &mut Console,
) -> laravel::Result<u8> {
    let text = match std::fs::read(&file).map(String::from_utf8) {
        Ok(Ok(text)) => text,
        Ok(Err(error)) => return Ok(command_error(console, &format!("Cannot read {file}: {error}"))),
        Err(error) => {
            return Ok(command_error(
                console,
                &format!("Cannot read {file}: {}", os_error(&error, &file)),
            ));
        }
    };
    let rows = match crate::tag_import::rows(&file, &text) {
        Ok(rows) => rows,
        Err(message) => return Ok(command_error(console, &message)),
    };
    let report = crate::tag_import::import(&rows, force).await?;
    for error in &report.errors {
        console.error(error);
    }
    let summary = format!(
        "Tags: {} created, {} skipped, {} updated, {} rejected.",
        report.created,
        report.skipped,
        report.updated,
        report.errors.len()
    );
    tracing::info!("{summary} from {file}");
    console.markup(format!("<fg=green>{}</>", laravel::console::escape_markup(&summary)));
    Ok(0)
}

/// Python's `OSError` text for a file it could not open: `[Errno 2] No such file or directory:
/// 'tags.csv'`.
fn os_error(error: &std::io::Error, path: &str) -> String {
    let text = error.to_string();
    error.raw_os_error().map_or_else(
        || text.clone(),
        |code| {
            let reason = text.split(" (os error").next().unwrap_or_default();
            format!("[Errno {code}] {reason}: {}", crate::tag_import::python_repr(path))
        },
    )
}

/// Django's `CommandError`: its message on stderr and exit status 1.
fn command_error(console: &mut Console, message: &str) -> u8 {
    console.error(format!("CommandError: {message}"));
    1
}

/// Django's `ACTIVE_RECIPIENT_MONTHS`.
const ACTIVE_RECIPIENT_MONTHS: i32 = 6;

/// The first instant of the month `back` months before `now`'s, in UTC.
fn month_start(now: laravel::time::Timestamp, back: i32) -> laravel::Result<laravel::time::Timestamp> {
    let date = now.to_zoned_datetime(laravel::time::tz::TimeZone::UTC);
    let index = i32::from(date.year())
        .saturating_mul(12)
        .saturating_add(i32::from(date.month()))
        .saturating_sub(1)
        .saturating_sub(back);
    let (year, month) = (index.div_euclid(12), index.rem_euclid(12).saturating_add(1));
    let start = laravel::time::civil::date(i16::try_from(year)?, i8::try_from(month)?, 1);
    Ok(start
        .at(0, 0, 0, 0)
        .to_zoned_datetime(laravel::time::tz::TimeZone::UTC)?
        .timestamp())
}

/// Average monthly active accounts over the last six full months.
///
/// Django's `monthly_active_recipients`, for UKE under DSA Art. 24(3): accounts that signed in
/// or enrolled each month, so a floor.
#[command("monthly_active_recipients")]
pub(crate) async fn monthly_active_recipients(console: &mut Console) -> laravel::Result<u8> {
    let now = laravel::time::Timestamp::now();
    let mut total: i64 = 0;
    for back in (1..=ACTIVE_RECIPIENT_MONTHS).rev() {
        let (start, end) = (month_start(now, back)?, month_start(now, back.saturating_sub(1))?);
        let (from, until) = (crate::http::context::stored(start), crate::http::context::stored(end));
        let count = laravel::db::query!(
            "SELECT COUNT(*) FROM \"user\"
              WHERE (last_login >= {from} AND last_login < {until})
                 OR id IN (SELECT user_id FROM session_participant
                            WHERE creation_time >= {from} AND creation_time < {until})"
        )
        .scalar::<i64>()
        .await?
        .unwrap_or(0);
        total = total.saturating_add(count);
        console.line(format!("{}\t{count}", start.strftime("%Y-%m")));
    }
    let average = f64::from(i32::try_from(total)?) / f64::from(ACTIVE_RECIPIENT_MONTHS);
    console.line(format!("average\t{average:.1}"));
    Ok(0)
}
