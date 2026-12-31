"""Translate a deliberately small integer language. Never guess about unknown syntax."""
import ast
from dataclasses import dataclass
from pathlib import Path
import re

from languages import EXTENSIONS, scan

LANGS = {".py": "python", ".js": "js", ".ts": "ts", ".go": "go", ".c": "c", **EXTENSIONS}
NAME = r"[a-zA-Z_][a-zA-Z_0-9]*"
KEYWORDS = set("as break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while async await dyn main _".split())


@dataclass
class Function:
    name: str
    args: list[str]
    body: object
    lang: str
    labels: tuple[str,...] = ()
    owner: str = ""
    external: str = ""


def functions(path: Path):
    source = path.read_text(encoding="utf-8")
    lang = LANGS[path.suffix]
    if lang in EXTENSIONS.values():
        for name,args,body,labels,owner,external in scan(lang,source):
            yield Function(name,args,body,lang,tuple(labels),owner,external)
        return
    if lang == "python":
        for f in ast.parse(source).body:
            if isinstance(f, ast.FunctionDef):
                yield Function(f.name, [p.arg for p in f.args.posonlyargs + f.args.args], f, lang)
        return

    source = re.sub(r"/\*[\s\S]*?\*/|//[^\n]*", " ", source)
    patterns = {
        "c": r"\b(?:int|long(?:\s+long)?|int64_t)\s+(" + NAME + r")\s*\(([^)]*)\)\s*\{",
        "js": r"\bfunction\s+(" + NAME + r")\s*\(([^)]*)\)\s*\{",
        "ts": r"\bfunction\s+(" + NAME + r")\s*\(([^)]*)\)\s*(?::\s*number\s*)?\{",
        "go": r"\bfunc\s+(" + NAME + r")\s*\(([^)]*)\)\s*(?:int64|int)\s*\{",
    }
    for match in re.finditer(patterns[lang], source):
        name, raw = match.groups()
        depth = 1
        for end in range(match.end(), len(source)):
            depth += (source[end] == "{") - (source[end] == "}")
            if not depth:
                break
        if depth:
            raise ValueError(f"{name} 的大括号未闭合")
        args = []
        for item in ([] if raw.strip() in ("", "void") else raw.split(",")):
            arg = re.fullmatch({
                "js": f"({NAME})", "ts": rf"({NAME})(?:\s*:\s*number)?",
                "c": rf"(?:int|long(?:\s+long)?|int64_t)\s+({NAME})",
                "go": rf"({NAME})(?:\s+(?:int64|int))?",
            }[lang], item.strip())
            args.append(arg.group(1) if arg else "?")
        yield Function(name, args, source[match.end():end], lang)


def lookup(source: Path, name: str):
    if source.suffix not in LANGS:
        raise ValueError(f"无法识别 {source.suffix}，可改用命令回放")
    found = [f for f in functions(source) if f.name == name or (f.external and f.external == name)]
    if len(found) != 1:
        raise ValueError(f"应有且只有一个函数 {name}，实际 {len(found)} 个")
    f = found[0]
    verify_signature(f)
    return f


def verify_signature(f):
    if "?" in f.args or len(set(f.args)) != len(f.args):
        raise ValueError(f"{f.name} 需要无默认值的整数参数")
    if f.name in KEYWORDS or not re.fullmatch(NAME, f.name):
        raise ValueError(f"{f.name} 需要改为可用的 Rust 函数名")


@dataclass
class Expr:
    code: str
    boolean: bool = False

    def condition(self):
        return self.code if self.boolean else f"({self.code} != 0)"

    def integer(self):
        return f"i64::from({self.code})" if self.boolean else self.code


def number(value):
    if type(value) is not int or not -(2**63) <= value < 2**63:
        raise ValueError("仅支持 i64 范围内的整数")
    return Expr(str(value) + "_i64")


