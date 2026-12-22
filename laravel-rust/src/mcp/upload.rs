//! Django's `ImageUploadInput.validated_upload`: a file sent as base64 text, decoded the way
//! `base64.b64decode(validate=True)` (binascii's strict mode) decodes it, refused in its words,
//! then put through the same image checks the panel's upload fields use.

use crate::mcp::tools::ToolError;
use crate::uploads;

const PAD: u8 = b'=';

fn sextet(byte: u8) -> Option<u8> {
    let value = match byte {
        b'A'..=b'Z' => byte.checked_sub(b'A')?,
        b'a'..=b'z' => byte.checked_sub(b'a')?.checked_add(26)?,
        b'0'..=b'9' => byte.checked_sub(b'0')?.checked_add(52)?,
        b'+' => 62,
        b'/' => 63,
        _ => return None,
    };
    Some(value)
}

/// `CPython`'s `binascii.a2b_base64(strict_mode=True)`, its error text included.
fn strict_base64(text: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(text.len().saturating_mul(3).checked_div(4).unwrap_or(0));
    let (mut quad, mut left, mut pads, mut padding) = (0_u8, 0_u8, 0_u8, false);
    for (index, byte) in text.iter().enumerate() {
        if *byte == PAD {
            padding = true;
            if quad == 0 {
                return Err(if index == 0 {
                    "Leading padding not allowed".to_owned()
                } else {
                    "Excess padding not allowed".to_owned()
                });
            }
            pads = pads.saturating_add(1);
            if quad >= 2 && quad.saturating_add(pads) >= 4 {
                if index.saturating_add(1) < text.len() {
                    return Err("Excess data after padding".to_owned());
                }
                return Ok(out);
            }
            continue;
        }
        let Some(value) = sextet(*byte) else {
            return Err("Only base64 data is allowed".to_owned());
        };
        if padding {
            return Err("Discontinuous padding not allowed".to_owned());
        }
        pads = 0;
        // NOTE: each shift keeps within a byte: `left` holds the 6, 4 or 2 bits not yet written.
        match quad {
            0 => left = value,
            1 => {
                out.push(left.wrapping_shl(2) | value.wrapping_shr(4));
                left = value & 0x0f;
            }
            2 => {
                out.push(left.wrapping_shl(4) | value.wrapping_shr(2));
                left = value & 0x03;
            }
            _ => {
                out.push(left.wrapping_shl(6) | value);
                left = 0;
            }
        }
        quad = quad.saturating_add(1).checked_rem(4).unwrap_or(0);
    }
    match quad {
        0 => Ok(out),
        1 => {
            let groups = out.len().checked_div(3).unwrap_or(0);
            let characters = groups.saturating_mul(4).saturating_add(1);
            Err(format!(
                "Invalid base64-encoded string: number of data characters ({characters}) cannot be 1 more than a multiple of 4"
            ))
        }
        _ => Err("Incorrect padding".to_owned()),
    }
}

/// The decoded file, refused as Django refuses it; `check` is the panel field's image check,
/// its refusal read in `locale`.
pub(crate) fn decode(
    content_base64: &str,
    check: fn(&[u8]) -> Result<(), &'static str>,
    locale: crate::http::context::Locale,
) -> Result<Vec<u8>, ToolError> {
    let content = strict_base64(content_base64.as_bytes())
        .map_err(|error| ToolError::Message(format!("content_base64 is not valid base64: {error}")))?;
    if content.is_empty() {
        return Err(ToolError::Message("content_base64 decoded to an empty file".to_owned()));
    }
    check(&content).map_err(|problem| ToolError::Message(uploads::problem(locale, problem)))?;
    Ok(content)
}

/// Stores a checked upload the way the panel does; the stored path and the original name.
pub(crate) async fn store(folder: &str, filename: &str, content: &[u8]) -> laravel::Result<(String, String)> {
    let name: String = filename.chars().take(255).collect();
    Ok((uploads::store(folder, &name, content).await?, name))
}

#[cfg(test)]
mod tests {
    use super::strict_base64;

    #[test]
    fn decodes_as_binascii_strict_mode_does() {
        assert_eq!(strict_base64(b"aGk="), Ok(b"hi".to_vec()));
        assert_eq!(strict_base64(b"aGVsbG8="), Ok(b"hello".to_vec()));
        assert_eq!(strict_base64(b""), Ok(Vec::new()));
        assert_eq!(strict_base64(b"aGk"), Err("Incorrect padding".to_owned()));
        assert_eq!(
            strict_base64(b"a"),
            Err(
                "Invalid base64-encoded string: number of data characters (1) cannot be 1 more than a multiple of 4"
                    .to_owned()
            )
        );
        assert_eq!(strict_base64(b"aG!k"), Err("Only base64 data is allowed".to_owned()));
        assert_eq!(strict_base64(b"=aGk"), Err("Leading padding not allowed".to_owned()));
        assert_eq!(strict_base64(b"aGk=x"), Err("Excess data after padding".to_owned()));
        assert_eq!(
            strict_base64(b"aG=k"),
            Err("Discontinuous padding not allowed".to_owned())
        );
    }
}
