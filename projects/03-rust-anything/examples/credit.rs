#[allow(unused_parens)]
pub fn credit(v_spend: i64, v_level: i64) -> i64 {
    let v_multiplier = (if (v_level >= 3_i64) { 2_i64 } else { 1_i64 });
    return i64::max(0_i64, (v_spend * v_multiplier));
}