class Compiler:
    def __init__(self, f):
        self.f = f
        self.names = set(f.args)
        self.helpers = {}

    def ref(self, name):
        if name not in self.names:
            raise ValueError(f"{name} 依赖外部变量或不支持的调用")
        return Expr("v_" + name)

    def declare(self, name, result):
        if name in self.names and self.f.lang != "python":
            raise ValueError("仅支持只赋值一次的局部变量")
        self.names.add(name)
        return f"let v_{name} = {result.integer()};"

    def binary(self, left, op, right):
        if op in {"&&", "||"}:
            if self.f.lang in {"python", "js", "ts"} and not (left.boolean and right.boolean):
                raise ValueError("and/or 需要两个比较表达式")
            return Expr(f"({left.condition()} {op} {right.condition()})", True)
        a, b = left.integer(), right.integer()
        if op == "/" and self.f.lang in {"python", "js", "ts","php","powershell"}:
            raise ValueError("浮点除法需要人工选择取整策略")
        if self.f.lang == "ruby" and op == "/":
            op = "//"
        if op in {"//", "%"} and self.f.lang in {"python", "ruby"}:
            self.helpers["div"] = """fn floor_div(a: i64, b: i64) -> i64 {
        let r = a % b;
        a / b - i64::from(r != 0 && ((a < 0) != (b < 0)))
    }"""
            if op == "//":
                return Expr(f"floor_div({a}, {b})")
            # Compute the corrected remainder directly; q*b could overflow for i64::MIN.
            self.helpers["mod"] = """fn floor_mod(a: i64, b: i64) -> i64 {
        let r = a % b;
        if r != 0 && ((r < 0) != (b < 0)) { r + b } else { r }
    }"""
            return Expr(f"floor_mod({a}, {b})")
        if op not in {"+", "-", "*", "/", "%", ">", "<", ">=", "<=", "==", "!="}:
            raise ValueError(f"不支持运算符 {op}")
        return Expr(f"({a} {op} {b})", op in {">", "<", ">=", "<=", "==", "!="})

    def call(self, name, args):
        if name in ("min", "max") and len(args) >= 2:
            value = args[0].integer()
            for x in args[1:]:
                value = f"i64::{name}({value}, {x.integer()})"
            return Expr(value)
        if name == "abs" and len(args) == 1:
            return Expr(f"i64::abs({args[0].integer()})")
        if name == "intdiv" and self.f.lang == "php" and len(args)==2:
            return Expr(f"({args[0].integer()} / {args[1].integer()})")
        raise ValueError(f"需要手工移植调用 {name}")

    def ternary(self, test, yes, no):
        return Expr(f"(if {test.condition()} {{ {yes.integer()} }} else {{ {no.integer()} }})")

    def python_expr(self, node):
        expr = self.python_expr
        if isinstance(node, ast.Constant):
            return number(node.value)
        if isinstance(node, ast.Name):
            return self.ref(node.id)
        if isinstance(node, ast.IfExp):
            return self.ternary(expr(node.test), expr(node.body), expr(node.orelse))
        if isinstance(node, ast.UnaryOp):
            value = expr(node.operand)
            if isinstance(node.op, ast.USub):
                return Expr(f"(-{value.integer()})")
            if isinstance(node.op, ast.Not):
                return Expr("!" + value.condition(), True)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
            return self.call(node.func.id, [expr(a) for a in node.args])
        if isinstance(node, ast.BoolOp):
            val = expr(node.values[0])
            for other in node.values[1:]:
                val = self.binary(val, "&&" if isinstance(node.op, ast.And) else "||", expr(other))
            return val
        ops = {ast.Add: "+", ast.Sub: "-", ast.Mult: "*", ast.Mod: "%", ast.Div: "/",
               ast.FloorDiv: "//", ast.Gt: ">", ast.Lt: "<", ast.LtE: "<=", ast.GtE: ">=", ast.Eq: "==", ast.NotEq: "!="}
        if isinstance(node, ast.BinOp):
            return self.binary(expr(node.left), ops.get(type(node.op), type(node.op).__name__), expr(node.right))
        if isinstance(node, ast.Compare) and len(node.ops) == 1:
            return self.binary(expr(node.left), ops.get(type(node.ops[0]), type(node.ops[0]).__name__), expr(node.comparators[0]))
        raise ValueError("不支持 Python 表达式 " + ast.unparse(node))

    def python_body(self, statements):
        lines, returned = [], False
        for stmt in statements:
            if isinstance(stmt, ast.Return) and stmt.value is not None:
                lines.append("return " + self.python_expr(stmt.value).integer() + ";")
                returned = True
            elif isinstance(stmt, ast.Assign) and len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name):
                lines.append(self.declare(stmt.targets[0].id, self.python_expr(stmt.value)))
            elif isinstance(stmt, ast.If):
                test = self.python_expr(stmt.test)
                saved = self.names.copy()
                yes = self.python_body(stmt.body)
                self.names = saved
                lines.append(f"if {test.condition()} {{\n{indent(yes)}\n}}")
                if stmt.orelse:
                    lines.extend(self.python_body(stmt.orelse).splitlines())
                    returned = True
            elif isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
                continue
            else:
                raise ValueError(f"需要手工移植第 {stmt.lineno} 行 {type(stmt).__name__}")
            if returned:
                break
        if not returned:
            raise ValueError("每个分支都须以整数 return 结束")
        return "\n".join(lines)

    def emit(self):
        verify_signature(self.f)
        if self.f.lang == "python":
            func = self.f.body
            if func.args.defaults or func.args.kwonlyargs or func.args.kwarg or func.args.vararg or func.decorator_list:
                raise ValueError("暂不处理装饰器、关键字参数、默认值或可变参数")
            body = self.python_body(func.body)
        else:
            body = BlockParser(self, self.f.body).parse()
        params = ", ".join(f"v_{p}: i64" for p in self.f.args)
        extras = "".join("    " + code + "\n" for code in self.helpers.values())
        return f"#[allow(unused_parens)]\npub fn {self.f.name}({params}) -> i64 {{\n{extras}{indent(body)}\n}}\n"


