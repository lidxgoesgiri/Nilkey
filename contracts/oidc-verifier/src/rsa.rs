//! RSASSA-PKCS1-v1_5 with SHA-256, a modulus of 2048 bits and the exponent 65537.

const LIMBS: usize = 64;

/// A number below 2^2048, least significant limb first.
type Number = [u32; LIMBS];

/// The ASN.1 header in front of a SHA-256 hash (RFC 8017, section 9.2).
const DIGEST_INFO: [u8; 19] = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05,
    0x00, 0x04, 0x20,
];

/// The arithmetic below needs an odd modulus with its top bit set.
pub fn is_usable(modulus: &[u8; 256]) -> bool {
    modulus[0] >= 0x80 && modulus[255] % 2 == 1
}

/// Checks a signature against a usable modulus.
pub fn verify(modulus: &[u8; 256], signature: &[u8; 256], hash: &[u8; 32]) -> bool {
    let modulus = number(modulus);
    let signature = number(signature);
    is_less(&signature, &modulus) && raise(&signature, &modulus) == number(&padded(hash))
}

/// The one message that is valid for a hash. Comparing all of it leaves no padding to parse.
fn padded(hash: &[u8; 32]) -> [u8; 256] {
    let mut message = [0xff; 256];
    message[..2].copy_from_slice(&[0, 1]);
    message[204] = 0;
    message[205..224].copy_from_slice(&DIGEST_INFO);
    message[224..].copy_from_slice(hash);
    message
}

/// `base`^65537 mod `modulus`, for a base below the modulus.
///
/// `multiply` divides by R = 2^2048, so the calculation runs on numbers multiplied by R.
fn raise(base: &Number, modulus: &Number) -> Number {
    // Newton's method doubles the correct bits each time: 3, 6, 12, 24, 48.
    let mut inverse = modulus[0];
    for _ in 0..4 {
        inverse = inverse.wrapping_mul(2_u32.wrapping_sub(modulus[0].wrapping_mul(inverse)));
    }
    let multiply = |a: &Number, b: &Number| multiply(a, b, modulus, inverse.wrapping_neg());

    // R - modulus is R mod modulus and stays below 2^2047, so doubling it cannot overflow.
    let mut r_squared = [0; LIMBS];
    subtract(&mut r_squared, modulus);
    let mut carry = 0;
    for limb in &mut r_squared {
        (*limb, carry) = (*limb << 1 | carry, *limb >> 31);
    }
    if !is_less(&r_squared, modulus) {
        subtract(&mut r_squared, modulus);
    }
    // Squaring 2R eleven times gives 2^2048 * R.
    for _ in 0..11 {
        r_squared = multiply(&r_squared, &r_squared);
    }

    let mut power = multiply(base, &r_squared);
    for _ in 0..16 {
        power = multiply(&power, &power);
    }
    // One factor without R turns the result back into a plain number.
    multiply(&power, base)
}

/// `a` * `b` / 2^2048 mod `modulus`, for numbers below the modulus (Montgomery multiplication).
///
/// Every round adds a limb of `a` times `b`, adds the multiple of the modulus that turns the lowest
/// limb into zero, and drops that limb. The sum stays below twice the modulus.
fn multiply(a: &Number, b: &Number, modulus: &Number, negative_inverse: u32) -> Number {
    let mut sum = [0; LIMBS];
    let mut overflow = false;
    for limb in a {
        let (lowest, mut product) = limb.carrying_mul_add(b[0], 0, sum[0]);
        let multiple = lowest.wrapping_mul(negative_inverse);
        let (_, mut reduction) = multiple.carrying_mul_add(modulus[0], 0, lowest);
        for index in 1..LIMBS {
            let digit;
            (digit, product) = limb.carrying_mul_add(b[index], product, sum[index]);
            (sum[index - 1], reduction) =
                multiple.carrying_mul_add(modulus[index], reduction, digit);
        }
        (sum[LIMBS - 1], overflow) = product.carrying_add(reduction, overflow);
    }
    if overflow || !is_less(&sum, modulus) {
        subtract(&mut sum, modulus);
    }
    sum
}

/// Replaces `a` with `a` - `b` mod 2^2048.
fn subtract(a: &mut Number, b: &Number) {
    let mut borrow = false;
    for (a, b) in a.iter_mut().zip(b) {
        (*a, borrow) = a.borrowing_sub(*b, borrow);
    }
}

fn is_less(a: &Number, b: &Number) -> bool {
    a.iter().rev().lt(b.iter().rev())
}

fn number(bytes: &[u8; 256]) -> Number {
    let mut number = [0; LIMBS];
    for (limb, bytes) in number.iter_mut().rev().zip(bytes.as_chunks().0) {
        *limb = u32::from_be_bytes(*bytes);
    }
    number
}

#[cfg(test)]
mod test {
    use num_bigint::BigUint;

    use super::*;

    #[test]
    fn raises_numbers_like_num_bigint() {
        // Many limbs are 0 or the maximum, to reach carries that random numbers almost never cause.
        let mut state = 0x9e37_79b9_7f4a_7c15_u64;
        let mut limb = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            match state % 4 {
                0 => 0,
                1 => u32::MAX,
                _ => (state >> 32) as u32,
            }
        };
        let mut one = [0; LIMBS];
        one[0] = 1;
        for _ in 0..50 {
            let mut modulus: Number = core::array::from_fn(|_| limb());
            modulus[0] |= 1;
            modulus[LIMBS - 1] |= 1 << 31;
            let mut largest = modulus;
            largest[0] -= 1;
            let mut other: Number = core::array::from_fn(|_| limb());
            other[LIMBS - 1] >>= 1;

            for base in [[0; LIMBS], one, other, largest] {
                let expected = BigUint::from_slice(&base)
                    .modpow(&65537_u32.into(), &BigUint::from_slice(&modulus));
                assert_eq!(BigUint::from_slice(&raise(&base, &modulus)), expected);
            }
        }
    }
}
