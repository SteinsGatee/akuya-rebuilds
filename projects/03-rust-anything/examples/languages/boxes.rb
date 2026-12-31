def box_balance(items, size)
  return 0 if size <= 0
  full = items / size
  rest = items % size
  full * 100 + rest
end