def indent(body):
    return "\n".join("    " + s for s in body.splitlines())


class BlockParser:
    """Pratt expression parser for the shared subset of C, Go, JS and TS."""
    precedence = {"||": 1, "&&": 2, "==": 3, "!=": 3, "===": 3, "!==": 3, "<": 4,
                  "<=": 4, ">": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6}

    def __init__(self, compiler, source):
        self.c = compiler
        self.tokens = re.findall(NAME + r"|\d+|===|!==|==|!=|>=|<=|&&|\|\||:=|\S", source)
        self.index = 0

    def peek(self):
        return self.tokens[self.index] if self.index < len(self.tokens) else ""

    def take(self, expected=None):
        token = self.peek()
        if not token or (expected and token != expected):
            raise ValueError(f"期望 {expected or '表达式'}，实际为 {token or '结尾'}")
        self.index += 1
        return token

    def accept(self, token):
        if self.peek() == token:
            self.take()
            return True
        return False

    def expr(self, minimum=0):
        token = self.take()
        if token == "(":
            value = self.expr()
            self.take(")")
        elif token == "-":
            value = Expr("(-" + self.expr(7).integer() + ")")
        elif token == "!":
            value = Expr("!" + self.expr(7).condition(), True)
        elif token.isdigit():
            if token.startswith("0") and len(token) > 1:
                raise ValueError("请将八进制常量改写为十进制")
            value = number(int(token))
        else:
            if token == "Math" and self.accept("."):
                token = self.take()
            if self.accept("("):
                args = [self.expr()]
                while self.accept(","):
                    args.append(self.expr())
                self.take(")")
                value = self.c.call(token, args)
            else:
                value = self.c.ref(token)
        while self.precedence.get(self.peek(), -1) >= minimum:
            op = self.take()
            rhs = self.expr(self.precedence[op] + 1)
            value = self.c.binary(value, {"===": "==", "!==": "!="}.get(op, op), rhs)
        if minimum == 0 and self.accept("?"):
            yes = self.expr()
            self.take(":")
            value = self.c.ternary(value, yes, self.expr())
        return value

    def branch(self):
        saved = self.c.names.copy()
        block = self.accept("{")
        inner = self.body(single=not block)
        if block:
            self.take("}")
        self.c.names = saved
        return inner

    def body(self, single=False):
        lines = []
        while self.peek() and self.peek() != "}":
            if self.accept("return"):
                lines.append("return " + self.expr().integer() + ";")
                self.accept(";")
                return "\n".join(lines)
            if self.accept("if"):
                cond = self.expr()
                yes = self.branch()
                lines.append(f"if {cond.condition()} {{\n{indent(yes)}\n}}")
                if self.accept("else"):
                    lines.append(self.branch())
                    return "\n".join(lines)
            else:
                if self.c.f.lang == "go":
                    name = self.take()
                    self.take(":=")
                else:
                    declared = self.accept("const")
                    if self.peek() in ("let", "var", "int", "int64_t", "long"):
                        declared = True
                        if self.take() == "long":
                            self.accept("long")
                    if not declared:
                        raise ValueError("只支持局部声明和提前返回")
                    name = self.take()
                    if self.accept(":"):
                        self.take("number")
                    self.take("=")
                if not re.fullmatch(NAME, name):
                    raise ValueError("局部变量名无效")
                lines.append(self.c.declare(name, self.expr()))
                self.accept(";")
            if single:
                break
        raise ValueError("每个分支都须以整数 return 结束")

    def parse(self):
        body = self.body()
        if self.peek():
            raise ValueError(f"函数尾部有未处理内容 {self.peek()}")
        return body
