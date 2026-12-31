#[allow(unused_parens)]
pub fn allowance(v_years: i64, v_units: i64) -> i64 {
    if ((v_years < 0_i64) || (v_units < 0_i64)) {
        return 0_i64;
    }
    let v_base = (i64::min(10_i64, v_years) * 5_i64);
    return (v_base + (v_units * 2_i64));
}
