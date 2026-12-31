package orders

func batches(items, capacity int) int {
    if capacity <= 0 || items <= 0 {
        return 0
    }
    needed := items + capacity - 1
    return needed / capacity
}
