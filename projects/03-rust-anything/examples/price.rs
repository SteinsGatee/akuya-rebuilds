#[allow(unused_parens)]
pub fn total(v_unit: i64, v_count: i64, v_discount: i64) -> i64 {
    fn floor_div(a: i64, b: i64) -> i64 {
        let r = a % b;
        a / b - i64::from(r != 0 && ((a < 0) != (b < 0)))
    }
    if ((v_count <= 0_i64) || (v_unit <= 0_i64)) {
        return 0_i64;
    }
    let v_off = i64::min(i64::max(v_discount, 0_i64), 100_i64);
    let v_subtotal = (v_unit * v_count);
    return floor_div((v_subtotal * (100_i64 - v_off)), 100_i64);
}
