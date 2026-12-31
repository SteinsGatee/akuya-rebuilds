#[allow(unused_parens)]
pub fn bonus(v_amount: i64, v_tier: i64) -> i64 {
    if (v_amount <= 0_i64) {
        return 0_i64;
    }
    let v_ratio = (if (v_tier >= 2_i64) { 5_i64 } else { 2_i64 });
    return ((v_amount * v_ratio) / 100_i64);
}
