public static class Pack {
    public static long Fee(long count, long grams) {
        if (count <= 0 || grams < 0) { return 0; }
        long extra = System.Math.Max(0L, grams - 500L);
        return count * (200L + extra / 10L);
    }
    public static int Twice(int n) => n * 2;
}
