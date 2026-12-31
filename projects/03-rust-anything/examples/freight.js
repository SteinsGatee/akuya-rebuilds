function shipping(weight, zone) {
  if (weight <= 0) { return 0; }
  const extra = Math.max(0, weight - 1);
  return 8 + extra * (zone === 1 ? 2 : 3);
}
