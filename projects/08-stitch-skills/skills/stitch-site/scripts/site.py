"""Build a connected page specification and a reviewable Stitch tool plan offline."""
import argparse
import json
from pathlib import Path
import re


def contract(site):
    project = site["project"]
    if not re.fullmatch(r"[\w-]+",project):
        raise ValueError("请提供项目 ID")
    pages = site["pages"]
    slugs = [page["id"] for page in pages]
    if not slugs or len(slugs)!=len(set(slugs)) or not all(re.fullmatch("[a-z]+[a-z0-9-]*",s) for s in slugs):
        raise ValueError("页面需要唯一的短名称")
    by_id = dict(zip(slugs,pages))
    pending, reached = [slugs[0]],set()
    while pending:
        name = pending.pop()
        if name not in by_id:
            raise ValueError("未知目标页面 " + name)
        if name in reached:
            continue
        reached.add(name)
        pending.extend(by_id[name]["links"].values())
    if set(slugs)-reached:
        raise ValueError("入口无法到达 " + ", ".join(sorted(set(slugs)-reached)))
    if site["device"] not in ("DESKTOP","MOBILE"):
        raise ValueError("device 需要 DESKTOP 或 MOBILE")
    docs = ["# "+site["title"], "", "面向"+site["audience"]+"。"+site["purpose"], "",
            "## 所有页面共同保留","",site["direction"],""]
    requests = []
    for page in pages:
        actions = [f"{label} → {by_id[target]['title']}" for label,target in page["links"].items()]
        lines = ["## "+page["title"]+"  /"+page["id"],"",page["goal"],"",
                 "内容顺序  "+"、".join(page["sections"]),
                 "入口和去向  "+("，".join(actions) or "当前流程结束"),
                 "需要处理的状态  "+"、".join(page["states"]),""]
        docs.extend(lines)
        prompt = "\n".join([site["device"], site["audience"],site["purpose"],site["direction"],*lines])
        if "canvasNodeId" in page:
            msg = {"projectId":project, "text":prompt,"canvasNodeIds":[page["canvasNodeId"]]}
        else:
            msg = {"projectId":project,"text":prompt}
        requests.append({"name":"conversation_send_message","arguments":msg})
    return "\n".join(docs),requests


def upload(site, folder, design=None):
    """Only text files explicitly named by the page graph enter the outbound plan."""
    project = site["project"]
    requests = []

    def material(file,path,kind,title,mime,device=None):
        text = file.read_text(encoding="utf-8")
        requests.append({"name":"file_save","arguments":{"projectId":project,"files":[
            {"path":path,"mimeType":mime,"content":text}]}})
        node={"projectId":project,"sourceUri":path,"sourceType":kind,"title":title}
        if device:
            node["deviceType"] = device
        requests.append({"name":"canvas_add","arguments":node})

    if design:
        material(design,"DESIGN.md","DESIGN_SYSTEM",site["title"],"text/markdown")
    for page in site["pages"]:
        path = folder / (page["id"]+".html")
        if not path.is_file() or path.is_symlink():
            raise ValueError("缺少普通页面文件 "+str(path))
        material(path,f"screens/{page['id']}/index.html","SCREEN",page["title"],"text/html",site["device"])
    requests.append({"name":"canvas_list","arguments":{"projectId":project}})
    requests.append({"name":"file_get","arguments":{"projectId":project,
                     "paths":[f"screens/{page['id']}/index.html" for page in site["pages"]]}})
    return requests


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest",type=Path)
    cli.add_argument("output",type=Path)
    cli.add_argument("--screens",type=Path)
    cli.add_argument("--design",type=Path)
    args = cli.parse_args()
    try:
        data = json.loads(args.manifest.read_text(encoding="utf-8"))
        text,requests = contract(data)
        uploads = upload(data,args.screens,args.design) if args.screens else []
        args.output.mkdir()
        (args.output/"SITE.md").write_text(text,encoding="utf-8")
        for name,items in [("generate",requests),("upload",uploads)]:
            if items:
                (args.output/(name+".json")).write_text(json.dumps(items,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        print(args.output/"SITE.md")
    except (ValueError,OSError,KeyError) as e:
        cli.error(str(e))
