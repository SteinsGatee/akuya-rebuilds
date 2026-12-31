#[allow(unused_parens)]
pub fn shipping(v_weight: i64, v_zone: i64) -> i64 {
    if (v_weight <= 0_i64) {
        return 0_i64;
    }
    let v_extra = i64::max(0_i64, (v_weight - 1_i64));
    return (8_i64 + (v_extra * (if (v_zone == 1_i64) { 2_i64 } else { 3_i64 })));
}
