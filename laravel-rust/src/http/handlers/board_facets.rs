//! Django's `ListingService.search_board` tag facets (`_TagTree`, `_BoardFacets` in
//! `mills/listing.py`): each tag category as a tree with the count of listings under each
//! tag, over the listings the board's other filters leave. Ticking a tag finds the listings
//! that carry it or a tag under it; tags of one category find either, categories narrow each
//! other.

use std::collections::{BTreeMap, BTreeSet};

use laravel::db;
use serde::Serialize;
use ts_rs::TS;

/// Django's `BoardTagFacetDTO`.
#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct BoardTagFacet {
    id: i64,
    name: String,
    // The listings under this tag or a tag below it.
    count: i64,
    selected: bool,
    // A tag below this one is ticked, so its branch starts open.
    expanded: bool,
    children: Vec<Self>,
}

/// Django's `BoardCategoryFacetDTO`.
#[derive(Serialize, TS)]
#[ts(export)]
pub(crate) struct BoardCategoryFacet {
    slug: String,
    name: String,
    tags: Vec<BoardTagFacet>,
}

/// Django's `BoardSearchDTO`: the listings left, in the board's order, and the facets.
pub(crate) struct BoardSearch {
    pub(crate) listing_ids: Vec<i64>,
    pub(crate) tag_names: BTreeMap<i64, Vec<String>>,
    pub(crate) facets: Vec<BoardCategoryFacet>,
}

#[derive(db::FromRow)]
struct TagRow {
    id: i64,
    name: String,
    slug: String,
    parent_id: Option<i64>,
    category_slug: String,
}

#[derive(db::FromRow)]
struct CategoryRow {
    slug: String,
    name: String,
}

#[derive(db::FromRow)]
struct PickedRow {
    listing_id: i64,
    tag_id: i64,
    name: String,
}

#[derive(Default)]
struct PickedTags {
    ids: BTreeMap<i64, Vec<i64>>,
    names: BTreeMap<i64, Vec<String>>,
}

/// Django's `BoardFilterForm.clean_tag`: the repeated `?tag=`, each a whole number; anything
/// else is dropped, not reported, since the query string is a link someone may have edited.
pub(crate) fn picked_tag_ids(pairs: &[(String, String)]) -> Vec<i64> {
    pairs
        .iter()
        .filter(|(key, _)| key == "tag")
        .filter(|(_, value)| !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()))
        .filter_map(|(_, value)| value.parse().ok())
        .collect()
}

/// Django's `_TagTree`: every tag, a tag's parent within its category, and the tags of each
/// category and under each parent, by name.
struct TagTree {
    tags: BTreeMap<i64, TagRow>,
    parent: BTreeMap<i64, i64>,
    in_category: BTreeMap<String, Vec<i64>>,
    children: BTreeMap<(String, Option<i64>), Vec<i64>>,
}

impl TagTree {
    fn new(rows: Vec<TagRow>) -> Self {
        let slugs: BTreeMap<i64, String> = rows.iter().map(|row| (row.id, row.slug.clone())).collect();
        let by_slug: BTreeMap<(&str, &str), i64> = rows
            .iter()
            .map(|row| ((row.category_slug.as_str(), row.slug.as_str()), row.id))
            .collect();
        // NOTE: Django finds the parent by its slug within the child's category.
        let parent: BTreeMap<i64, i64> = rows
            .iter()
            .filter_map(|row| {
                let parent_slug = slugs.get(&row.parent_id?)?;
                let found = by_slug.get(&(row.category_slug.as_str(), parent_slug.as_str()))?;
                Some((row.id, *found))
            })
            .collect();
        let mut sorted: Vec<&TagRow> = rows.iter().collect();
        sorted.sort_by_cached_key(|row| (row.name.to_lowercase(), row.name.clone(), row.id));
        let mut in_category: BTreeMap<String, Vec<i64>> = BTreeMap::new();
        let mut children: BTreeMap<(String, Option<i64>), Vec<i64>> = BTreeMap::new();
        for row in sorted {
            in_category.entry(row.category_slug.clone()).or_default().push(row.id);
            let key = (row.category_slug.clone(), parent.get(&row.id).copied());
            children.entry(key).or_default().push(row.id);
        }
        let tags = rows.into_iter().map(|row| (row.id, row)).collect();
        Self {
            tags,
            parent,
            in_category,
            children,
        }
    }

    fn with_ancestors(&self, ids: &[i64]) -> BTreeSet<i64> {
        let mut reach = BTreeSet::new();
        for id in ids {
            let mut current = Some(*id);
            while let Some(tag) = current.filter(|tag| !reach.contains(tag)) {
                reach.insert(tag);
                current = self.parent.get(&tag).copied();
            }
        }
        reach
    }
}

/// Django's `_BoardFacets` over the listings the other filters left.
struct Facets {
    // Each listing with its tags and their ancestors, in the board's order.
    rows: Vec<(i64, BTreeSet<i64>)>,
    tree: TagTree,
    picked: BTreeMap<String, BTreeSet<i64>>,
}

