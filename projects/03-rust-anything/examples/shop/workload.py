"""A real caller: normalize product tags, summarize baskets, route parcels and aggregate shelf weight."""
import sys
from addresses import route
from receipts import tags, order, mean

def batch(count):
    total=0
    city_labels=set()
    identifiers=set()
    for i in range(count):
        identifiers.update(tags([f"  tea_{i%17} ", "  ", "paper_3"]))
        basket=order([{"price":100+i%300,"qty":2},{"price":17}],discount=i%20)
        total+=basket["subtotal"] - basket["discount"]
        total+=int(100*mean([2.5,1.25,0.75]))
        city_labels.add(route(" Kyoto " if i%2 else " 杭州 ",overseas=i%2==1))
    return count,total,len(identifiers),sorted(city_labels)

if __name__=="__main__":
    print(batch(int(sys.argv[1])))
