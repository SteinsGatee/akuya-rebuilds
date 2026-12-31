"""Read signatures and adapt the integer subset of seven more languages to the shared parser."""

import re

EXTENSIONS = {
    ".rb": "ruby",
    ".java": "java",
    ".cs": "csharp",
    ".php": "php",
    ".kt": "kotlin",
    ".ps1": "powershell",
    ".swift": "swift",
}
NAME = r"[A-Za-z_]\w*"
DECL = {
    "java": rf"\bstatic\s+(?:final\s+)?(?:int|long)\s+({NAME})\s*\(([^)]*)\)\s*\{{",
    "csharp": rf"\bstatic\s+(?:int|long)\s+({NAME})\s*\(([^)]*)\)\s*\{{",
    "kotlin": rf"\bfun\s+({NAME})\s*\(([^)]*)\)\s*:\s*(?:Int|Long)\s*(?:\{{|=)",
    "swift": rf"\bfunc\s+({NAME})\s*\(([^)]*)\)\s*->\s*(?:Int|Int64)\s*\{{",
    "php": rf"\bfunction\s+({NAME})\s*\(([^)]*)\)\s*(?::\s*int\s*)?\{{",
    "powershell": rf"(?i)\bfunction\s+({NAME}(?:-{NAME})*)\s*(?:\(([^)]*)\)\s*)?\{{",
}
PARAM = {
    "java": rf"(?:final\s+)?(?:int|long)\s+({NAME})",
    "csharp": rf"(?:int|long)\s+({NAME})",
    "kotlin": rf"({NAME})\s*:\s*(?:Int|Long)",
    "php": rf"(?:int\s+)?\$({NAME})",
    "powershell": rf"(?i)(?:\[\s*(?:int|int64|long)\s*\]\s*)?\$({NAME})",
}
PS_OPS = {
    "eq": "==",
    "ne": "!=",
    "lt": "<",
    "gt": ">",
    "le": "<=",
    "ge": ">=",
    "and": "&&",
    "or": "||",
    "not": "!",
}


def split_args(lang, raw):
    args, labels = [], []
    if raw.strip():
        for item in raw.split(","):
            if lang == "swift":
                match = re.fullmatch(rf"(?:({NAME})\s+)?({NAME})\s*:\s*(?:Int|Int64)", item.strip())
                label, name = match.groups() if match else ("", "?")
                args.append(name)
                labels.append("" if label == "_" else label or name)
            else:
                match = re.fullmatch(PARAM[lang], item.strip())
                args.append(match.group(1) if match else "?")
    return args, labels


def variable_declarations(code):
    return re.sub(rf"(?m)(^|[;{{}}])([ \t]*)({NAME})\s*=(?!=)", r"\1\2let \3 =", code)


def normalize(code, lang):
    if lang in ("php", "powershell"):
        code = re.sub(r"\$(" + NAME + r")", r"\1", code)
        if lang == "powershell":
            code = re.sub(r"(?i)\b(if|else|return)\b", lambda m: m.group(1).lower(), code)
            code = re.sub(
                r"(?i)-(eq|ne|lt|gt|le|ge|and|or|not)\b", lambda m: PS_OPS[m.group(1).lower()], code
            )
            code = re.sub(r"(?i)\[(?:int|long|int64)\]\s*(?=[a-z_]\w*\s*=(?!=))", "", code)
            code = re.sub(r"(?i)\[math\]::(min|max|abs)\b", lambda m: m.group(1).lower(), code)
        code = variable_declarations(code)
    if lang in ("java", "csharp"):
        code = re.sub(r"\b(?:System\.)?Math\.(Max|Min|Abs|abs|max|min)\b", lambda m: m.group(1).lower(), code)
        code = re.sub(r"\bfinal\s+", "", code)
    if lang in ("kotlin", "swift"):
        code = re.sub(rf"\b(?:val|var|let)\s+({NAME})(?:\s*:\s*(?:Int|Int64|Long))?\s*=", r"let \1 =", code)
        code = re.sub(r"\b(max|min)Of\(", r"\1(", code)
        code = re.sub(r"\bguard\s+([^{\n]+)\s+else\s*\{", r"if !(\1) {", code)
        code = re.sub(
            r"\breturn\s+if\s*\(([^()]+)\)\s*([^{}\n]+?)\s+else\s+([^\n;}]+)", r"return (\1) ? \2 : \3", code
        )
    return re.sub(r"\b([0-9]+)[Ll]\b", r"\1", code)


