from receipts import order, tags
from addresses import route

print(tags(["  paper_3", "   ", "中国"]))
print(order([{"price": 75, "qty": 2}, {"price": 130}], discount=10))
print(route(" Kyoto ", overseas=True))
