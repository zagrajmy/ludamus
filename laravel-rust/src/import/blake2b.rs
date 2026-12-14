//! `BLAKE2b` (RFC 7693) with a 16-byte digest and no key, the hash Django's `dedup_ident` keeps in
//! `session.ident` and `facilitator.ident`. No crate in the tree has it.

const IV: [u64; 8] = [
    0x6a09_e667_f3bc_c908,
    0xbb67_ae85_84ca_a73b,
    0x3c6e_f372_fe94_f82b,
    0xa54f_f53a_5f1d_36f1,
    0x510e_527f_ade6_82d1,
    0x9b05_688c_2b3e_6c1f,
    0x1f83_d9ab_fb41_bd6b,
    0x5be0_cd19_137e_2179,
];

const SIGMA: [[usize; 16]; 12] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];

const BLOCK: usize = 128;
const OUT: usize = 16;

fn at(v: &[u64; 16], index: usize) -> u64 {
    v.get(index).copied().unwrap_or_default()
}

fn set(v: &mut [u64; 16], index: usize, value: u64) {
    if let Some(slot) = v.get_mut(index) {
        *slot = value;
    }
}

/// RFC 7693's `G`: four state words mixed with two message words.
fn mix(state: &mut [u64; 16], lanes: (usize, usize, usize, usize), words: (u64, u64)) {
    let (first, second, third, fourth) = lanes;
    for (word, (wide, narrow)) in [(words.0, (32, 24)), (words.1, (16, 63))] {
        set(
            state,
            first,
            at(state, first).wrapping_add(at(state, second)).wrapping_add(word),
        );
        set(state, fourth, (at(state, fourth) ^ at(state, first)).rotate_right(wide));
        set(state, third, at(state, third).wrapping_add(at(state, fourth)));
        set(
            state,
            second,
            (at(state, second) ^ at(state, third)).rotate_right(narrow),
        );
    }
}

fn compress(h: &mut [u64; 8], block: &[u8; BLOCK], counter: u128, last: bool) {
    let mut m = [0_u64; 16];
    for (word, bytes) in m.iter_mut().zip(block.as_chunks::<8>().0) {
        *word = u64::from_le_bytes(*bytes);
    }
    let mut v = [0_u64; 16];
    for (slot, value) in v.iter_mut().zip(h.iter().chain(IV.iter())) {
        *slot = *value;
    }
    let low = u64::try_from(counter & u128::from(u64::MAX)).unwrap_or_default();
    let high = u64::try_from(counter >> 64).unwrap_or_default();
    let (v12, v13, v14) = (at(&v, 12), at(&v, 13), at(&v, 14));
    set(&mut v, 12, v12 ^ low);
    set(&mut v, 13, v13 ^ high);
    if last {
        set(&mut v, 14, !v14);
    }
    let word = |s: &[usize; 16], i: usize| {
        m.get(s.get(i).copied().unwrap_or_default())
            .copied()
            .unwrap_or_default()
    };
    for s in &SIGMA {
        mix(&mut v, (0, 4, 8, 12), (word(s, 0), word(s, 1)));
        mix(&mut v, (1, 5, 9, 13), (word(s, 2), word(s, 3)));
        mix(&mut v, (2, 6, 10, 14), (word(s, 4), word(s, 5)));
        mix(&mut v, (3, 7, 11, 15), (word(s, 6), word(s, 7)));
        mix(&mut v, (0, 5, 10, 15), (word(s, 8), word(s, 9)));
        mix(&mut v, (1, 6, 11, 12), (word(s, 10), word(s, 11)));
        mix(&mut v, (2, 7, 8, 13), (word(s, 12), word(s, 13)));
        mix(&mut v, (3, 4, 9, 14), (word(s, 14), word(s, 15)));
    }
    for (index, slot) in h.iter_mut().enumerate() {
        *slot ^= at(&v, index) ^ at(&v, index.saturating_add(8));
    }
}

/// The 16-byte unkeyed `BLAKE2b` digest of `input`.
pub(crate) fn digest16(input: &[u8]) -> [u8; OUT] {
    let mut h = IV;
    // NOTE: parameter block: digest length, no key, fanout 1, depth 1.
    if let Some(first) = h.first_mut() {
        *first ^= 0x0101_0000 ^ 16;
    }
    let mut counter: u128 = 0;
    let mut chunks = input.chunks(BLOCK).peekable();
    if chunks.peek().is_none() {
        compress(&mut h, &[0; BLOCK], 0, true);
    }
    while let Some(chunk) = chunks.next() {
        let mut block = [0_u8; BLOCK];
        block.iter_mut().zip(chunk).for_each(|(slot, byte)| *slot = *byte);
        counter = counter.saturating_add(u128::try_from(chunk.len()).unwrap_or_default());
        compress(&mut h, &block, counter, chunks.peek().is_none());
    }
    let mut out = [0_u8; OUT];
    for (bytes, word) in out.as_chunks_mut::<8>().0.iter_mut().zip(h) {
        *bytes = word.to_le_bytes();
    }
    out
}

/// The digest as lowercase hex, as `hexdigest()` writes it.
pub(crate) fn hex(bytes: [u8; OUT]) -> String {
    bytes
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0x0f])
        .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_hashlib() {
        assert_eq!(hex(digest16(b"")), "cae66941d9efbd404e4d88758ea67670");
        assert_eq!(hex(digest16(&[b'x'; 200])), "a838c58b985551205df88cdbb16ec53d");
    }
}