def ruby_functions(source):
    lines = re.sub(r"#[^\n]*", "", source).splitlines()
    i = 0
    while i < len(lines):
        m = re.fullmatch(rf"\s*def\s+({NAME})\s*(?:\(([^)]*)\)|\s+([^()]+))?\s*", lines[i])
        i += 1
        if not m:
            continue
        name = m.group(1)
        raw = m.group(2) or m.group(3) or ""
        args = [s.strip() if re.fullmatch(NAME, s.strip()) else "?" for s in raw.split(",")] if raw else []
        body = []
        level = 0
        while i < len(lines):
            line = lines[i].strip()
            i += 1
            if not line:
                continue
            if line == "end":
                if not level:
                    break
                body.append("}")
                level -= 1
            elif line.startswith("if ") or line.startswith("unless "):
                op, cond = line.split(None, 1)
                body.append("if " + ("!" if op == "unless" else "") + "(" + cond + ") {")
                level += 1
            elif line == "else":
                body.append("} else {")
            elif m := re.fullmatch(r"return\s+(.+?)\s+(if|unless)\s+(.+)", line):
                negate = "!" if m[2] == "unless" else ""
                body.append(f"if {negate}({m[3]}) {{ return {m[1]}; }}")
            elif re.match(rf"{NAME}\s*=(?!=)", line):
                body.append("let " + line + ";")
            else:
                body.append(("" if line.startswith("return ") else "return ") + line + ";")
        else:
            raise ValueError(f"{name} 缺少 end")
        yield name, args, "\n".join(body), [], "", name


def scan(lang, source):
    if lang == "ruby":
        yield from ruby_functions(source)
        return
    source = re.sub(r"/\*[\s\S]*?\*/|//[^\n]*", " ", source)
    if lang in ("php", "powershell"):
        source = re.sub(r"#[^\n]*", " ", source)
    if lang == "csharp":
        source = re.sub(
            rf"(\bstatic\s+(?:int|long)\s+{NAME}\s*\([^)]*\))\s*=>\s*([^;]+);", r"\1 { return \2; }", source
        )
    for match in re.finditer(DECL[lang], source):
        original, raw = match.groups()
        owner = ""
        if lang in ("java", "csharp"):
            owners = re.findall(rf"\b(?:class|struct)\s+({NAME})", source[: match.start()])
            owner = owners[-1] if owners else ""
            if not owner:
                continue
        if source[match.end() - 1] == "=":
            rhs = source[match.end() :].strip().splitlines()[0]
            code = "return " + rhs.rstrip(";") + ";"
        else:
            depth = 1
            for end in range(match.end(), len(source)):
                depth += (source[end] == "{") - (source[end] == "}")
                if not depth:
                    break
            if depth:
                raise ValueError(f"{original} 的大括号未闭合")
            code = source[match.end() : end]
        if lang == "powershell" and not raw:
            header = re.match(r"(?is)\s*param\s*\(([^)]*)\)\s*;?", code)
            if header:
                raw = header.group(1)
                code = code[header.end() :]
        args, labels = split_args(lang, raw or "")
        yield original.replace("-", "_"), args, normalize(code, lang), labels, owner, original


