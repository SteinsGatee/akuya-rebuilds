#[allow(unused_parens)]
pub fn Fee(v_count: i64, v_grams: i64) -> i64 {
    if ((v_count <= 0_i64) || (v_grams < 0_i64)) {
        return 0_i64;
    }
    let v_extra = i64::max(0_i64, (v_grams - 500_i64));
    return (v_count * (200_i64 + (v_extra / 10_i64)));
}
