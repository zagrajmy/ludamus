//! Django's `import_tags` command (`mills/tags.py` `TagService.import_rows`): the global tag
//! vocabulary from a CSV of category,name,slug,parent rows. Re-running a file changes nothing;
//! `force` rewrites the name and parent of tags already stored. A bad row is reported by its
//! line and the rest imports, in one transaction.

use std::collections::{BTreeMap, BTreeSet};

use laravel::db;

use crate::http::handlers::board::search_key;
use crate::slugs::slugify;
use crate::write;

/// Django's `TAG_NAME_MAX_LENGTH`.
const NAME_MAX: usize = 255;

/// A row as the file gives it, with the line the reader had reached when it ended.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Row {
    pub(crate) line: usize,
    pub(crate) category: String,
    pub(crate) name: String,
    pub(crate) slug: String,
    pub(crate) parent: String,
}

/// What an import did, as Django's command reports it.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Report {
    pub(crate) created: u64,
    pub(crate) skipped: u64,
    pub(crate) updated: u64,
    pub(crate) errors: Vec<String>,
}

/// (category slug, tag slug).
type Key = (String, String);

#[derive(Debug, Clone)]
struct Planned {
    name: String,
    parent: Option<String>,
}

/// Python's `csv.reader` with the default dialect: records with their physical line numbers.
/// A quote left open runs to the end of the file, as Python's lenient reader takes it.
#[must_use]
pub(crate) fn csv_records(text: &str) -> Vec<(usize, Vec<String>)> {
    let mut records = Vec::new();
    let mut lines = text.split_inclusive('\n');
    let mut line_number: usize = 0;
    while let Some(first) = lines.next() {
        line_number = line_number.saturating_add(1);
        let mut fields = Vec::new();
        let mut field = String::new();
        let (mut quoted, mut at_start, mut chars) = (false, true, first.chars().peekable());
        let mut more = true;
        while more {
            while let Some(c) = chars.next() {
                match (quoted, c) {
                    (true, '"') if chars.peek() == Some(&'"') => {
                        chars.next();
                        field.push('"');
                    }
                    (true, '"') => quoted = false,
                    (false, '"') if at_start => quoted = true,
                    (false, ',') => {
                        fields.push(std::mem::take(&mut field));
                        at_start = true;
                        continue;
                    }
                    (false, '\r' | '\n') => {}
                    (_, c) => field.push(c),
                }
                at_start = false;
            }
            more = quoted
                && lines.next().is_some_and(|next| {
                    line_number = line_number.saturating_add(1);
                    chars = next.chars().peekable();
                    true
                });
        }
        if !fields.is_empty() || !field.is_empty() || !first.trim_end_matches(['\r', '\n']).is_empty() {
            fields.push(field);
        }
        records.push((line_number, fields));
    }
    records
}

/// Django's `_read_rows` after the file is read: the header names the columns, and `category`
/// and `name` must be among them.
///
/// # Errors
///
/// The sentence Django's `CommandError` carries when a column is missing.
pub(crate) fn rows(path: &str, text: &str) -> Result<Vec<Row>, String> {
    let mut records = csv_records(text.strip_prefix('\u{feff}').unwrap_or(text)).into_iter();
    let header = records.next().map_or_else(Vec::new, |(_, fields)| fields);
    let missing: Vec<&str> = ["category", "name"]
        .into_iter()
        .filter(|column| !header.iter().any(|name| name == column))
        .collect();
    if !missing.is_empty() {
        return Err(format!("{path} lacks the column(s): {}", missing.join(", ")));
    }
    let column = |fields: &[String], name: &str| {
        header
            .iter()
            .rposition(|column| column == name)
            .and_then(|index| fields.get(index))
            .cloned()
            .unwrap_or_default()
    };
    Ok(records
        .filter(|(_, fields)| !fields.is_empty())
        .map(|(line, fields)| Row {
            line,
            category: column(&fields, "category"),
            name: column(&fields, "name"),
            slug: column(&fields, "slug"),
            parent: column(&fields, "parent"),
        })
        .collect())
}

