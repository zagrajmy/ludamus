//! Django's `CoverDesignData` (`pacts/cover_designs.py`): the shape the cover designer
//! saves and reads back, with the bounds of its own controls, so a design that passes here
//! is one the designer can open. Images are not inline: a design names them by position,
//! and they travel beside it.

use serde::Deserialize;

/// Django's `PATTERN_DENSITY`, `PATTERN_ANGLE`, `TEXT_SIZE` and `IMAGE_SIZE`.
const DENSITY: (f64, f64) = (2.5, 9.0);
const ANGLE: (f64, f64) = (-45.0, 45.0);
const TEXT_SIZE: (f64, f64) = (0.6, 2.4);
const IMAGE_SIZE: (f64, f64) = (0.4, 3.0);
const MAX_SEED: i64 = 10_000;
const MAX_POSITION: i64 = 6;
const MAX_LAYERS: usize = 6;
const MAX_TEXT: usize = 80;
const MAX_FILE_NAME: usize = 255;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Colors {
    accent: String,
    ground: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PatternSettings {
    amount: f64,
    angle: f64,
    custom: Colors,
    density: f64,
    palette: String,
    pattern: String,
    seed: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Photo {
    asset: i64,
    name: String,
    x: f64,
    y: f64,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Layer {
    Text {
        align: String,
        color: String,
        #[serde(rename = "plate")]
        _plate: bool,
        size: f64,
        value: String,
        x: f64,
        y: f64,
    },
    Image {
        asset: i64,
        name: String,
        #[serde(rename = "plate")]
        _plate: bool,
        size: f64,
        x: f64,
        y: f64,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CoverDesign {
    version: i64,
    backdrop: String,
    pattern: PatternSettings,
    photo: Option<Photo>,
    layers: Vec<Layer>,
}

fn within(value: f64, (low, high): (f64, f64)) -> bool {
    (low..=high).contains(&value)
}

fn unit(value: f64) -> bool {
    within(value, (0.0, 1.0))
}

fn hex_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value
            .chars()
            .skip(1)
            .all(|digit| digit.is_ascii_digit() || ('a'..='f').contains(&digit))
}

impl PatternSettings {
    fn valid(&self) -> bool {
        unit(self.amount)
            && within(self.angle, ANGLE)
            && hex_color(&self.custom.accent)
            && hex_color(&self.custom.ground)
            && within(self.density, DENSITY)
            && ["coral", "custom", "hall", "mint", "night", "paper", "peach", "sea"].contains(&self.palette.as_str())
            && ["cards", "dice", "hexes", "paths", "trail"].contains(&self.pattern.as_str())
            && (0..=MAX_SEED).contains(&self.seed)
    }
}

impl Layer {
    fn valid(&self) -> bool {
        match self {
            Self::Text {
                align,
                color,
                size,
                value,
                x,
                y,
                ..
            } => {
                ["center", "left", "right"].contains(&align.as_str())
                    && ["accent", "auto", "ink", "light"].contains(&color.as_str())
                    && within(*size, TEXT_SIZE)
                    && value.chars().count() <= MAX_TEXT
                    && unit(*x)
                    && unit(*y)
            }
            Self::Image {
                asset,
                name,
                size,
                x,
                y,
                ..
            } => {
                (0..=MAX_POSITION).contains(asset)
                    && name.chars().count() <= MAX_FILE_NAME
                    && within(*size, IMAGE_SIZE)
                    && unit(*x)
                    && unit(*y)
            }
        }
    }
}

impl CoverDesign {
    /// Django's `model_validate_json`: the design, or nothing when any part is off.
    pub(crate) fn parse(raw: &str) -> Option<Self> {
        let design: Self = serde_json::from_str(raw).ok()?;
        design.valid().then_some(design)
    }

    fn valid(&self) -> bool {
        let photo_ok = self.photo.as_ref().is_none_or(|photo| {
            (0..=MAX_POSITION).contains(&photo.asset)
                && photo.name.chars().count() <= MAX_FILE_NAME
                && unit(photo.x)
                && unit(photo.y)
        });
        let mut positions = self.asset_positions();
        positions.sort_unstable();
        let counted = positions
            .iter()
            .enumerate()
            .all(|(at, position)| usize::try_from(*position).is_ok_and(|position| position == at));
        self.version == 1
            && ["pattern", "photo"].contains(&self.backdrop.as_str())
            && self.pattern.valid()
            && photo_ok
            && self.layers.len() <= MAX_LAYERS
            && self.layers.iter().all(Layer::valid)
            && counted
    }

    /// Django's `asset_positions`: the image positions the design names, photo first.
    pub(crate) fn asset_positions(&self) -> Vec<i64> {
        let photo = self.photo.as_ref().map(|photo| photo.asset);
        let images = self.layers.iter().filter_map(|layer| match layer {
            Layer::Image { asset, .. } => Some(*asset),
            Layer::Text { .. } => None,
        });
        photo.into_iter().chain(images).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DESIGN: &str = r##"{"version":1,"backdrop":"photo",
        "pattern":{"amount":0.5,"angle":0,"custom":{"accent":"#ff7f50","ground":"#0f766e"},
                   "density":5,"palette":"hall","pattern":"dice","seed":42},
        "photo":{"asset":0,"name":"hall.png","x":0.5,"y":0.5},
        "layers":[{"kind":"text","align":"center","color":"auto","plate":true,"size":1,"value":"Edycja","x":0.5,"y":0.5},
                  {"kind":"image","asset":1,"name":"logo.png","plate":false,"size":1,"x":0.2,"y":0.8}]}"##;

    #[test]
    fn reads_a_design_the_designer_saves() {
        let design = CoverDesign::parse(DESIGN);
        assert_eq!(design.map(|design| design.asset_positions()), Some(vec![0, 1]));
    }

    #[test]
    fn refuses_what_the_designer_cannot_open() {
        assert!(CoverDesign::parse("{").is_none());
        assert!(CoverDesign::parse(&DESIGN.replace("\"seed\":42", "\"seed\":42,\"extra\":1")).is_none());
        assert!(CoverDesign::parse(&DESIGN.replace("#ff7f50", "#FF7F50")).is_none());
        assert!(CoverDesign::parse(&DESIGN.replace("\"asset\":1", "\"asset\":2")).is_none());
        assert!(CoverDesign::parse(&DESIGN.replace("\"density\":5", "\"density\":10")).is_none());
    }
}
