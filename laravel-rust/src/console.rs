//! Console commands for what Django's admin did and this app has no page for. The Django
//! admin is not ported; these are the few changes that must still bring something in step.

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
