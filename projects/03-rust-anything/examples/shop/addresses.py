def route(city: str, overseas: bool) -> str:
    area = city.strip().lower()
    if area == "":
        raise ValueError("请填写城市")
    return "air:" + area if overseas else "rail:" + area


def surname(full: str) -> str:
    return full.split()[0]
