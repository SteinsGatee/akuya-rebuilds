def code(text: str) -> str:
    return text.strip().upper().replace("_", "-")


def tags(labels: list[str]) -> list[str]:
    return [code(s) for s in labels if s.strip() != ""]


def order(rows: list[dict[str, int]], discount: int = 0) -> dict[str, int]:
    if discount < 0 or discount > 100:
        raise ValueError("折扣应在 0 到 100 之间")
    gross = 0
    for row in rows:
        gross += row["price"] * row.get("qty", 1)
    return {"discount": discount, "line_count": len(rows), "subtotal": gross}


def mean(values: list[float]) -> float:
    if len(values) == 0:
        raise ValueError("没有样本")
    return sum(values) / len(values)
