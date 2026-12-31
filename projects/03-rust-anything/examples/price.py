def total(unit, count, discount):
    """单价以分计，折扣按整数百分点计。"""
    if count <= 0 or unit <= 0:
        return 0
    off = min(max(discount, 0), 100)
    subtotal = unit * count
    return subtotal * (100 - off) // 100
