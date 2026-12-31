#[allow(unused_parens)]
pub fn box_balance(v_items: i64, v_size: i64) -> i64 {
    fn floor_div(a: i64, b: i64) -> i64 {
        let r = a % b;
        a / b - i64::from(r != 0 && ((a < 0) != (b < 0)))
    }
    fn floor_mod(a: i64, b: i64) -> i64 {
        let r = a % b;
        if r != 0 && ((r < 0) != (b < 0)) { r + b } else { r }
    }
    if (v_size <= 0_i64) {
        return 0_i64;
    }
    let v_full = floor_div(v_items, v_size);
    let v_rest = floor_mod(v_items, v_size);
    return ((v_full * 100_i64) + v_rest);
}
