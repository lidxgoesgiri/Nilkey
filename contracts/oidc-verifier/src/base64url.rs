//! Base64url without padding, as JSON Web Tokens use it.

/// Decodes `text` in place. Every value has one valid encoding, so padding, other alphabets and
/// leftover bits are refused.
pub fn decode(text: &mut [u8]) -> Option<&[u8]> {
    let mut length = 0;
    let mut bits = 0;
    let mut bit_count = 0;
    for index in 0..text.len() {
        bits = bits << 6 | value(text[index])?;
        bit_count += 6;
        if bit_count >= 8 {
            bit_count -= 8;
            text[length] = (bits >> bit_count) as u8;
            length += 1;
            bits &= (1 << bit_count) - 1;
        }
    }
    // Six bits are left when the last character does not belong to any byte.
    (bit_count < 6 && bits == 0).then_some(&text[..length])
}

fn value(character: u8) -> Option<u32> {
    let value = match character {
        b'A'..=b'Z' => character - b'A',
        b'a'..=b'z' => character - b'a' + 26,
        b'0'..=b'9' => character - b'0' + 52,
        b'-' => 62,
        b'_' => 63,
        _ => return None,
    };
    Some(value.into())
}
