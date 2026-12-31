int leftover(int items, int capacity) {
    if (capacity <= 0) return items;
    return items % capacity;
}