impl Facets {
    fn new(rows: &[(i64, Vec<i64>)], tree: TagTree, tag_ids: &[i64]) -> Self {
        let mut picked: BTreeMap<String, BTreeSet<i64>> = BTreeMap::new();
        for id in tag_ids {
            if let Some(tag) = tree.tags.get(id) {
                picked.entry(tag.category_slug.clone()).or_default().insert(*id);
            }
        }
        let rows = rows.iter().map(|(id, tags)| (*id, tree.with_ancestors(tags))).collect();
        Self { rows, tree, picked }
    }

    fn matching(&self, ignoring: Option<&str>) -> Vec<&(i64, BTreeSet<i64>)> {
        self.rows
            .iter()
            .filter(|(_, reach)| {
                self.picked
                    .iter()
                    .filter(|(category, _)| Some(category.as_str()) != ignoring)
                    .all(|(_, ids)| !reach.is_disjoint(ids))
            })
            .collect()
    }

    /// A category counts against the rows the other categories' picks leave, so its own
    /// picks never hide their alternatives. It is left out when it offers no choice.
    fn category(&self, slug: &str, name: &str) -> Option<BoardCategoryFacet> {
        let pool = self.matching(Some(slug));
        let mut counts: BTreeMap<i64, i64> = BTreeMap::new();
        for tag in pool.iter().flat_map(|(_, reach)| reach) {
            let count = counts.entry(*tag).or_default();
            *count = count.saturating_add(1);
        }
        let empty = BTreeSet::new();
        let selected = self.picked.get(slug).unwrap_or(&empty);
        let roots = self.nodes(slug, None, (&counts, selected));
        let pool_size = i64::try_from(pool.len()).unwrap_or(i64::MAX);
        let offers_choice = !selected.is_empty()
            || self.tree.in_category.get(slug).is_some_and(|tags| {
                tags.iter().any(|tag| {
                    let count = counts.get(tag).copied().unwrap_or_default();
                    0 < count && count < pool_size
                })
            });
        (!roots.is_empty() && offers_choice).then(|| BoardCategoryFacet {
            slug: slug.to_owned(),
            name: name.to_owned(),
            tags: roots,
        })
    }

    fn nodes(
        &self,
        slug: &str,
        parent: Option<i64>,
        (counts, selected): (&BTreeMap<i64, i64>, &BTreeSet<i64>),
    ) -> Vec<BoardTagFacet> {
        let key = (slug.to_owned(), parent);
        let mut facets = Vec::new();
        for id in self.tree.children.get(&key).into_iter().flatten() {
            let children = self.nodes(slug, Some(*id), (counts, selected));
            let count = counts.get(id).copied().unwrap_or_default();
            let picked = selected.contains(id);
            if count == 0 && !picked && children.is_empty() {
                continue;
            }
            facets.push(BoardTagFacet {
                id: *id,
                name: self.tree.tags.get(id).map_or_default(|tag| tag.name.clone()),
                count,
                selected: picked,
                expanded: children.iter().any(|child| child.selected || child.expanded),
                children,
            });
        }
        facets
    }
}

/// Read IDs and labels together, excluding drafts and hidden closed listings.
async fn picked_by_listing(sphere_id: i64, closed: bool) -> laravel::Result<PickedTags> {
    let rows: Vec<PickedRow> = db::query!(
        "SELECT p.listing_id AS listing_id, p.tag_id AS tag_id, t.name AS name
           FROM listing_picked_tags p JOIN tag t ON t.id = p.tag_id
          WHERE p.listing_id IN (SELECT id FROM listing
                                  WHERE sphere_id = {sphere_id}
                                    AND (status = 'open' OR ({closed} AND status = 'closed')))
          ORDER BY t.name, t.id"
    )
    .select_as()
    .await?;
    let mut picked = PickedTags::default();
    for row in rows {
        picked.ids.entry(row.listing_id).or_default().push(row.tag_id);
        picked.names.entry(row.listing_id).or_default().push(row.name);
    }
    Ok(picked)
}

/// Django's `search_board` after the search words: the listings the picked tags leave, and
/// every category's facet, categories by name.
pub(crate) async fn search(
    sphere_id: i64,
    closed: bool,
    listing_ids: &[i64],
    tag_ids: &[i64],
) -> laravel::Result<BoardSearch> {
    // A selected tag still needs a facet when the other filters leave no listings.
    let mut picked = if listing_ids.is_empty() {
        PickedTags::default()
    } else {
        picked_by_listing(sphere_id, closed).await?
    };
    let rows: Vec<(i64, Vec<i64>)> = listing_ids
        .iter()
        .map(|id| (*id, picked.ids.remove(id).unwrap_or_default()))
        .collect();
    let tags: Vec<TagRow> = db::query!(
        "SELECT t.id AS id, t.name AS name, t.slug AS slug, t.parent_id AS parent_id, c.slug AS category_slug
           FROM tag t JOIN tag_category c ON c.id = t.category_id"
    )
    .select_as()
    .await?;
    let mut categories: Vec<CategoryRow> = db::query!("SELECT slug, name FROM tag_category").select_as().await?;
    categories.sort_by_cached_key(|category| (category.name.to_lowercase(), category.slug.clone()));
    let facets = Facets::new(&rows, TagTree::new(tags), tag_ids);
    Ok(BoardSearch {
        tag_names: picked.names,
        listing_ids: facets.matching(None).into_iter().map(|(id, _)| *id).collect(),
        facets: categories
            .iter()
            .filter_map(|category| facets.category(&category.slug, &category.name))
            .collect(),
    })
}
