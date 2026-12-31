#[allow(unused_parens)]
pub fn Get_Credit(v_Count: i64, v_Points: i64) -> i64 {
    if ((v_Count <= 0_i64) || (v_Points <= 0_i64)) {
        return 0_i64;
    }
    let v_extra = i64::min(v_Count, 5_i64);
    return ((v_Count * v_Points) + v_extra);
}
