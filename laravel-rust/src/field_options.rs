//! Ordered choices for organizer-defined select fields.
use laravel::db;

pub(crate) enum Field {
    Personal(i64),
    Session(i64),
}

impl Field {
    pub(crate) async fn insert_options(
        &self,
        tx: &mut db::AnyTransaction<'_>,
        options: &[String],
    ) -> laravel::Result<()> {
        let rows: Vec<_> = (0_i64..)
            .zip(options)
            .filter_map(|(order, raw)| {
                let label = raw.trim();
                (!label.is_empty()).then_some((label, order))
            })
            .collect();
        for batch in rows.chunks(500) {
            match self {
                Self::Personal(id) => db::query!(
                    tx,
                    r#"WITH choices (label, position) AS (VALUES {...batch(0, 1)})
                       INSERT INTO personal_data_field_option (label, value, "order", field_id)
                       SELECT label, label, position, {id} FROM choices"#
                ),
                Self::Session(id) => db::query!(
                    tx,
                    r#"WITH choices (label, position) AS (VALUES {...batch(0, 1)})
                       INSERT INTO session_field_option (label, value, "order", field_id)
                       SELECT label, label, position, {id} FROM choices"#
                ),
            }
            .insert()
            .await?;
        }
        Ok(())
    }
}
