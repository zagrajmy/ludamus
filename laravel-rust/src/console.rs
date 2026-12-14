//! Console commands: what Django's admin did and this app has no page for (the Django admin is
//! not ported, and these changes must still bring something in step), and Django's sweep
//! commands, which an external cron runs under `SCHEDULER_MODE=cron`.

use laravel::console::{Console, command};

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
    let changed = crate::admin::set_flag(&identifier, crate::admin::Flag::Staff, is_staff).await?;
    let Some(user_id) = changed else {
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
}