/// Django's `_parse`: the row as a write, or why it cannot be one.
fn parse(row: &Row) -> Result<(Key, Planned), String> {
    let category = slugify(&row.category);
    let name = row.name.trim().to_owned();
    if category.is_empty() || name.is_empty() {
        return Err("category and name are required".to_owned());
    }
    if name.chars().count() > NAME_MAX {
        return Err(format!("name is longer than {NAME_MAX} characters"));
    }
    let slug = slugify(if row.slug.is_empty() { &name } else { &row.slug });
    if slug.is_empty() {
        return Err(format!("cannot make a slug from {}", python_repr(&name)));
    }
    let parent = Some(slugify(&row.parent)).filter(|parent| !parent.is_empty());
    Ok(((category, slug), Planned { name, parent }))
}

/// Python's `repr` of a string, as Django's messages quote names and slugs.
pub(crate) fn python_repr(text: &str) -> String {
    let quote = if text.contains('\'') && !text.contains('"') {
        '"'
    } else {
        '\''
    };
    let mut out = String::from(quote);
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            c if c == quote => {
                out.push('\\');
                out.push(c);
            }
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push(quote);
    out
}

/// Django's `_Graph`: parent links as they would stand after the import.
struct Graph<'a> {
    existing: &'a BTreeMap<Key, Option<String>>,
    planned: Vec<(Key, Planned)>,
}

impl Graph<'_> {
    fn planned(&self, key: &Key) -> Option<&Planned> {
        self.planned
            .iter()
            .find(|(planned, _)| planned == key)
            .map(|(_, tag)| tag)
    }

    fn contains(&self, key: &Key) -> bool {
        self.planned(key).is_some() || self.existing.contains_key(key)
    }

    fn parent_of(&self, key: &Key) -> Option<Key> {
        let parent = self
            .planned(key)
            .map_or_else(|| self.existing.get(key).cloned().flatten(), |tag| tag.parent.clone());
        parent.map(|parent| (key.0.clone(), parent))
    }

    fn ancestors(&self, key: &Key) -> Vec<Key> {
        let mut chain: Vec<Key> = Vec::new();
        let mut current = self.parent_of(key);
        while let Some(next) = current {
            if !self.contains(&next) || chain.contains(&next) {
                break;
            }
            chain.push(next.clone());
            if &next == key {
                break;
            }
            current = self.parent_of(&next);
        }
        chain
    }

    /// Django's `_parent_problem`.
    fn parent_problem(&self, key: &Key) -> Option<String> {
        let parent = self.parent_of(key)?;
        if &parent == key {
            return Some(format!("tag {} cannot be its own parent", python_repr(&key.1)));
        }
        if !self.contains(&parent) {
            let elsewhere = self
                .planned
                .iter()
                .map(|(other, _)| other)
                .chain(self.existing.keys())
                .any(|other| other.1 == parent.1);
            let shown = python_repr(&parent.1);
            return Some(if elsewhere {
                format!("parent {shown} belongs to another category")
            } else {
                format!("unknown parent {shown}")
            });
        }
        self.ancestors(key)
            .contains(key)
            .then(|| format!("parent {} makes a cycle", python_repr(&parent.1)))
    }

    /// Django's `_reject_bad_parents`: a rejected row can orphan the rows below it, so repeat
    /// until nothing more goes.
    fn reject_bad_parents(&mut self, lines: &BTreeMap<Key, usize>) -> Vec<(usize, String)> {
        let mut errors = Vec::new();
        loop {
            let rejected: Vec<(Key, String)> = self
                .planned
                .iter()
                .filter_map(|(key, _)| self.parent_problem(key).map(|message| (key.clone(), message)))
                .collect();
            if rejected.is_empty() {
                return errors;
            }
            for (key, message) in rejected {
                errors.push((lines.get(&key).copied().unwrap_or_default(), message));
                self.planned.retain(|(planned, _)| planned != &key);
            }
        }
    }
}

#[derive(db::FromRow)]
struct Stored {
    category_slug: String,
    slug: String,
    parent_slug: Option<String>,
}

async fn existing() -> laravel::Result<BTreeMap<Key, Option<String>>> {
    Ok(db::query!(
        "SELECT c.slug AS category_slug, t.slug, p.slug AS parent_slug
           FROM tag t JOIN tag_category c ON c.id = t.category_id LEFT JOIN tag p ON p.id = t.parent_id
          ORDER BY t.id"
    )
    .select_as::<Stored>()
    .await?
    .into_iter()
    .map(|tag| ((tag.category_slug, tag.slug), tag.parent_slug))
    .collect())
}

