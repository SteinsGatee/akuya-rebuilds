fun deduction(price: Int, rebate: Int): Int {
    val applied: Int = maxOf(0, rebate)
    return if (applied >= price) 0 else price - applied
}

fun pieces(packs: Int, units: Int): Int = packs * units
