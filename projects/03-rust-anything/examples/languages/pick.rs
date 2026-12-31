#[allow(unused_parens)]
pub fn pick(v_items: i64, v_size: i64) -> i64 {
    if !(v_size > 0_i64) {
        return 0_i64;
    }
    let v_units = i64::max(v_items, 0_i64);
    return (((v_units + v_size) - 1_i64) / v_size);
}