/// Django's `import_rows`, in one transaction.
///
/// # Errors
///
/// Returns the database's error; nothing is written then.
pub(crate) async fn import(rows: &[Row], force: bool) -> laravel::Result<Report> {
    write::transaction(async |_| {
        let existing = existing().await?;
        let mut errors: Vec<(usize, String)> = Vec::new();
        let mut lines: BTreeMap<Key, usize> = BTreeMap::new();
        let mut graph = Graph {
            existing: &existing,
            planned: Vec::new(),
        };
        let mut skipped: u64 = 0;
        for row in rows {
            let (key, planned) = match parse(row) {
                Ok(parsed) => parsed,
                Err(message) => {
                    errors.push((row.line, message));
                    continue;
                }
            };
            if let Some(first) = lines.get(&key) {
                errors.push((row.line, format!("slug {} repeats line {first}", python_repr(&key.1))));
                continue;
            }
            lines.insert(key.clone(), row.line);
            if existing.contains_key(&key) && !force {
                skipped = skipped.saturating_add(1);
                continue;
            }
            graph.planned.push((key, planned));
        }
        errors.extend(graph.reject_bad_parents(&lines));
        let (created, updated) = store(&graph).await?;
        errors.sort();
        Ok(Report {
            created,
            skipped,
            updated,
            errors: errors
                .into_iter()
                .map(|(line, message)| format!("line {line}: {message}"))
                .collect(),
        })
    })
    .await
}

/// Writes the planned tags, parents first, making the categories they need.
async fn store(graph: &Graph<'_>) -> laravel::Result<(u64, u64)> {
    let categories: BTreeSet<&str> = graph
        .planned
        .iter()
        .map(|((category, _), _)| category.as_str())
        .collect();
    for category in categories {
        db::query!(
            "INSERT INTO tag_category (name, slug) SELECT {category}, {category}
              WHERE NOT EXISTS (SELECT 1 FROM tag_category WHERE slug = {category})"
        )
        .insert()
        .await?;
    }
    let mut order: Vec<(usize, &(Key, Planned))> = graph
        .planned
        .iter()
        .map(|entry| (graph.ancestors(&entry.0).len(), entry))
        .collect();
    order.sort_by_key(|(depth, _)| *depth);
    let (mut created, mut updated) = (0_u64, 0_u64);
    for (_, ((category, slug), tag)) in order {
        let (name, key) = (tag.name.as_str(), search_key(&tag.name));
        let parent = tag.parent.as_deref().unwrap_or_default();
        let parent_id = db::query!(
            "SELECT t.id FROM tag t JOIN tag_category c ON c.id = t.category_id
              WHERE c.slug = {category} AND t.slug = {parent}"
        )
        .scalar::<i64>()
        .await?;
        if graph.existing.contains_key(&(category.clone(), slug.clone())) {
            db::query!(
                "UPDATE tag SET parent_id = {parent_id}, name = {name}, search_key = {key}
                  WHERE slug = {slug} AND category_id = (SELECT id FROM tag_category WHERE slug = {category})"
            )
            .update()
            .await?;
            updated = updated.saturating_add(1);
        } else {
            db::query!(
                "INSERT INTO tag (category_id, parent_id, name, slug, search_key)
                 SELECT id, {parent_id}, {name}, {slug}, {key} FROM tag_category WHERE slug = {category}"
            )
            .insert()
            .await?;
            created = created.saturating_add(1);
        }
    }
    Ok((created, updated))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_csv_as_pythons_reader_does() {
        let records = csv_records("a,\"b\nc\"\r\nx,y\n\n\"q\"\"t\",\nopen,\"end");
        assert_eq!(
            records,
            vec![
                (2, vec!["a".to_owned(), "b\nc".to_owned()]),
                (3, vec!["x".to_owned(), "y".to_owned()]),
                (4, vec![]),
                (5, vec!["q\"t".to_owned(), String::new()]),
                (6, vec!["open".to_owned(), "end".to_owned()]),
            ]
        );
    }
}
