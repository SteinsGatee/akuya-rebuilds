public final class Allowance {
    public static long allowance(long years, long units) {
        if (years < 0 || units < 0) return 0;
        final long base = Math.min(10L, years) * 5L;
        return base + units * 2L;
    }
}