def run_source(source, f, rows, work, run):
    """Compile or interpret the original file, never the translated tokens."""
    import shutil

    raw = source.read_text(encoding="utf-8")

    def emit(row):
        values = []
        for i, n in enumerate(row):
            value = str(n)
            if f.lang in ("java", "csharp", "kotlin") and not -(2**31) <= n < 2**31:
                value += "L"
            if f.lang == "swift" and f.labels[i]:
                value = f.labels[i] + ": " + value
            values.append(value)
        if f.lang == "powershell":
            return "Write-Output (" + f.external + " " + " ".join("(" + v + ")" for v in values) + ")"
        call = f.external + "(" + ", ".join(values) + ")"
        if f.lang == "java":
            return f"System.out.println({f.owner}.{call});"
        if f.lang == "csharp":
            return f"System.Console.WriteLine({f.owner}.{call});"
        if f.lang == "ruby":
            return "puts " + call
        if f.lang == "php":
            return f"echo {call}, PHP_EOL;"
        if f.lang == "kotlin":
            return f"println({call})"
        return f"print({call})"

    probes = "\n".join(emit(row) for row in rows)
    if f.lang == "ruby":
        path = work / "check.rb"
        path.write_text(raw + "\n" + probes + "\n", encoding="utf-8")
        return ["ruby", str(path)]
    if f.lang == "php":
        path = work / "check.php"
        body = raw.rstrip().removesuffix("?>")
        if "<?php" not in body:
            raise ValueError("PHP 源文件缺少 <?php")
        path.write_text(body + "\n" + probes + "\n", encoding="utf-8")
        return ["php", str(path)]
    if f.lang == "powershell":
        path = work / "check.ps1"
        path.write_text("$ErrorActionPreference = 'Stop'\n" + raw + "\n" + probes + "\n", encoding="utf-8")
        return ["pwsh", "-NoLogo", "-NoProfile", "-NonInteractive", "-File", str(path)]
    if f.lang == "swift":
        path = work / "main.swift"
        path.write_text(raw + "\n" + probes + "\n", encoding="utf-8")
        executable = work / "original"
        run(["swiftc", str(path), "-o", str(executable)], work, timeout=120, checked=True)
        return [str(executable)]
    if f.lang == "kotlin":
        path = work / "Original.kt"
        path.write_text(raw + "\nfun main() {\n" + probes + "\n}\n", encoding="utf-8")
        jar = work / "original.jar"
        run(["kotlinc", str(path), "-include-runtime", "-d", str(jar)], work, timeout=150, checked=True)
        return ["java", "-jar", str(jar)]
    if f.lang == "java":
        package = re.search(r"(?m)^\s*package\s+([\w.]+)\s*;", raw)
        cls = (package[1] + "." if package else "") + "FerryMain"
        path = work / source.name
        path.write_text(
            raw + "\nclass FerryMain {public static void main(String[] args) {\n" + probes + "\n}}\n",
            encoding="utf-8",
        )
        run(["javac", "-encoding", "UTF-8", "-d", str(work), str(path)], work, timeout=90, checked=True)
        return ["java", "-cp", str(work), cls]
    if f.lang == "csharp":
        namespace = re.search(r"(?m)^\s*namespace\s+([\w.]+)\s*([;{])", raw)
        name = "FerryMain"
        if namespace:
            name = namespace[1] + "." + name
        main = "\npublic static class FerryMain {public static void Main() {\n" + probes + "\n}}\n"
        if namespace and namespace[2] == "{":
            main = "\nnamespace " + namespace[1] + " {" + main + "}\n"
        path = work / "Original.cs"
        path.write_text(raw + main, encoding="utf-8")
        if shutil.which("dotnet"):
            version = (
                run(["dotnet", "--version"], work, timeout=30, checked=True)["stdout"].strip().split(".")[0]
            )
            if not version.isdigit():
                raise ValueError("需要可用的 .NET SDK")
            (work / "Original.csproj").write_text(
                '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType>'
                f"<TargetFramework>net{version}.0</TargetFramework><NuGetAudit>false</NuGetAudit>"
                "</PropertyGroup></Project>",
                encoding="utf-8",
            )
            run(
                [
                    "dotnet",
                    "build",
                    "Original.csproj",
                    "--nologo",
                    "--output",
                    "out",
                    "-p:RestoreSources=" + str(work),
                ],
                work,
                timeout=150,
                checked=True,
            )
            return ["dotnet", str(work / "out/Original.dll")]
        wrapper = work / "compile.ps1"
        wrapper.write_text(
            "$ErrorActionPreference='Stop'\nAdd-Type -Path (Join-Path $PSScriptRoot 'Original.cs')\n"
            + f"[{name}]::Main()\n",
            encoding="utf-8",
        )
        return ["pwsh", "-NoProfile", "-NonInteractive", "-File", str(wrapper)]
    raise ValueError("缺少对应源语言运行器")
