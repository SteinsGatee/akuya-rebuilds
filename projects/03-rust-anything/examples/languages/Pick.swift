func pick(_ items: Int, batch size: Int) -> Int {
    guard size > 0 else { return 0 }
    let units = max(items, 0)
    return (units + size - 1) / size
}
