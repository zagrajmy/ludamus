//! Console commands for what Django's admin did and this app has no page for. The Django
//! admin is not ported; these are the few changes that must still bring something in step.

use laravel::console::{Console, command};
use laravel::db;

use crate::http::context::stored;
use crate::write;

/// Make someone staff, or with `--revoke` stop them being staff, named by username or email.
/// The staff case threads take in exactly the active staff in the same transaction, as
/// Django's `UserAdmin.save_model` brings them in step when `is_staff` changes.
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
    let now = stored(laravel::now().timestamp());
    let changed = write::transaction(async |_| {
        let Some(user_id) = db::query!(
            "SELECT id FROM \"user\"
              WHERE LOWER(username) = LOWER({identifier}) OR LOWER(email) = LOWER({identifier})
              ORDER BY id LIMIT 1"
        )
        .scalar::<i64>()
        .await?
        else {
            return Ok(None);
        };
        db::query!("UPDATE \"user\" SET is_staff = {is_staff} WHERE id = {user_id}")
            .update()
            .await?;
        crate::http::handlers::staff_thread::sync_staff(None, &now).await?;
        Ok(Some(user_id))
    })
    .await?;
    let Some(user_id) = changed else {
        console.error(format!("No user found with the username or email {identifier}."));
        return Ok(1);
    };
    tracing::info!(user_id, is_staff, "staff status set from the console");
    console.info(format!("User {user_id} is staff: {is_staff}."));
    Ok(0)
}
