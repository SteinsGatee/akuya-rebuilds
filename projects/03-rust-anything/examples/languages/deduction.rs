#[allow(unused_parens)]
pub fn deduction(v_price: i64, v_rebate: i64) -> i64 {
    let v_applied = i64::max(0_i64, v_rebate);
    return (if (v_applied >= v_price) { 0_i64 } else { (v_price - v_applied) });
}
