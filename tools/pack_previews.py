"""Package the five Vite apps as self-contained HTML, plus 100 playable editions.

Run from the root after npm ci in each project and npm run wasm in 05-forma. No dev server, external bundler
or extra Python packages are needed. All web libraries stay with their notices.
"""

import csv
import json
import subprocess
from io import BytesIO, StringIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
APPS = {
    "04-portwatch-vi": "04-Pitboard.html",
    "05-forma": "05-Cutplane.html",
    "09-opengame": "09-Arcade.html",
    "13-pixelfx": "13-PixelFX.html",
    "20-claude-animated-shorts": "20-Lantern.html",
}
BUILD = r"""
import {build,version} from 'vite'
const split = Number(version.split('.')[0]) >= 8
  ? {rolldownOptions:{output:{codeSplitting:false}}}
  : {rollupOptions:{output:{inlineDynamicImports:true}}}
const {output} = await build({
  base:'./', logLevel:'error',
  build: {write:false, modulePreload:false, assetsInlineLimit:1000000, ...split}
})
const entry = output.find(f=>f.type==='chunk' && f.isEntry)
const style = output.find(f=>f.fileName.endsWith('.css'))
let html = output.find(f=>f.fileName==='index.html').source
if(output.filter(f=>f.type==='chunk').length!==1 || !style)throw Error('Expected a single bundle and style sheet')
html=html.replace(/<script type="module"[^>]+src="[^"]+"><\/script>/,
   () => '<script type="module">'+entry.code.replace(/<\/script/gi,'<\\/script')+'</script>')
html=html.replace(/<link rel="stylesheet"[^>]+>/,()=>'<style>'+style.source+'</style>')
if(html.includes('src="./assets/') || html.includes('href="./assets/'))throw Error('Unbundled asset')
process.stdout.write(html)
"""
ARCADE = """
import {readFile} from 'node:fs/promises'
import {modes} from './design.js'
import {library} from './catalog.js'
import {playable} from './portable.js'
const source=await readFile('engine.js','utf8')
process.stdout.write(JSON.stringify(library().map(({id,title,description,spec})=>{
  const [name,index]=id.split('.')
  const file=index==='0'?name:name+'-'+(Number(index)+1)
  return [file,modes[name].name,title,description,playable(spec,source)]
})))
"""


def run_js(folder, code):
    return subprocess.check_output(["node", "--input-type=module", "-e", code], cwd=folder)


def wasm_notices(root):
    # The WASM statically includes Rust libraries. Use the crates selected for
    # this target, and keep their attribution alongside the JS component terms.
    command = [
        "cargo",
        "metadata",
        "--locked",
        "--offline",
        "--format-version",
        "1",
        "--filter-platform",
        "wasm32-unknown-unknown",
    ]
    graph = json.loads(subprocess.check_output(command, cwd=root))
    used = {n["id"] for n in graph["resolve"]["nodes"]}
    for item in graph["packages"]:
        if not item["source"] or item["id"] not in used:
            continue
        name, version = item["name"], item["version"]
        crate = Path(item["manifest_path"]).parent
        mit = sorted(crate.glob("LICENSE-MIT*"))
        files = mit or sorted(crate.glob("LICENSE*"))
        if not files:
            # These two crates ship their MIT notices at the upstream repo root.
            files = [root / "web/licenses" / (name + "-MIT.txt")]
        if "Unicode-3.0" in item["license"]:
            files.append(crate / "LICENSE-UNICODE")
        terms = "\n".join(path.read_text() for path in files if path.is_file())
        if not terms:
            raise ValueError("Missing Rust library notice: " + name)
        yield f"{name} {version}\nhttps://crates.io/crates/{name}/{version}\n{terms}"


def notices(root):
    if root.name == "05-forma":
        yield from wasm_notices(root)
    lock = json.loads((root / "package-lock.json").read_text())["packages"]
    for dep, meta in lock.items():
        if not dep or meta.get("dev"):
            continue
        package = root / dep
        version = meta["version"]
        name = dep.removeprefix("node_modules/")
        license_file = next((p for p in sorted(package.glob("LICENSE*")) if p.is_file()), None)
        terms = license_file.read_text() if license_file else meta.get("license", "")
        yield f"{name} {version}\nhttps://www.npmjs.com/package/{name}/v/{version}\n{terms}"
    for path in (
        root / "REACT-BITS-LICENSE.txt",
        root / "src/vendor/LICENSE.react-bits.txt",
        root / "web/LICENSE.react-bits.txt",
    ):
        if path.exists():
            yield "React Bits\nhttps://reactbits.dev/\n" + path.read_text()


def package():
    result = BytesIO()
    licenses = set()
    with ZipFile(result, "w") as archive:

        def put(filename, data):
            file = ZipInfo(filename, date_time=(2026, 12, 31, 0, 0, 0))
            file.external_attr = 0o100644 << 16
            archive.writestr(file, data, compress_type=ZIP_DEFLATED, compresslevel=9)

        put(
            "README.txt",
            """周榜重写实验室 · 解压后，用近期版本的 Chrome 打开 HTML 文件。

04-Pitboard          查看社区记录，按显卡、项目和开发阶段筛选。联网时可手动刷新。
05-Cutplane          调尺寸、开孔、加凸台并导出 STL、OBJ、GLB、3MF 或 PNG。需 WebGL 2 与 WebAssembly。
09-Arcade            从 25 种玩法、100 个开局中选择并改编。games 文件夹里有 100 个可单独运行的 HTML。
                     试试 games/channel.html 的三维飞行，需要 WebGL 2。
                     每种玩法的默认关卡无编号，另外三个文件以 -2、-3、-4 区分。game-list.csv 有名称和目标。
13-PixelFX           预览 244 种像素特效，在时间轴编排动作，导出精灵图与动图。
20-Lantern           加载灯塔或纸偶故事，调整角色、场景、动作和字幕。需 WebGL 2，导出视频需要浏览器支持 H.264 编码。

编辑器和游戏都在本地运行。源代码、作者说明、依赖和测试见
https://github.com/SteinsGatee/akuya-rebuilds
""",
        )
        for folder, name in APPS.items():
            root = ROOT / "projects" / folder
            html = run_js(root, BUILD)
            assert html.lower().lstrip().startswith(b"<!doctype html")
            put(name, html)
            licenses.update(notices(root))
            print(name, len(html), flush=True)
        games = json.loads(run_js(ROOT / "projects/09-opengame", ARCADE))
        index = StringIO()
        writer = csv.writer(index)
        writer.writerow(["文件", "玩法", "名称", "目标"])
        for game, mode, title, description, html in games:
            filename = f"games/{game}.html"
            put(filename, html)
            writer.writerow([filename, mode, title, description])
        put("game-list.csv", index.getvalue().encode("utf-8-sig"))
        put("THIRD-PARTY.txt", "\n\n".join(sorted(licenses)))
    return result.getvalue()


if __name__ == "__main__":
    (ROOT / "examples").mkdir(exist_ok=True)
    (ROOT / "examples/try-it.zip").write_bytes(package())
