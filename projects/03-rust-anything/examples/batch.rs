#[allow(unused_parens)]
pub fn batches(v_items: i64, v_capacity: i64) -> i64 {
    if ((v_capacity <= 0_i64) || (v_items <= 0_i64)) {
        return 0_i64;
    }
    let v_needed = ((v_items + v_capacity) - 1_i64);
    return (v_needed / v_capacity);
}
