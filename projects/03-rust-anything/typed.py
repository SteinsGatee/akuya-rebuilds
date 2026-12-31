"""Compile explicitly annotated, side-effect-free Python functions to editable Rust source."""
import ast
import json
import re

SCALARS = {"int": "i64", "float": "f64", "bool": "bool", "str": "String"}


def typ(node):
    if isinstance(node, ast.Name) and node.id in SCALARS:
        return SCALARS[node.id]
    if isinstance(node, ast.Subscript):
        base = ast.unparse(node.value)
        if base == "list":
            return f"Vec<{typ(node.slice)}>"
        if base == "dict" and isinstance(node.slice, ast.Tuple):
            key, value = node.slice.elts
            if typ(key) == "String":
                return f"BTreeMap<String, {typ(value)}>"
    raise ValueError("请给参数和返回值标明 int、float、bool、str、list[T] 或 dict[str,T]")


def functions(path, selected):
    tree = ast.parse(path.read_text(encoding="utf-8"))
    found = [f for f in tree.body if isinstance(f, ast.FunctionDef) and f.name in selected]
    if len(selected) != len(set(selected)) or sorted(f.name for f in found) != sorted(selected):
        raise ValueError("每个选中的顶层函数应刚好出现一次")
    for f in found:
        if f.decorator_list or f.args.vararg or f.args.kwonlyargs or f.args.kwarg or f.args.posonlyargs:
            raise ValueError(f"{f.name} 暂不支持装饰器或特殊参数")
        if not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", f.name):
            raise ValueError("桥接函数名需要 ASCII 标识符")
    return found


def quoted(text):
    # Rust string escapes use \u{...}, unlike JSON's four-digit escapes.
    return re.sub(r"\\u([0-9a-f]{4})", r"\\u{\1}", json.dumps(text, ensure_ascii=False))


def indent(code):
    return "\n".join("    " + s for s in code.splitlines())


def itemtype(t):
    if t.startswith("Vec<"):
        return t[4:-1]
    if t.startswith("BTreeMap<String, "):
        return t[len("BTreeMap<String, "):-1]
    raise ValueError(f"需要列表或字符串键的字典，收到 {t}")


class Writer:
    def __init__(self, function, results):
        self.fn = function
        self.results = results
        self.env = {arg.arg: typ(arg.annotation) for arg in function.args.args}

    def expression(self, node):
        ex = self.expression
        if isinstance(node, ast.Name) and node.id in self.env:
            t = self.env[node.id]
            return f"v_{node.id}" + ("" if t in {"i64", "bool", "f64"} else ".clone()"), t
        if isinstance(node, ast.Constant):
            v = node.value
            if isinstance(v, str):
                return f"String::from({quoted(v)})", "String"
            if type(v) is bool:
                return str(v).lower(), "bool"
            if type(v) is int:
                return f"{v}_i64", "i64"
            if type(v) is float:
                return f"{v}_f64", "f64"
        if isinstance(node, ast.BinOp):
            a, t = ex(node.left)
            b, u = ex(node.right)
            if t == u == "String" and isinstance(node.op, ast.Add):
                return f"({a} + &{b})", t
            op = {ast.Add: "+", ast.Sub: "-", ast.Mult: "*", ast.Div: "/"}.get(type(node.op))
            if op and t in ("i64", "f64") and u in ("i64", "f64"):
                if t != u or op == "/":
                    t = "f64"
                    a, b = f"({a} as f64)", f"({b} as f64)"
                if op == "/":
                    return ("{ let denominator = " + b + "; if denominator == 0.0 { "
                            'return Err(("ZeroDivisionError", "division by zero".into())); } ' + a + " / denominator }"), t
                return f"({a} {op} {b})", t
        if isinstance(node, ast.Compare) and len(node.ops) == 1:
            left, lt = ex(node.left)
            right, rt = ex(node.comparators[0])
            op = {ast.Eq: "==", ast.NotEq: "!=", ast.Gt: ">", ast.GtE: ">=", ast.Lt: "<", ast.LtE: "<="}.get(type(node.ops[0]))
            if op:
                if {lt, rt} == {"f64", "i64"}:
                    left, right = f"({left} as f64)", f"({right} as f64)"
                return f"({left} {op} {right})", "bool"
            if isinstance(node.ops[0], (ast.In, ast.NotIn)):
                method = "contains_key" if rt.startswith("BTreeMap") else "contains"
                prefix = "!" if isinstance(node.ops[0], ast.NotIn) else ""
                return f"{prefix}{right}.{method}(&{left})", "bool"
        if isinstance(node, ast.BoolOp):
            values = [ex(v) for v in node.values]
            op = " && " if isinstance(node.op, ast.And) else " || "
            if all(t == "bool" for _, t in values):
                return "(" + op.join(x for x, _ in values) + ")", "bool"
        if isinstance(node, ast.UnaryOp):
            value, t = ex(node.operand)
            if isinstance(node.op, ast.Not) and t == "bool":
                return f"(!{value})", "bool"
            if isinstance(node.op, ast.USub):
                return f"(-{value})", t
        if isinstance(node, ast.IfExp):
            test, yes, no = ex(node.test), ex(node.body), ex(node.orelse)
            if test[1] == "bool" and yes[1] == no[1]:
                return f"(if {test[0]} {{ {yes[0]} }} else {{ {no[0]} }})", yes[1]
        if isinstance(node, ast.Call) and not node.keywords:
            args = [ex(a) for a in node.args]
            values = [v for v, _ in args]
            if isinstance(node.func, ast.Name):
                name = node.func.id
                if name in self.results:
                    return f"p_{name}({', '.join(values)})?", self.results[name]
                if name == "len" and len(args) == 1:
                    suffix = ".chars().count()" if args[0][1] == "String" else ".len()"
                    return f"({values[0]}{suffix} as i64)", "i64"
                if name == "sum" and len(args) == 1:
                    item = itemtype(args[0][1])
                    return f"{values[0]}.into_iter().sum::<{item}>()", item
                if name in ("min", "max") and len(args) == 2:
                    return f"{values[0]}.{name}({values[1]})", args[0][1]
                if name == "str" and len(args) == 1 and args[0][1] == "i64":
                    return values[0] + ".to_string()", "String"
            if isinstance(node.func, ast.Attribute):
                base, t = ex(node.func.value)
                name = node.func.attr
                if t == "String":
                    methods = {"strip": "trim().to_owned()", "lower": "to_lowercase()", "upper": "to_uppercase()",
                               "split": "split_whitespace().map(str::to_owned).collect::<Vec<_>>()"}
                    if name in methods and not args:
                        return f"{base}.{methods[name]}", "Vec<String>" if name == "split" else "String"
                    if name == "replace" and len(args) == 2:
                        return f"{base}.replace(&{values[0]}, &{values[1]})", "String"
                    if name == "split" and len(args) == 1:
                        return f"{base}.split(&{values[0]}).map(str::to_owned).collect::<Vec<_>>()", "Vec<String>"
                    if name == "join" and len(args) == 1:
                        return f"{values[0]}.join(&{base})", "String"
                    if name in ("startswith", "endswith") and len(args) == 1:
                        return f"{base}.{name.replace('with', '_with')}(&{values[0]})", "bool"
                if t.startswith("BTreeMap") and name == "get" and len(args) == 2:
                    return f"{base}.get(&{values[0]}).cloned().unwrap_or({values[1]})", itemtype(t)
        if isinstance(node, ast.Subscript):
            owner, t = ex(node.value)
            key, kt = ex(node.slice)
            if t.startswith("BTreeMap") and kt == "String":
                return (f"{owner}.get(&{key}).cloned().ok_or_else(|| "
                        f'("KeyError", {key}))?'), itemtype(t)
            if t.startswith("Vec") and kt == "i64":
                return ("{ let xs = " + owner + "; let i = " + key + "; "
                        "let n = if i < 0 { xs.len() as i64 + i } else { i }; "
                        'xs.get(n as usize).cloned().ok_or_else(|| ("IndexError", "list index out of range".into()))? }'), itemtype(t)
        if isinstance(node, ast.Dict) and node.keys:
            pairs = [(ex(k), ex(v)) for k, v in zip(node.keys, node.values)]
            content = ", ".join(f"({k[0]}, {v[0]})" for k, v in pairs)
            return f"BTreeMap::from([{content}])", f"BTreeMap<String, {pairs[0][1][1]}>"
        if isinstance(node, ast.List) and node.elts:
            items = [ex(e) for e in node.elts]
            return "vec![" + ", ".join(v for v, _ in items) + "]", f"Vec<{items[0][1]}>"
        if isinstance(node, (ast.ListComp, ast.GeneratorExp)) and len(node.generators) == 1:
            comp = node.generators[0]
            if isinstance(comp.target, ast.Name) and not comp.is_async:
                source, t = ex(comp.iter)
                outer = self.env.copy()
                self.env[comp.target.id] = itemtype(t)
                value, result_type = ex(node.elt)
                guard = " && ".join(ex(test)[0] for test in comp.ifs)
                self.env = outer
                push = f"items.push({value});"
                if guard:
                    push = f"if {guard} {{ {push} }}"
                return ("{ let mut items = Vec::new(); "
                        f"for v_{comp.target.id} in {source} {{ {push} }} items }}"), f"Vec<{result_type}>"
        raise ValueError(f"第 {node.lineno} 行需要手工改写 {ast.unparse(node)}")

    def statements(self, nodes):
        code = []
        for stmt in nodes:
            if isinstance(stmt, ast.Return) and stmt.value:
                code.append(f"return Ok({self.expression(stmt.value)[0]});")
            elif isinstance(stmt, ast.Raise) and isinstance(stmt.exc, ast.Call) and isinstance(stmt.exc.func, ast.Name):
                name = stmt.exc.func.id
                if name not in {"ValueError", "TypeError", "KeyError", "IndexError"} or len(stmt.exc.args) != 1:
                    raise ValueError(f"不支持异常 {name}")
                code.append(f'return Err(("{name}", {self.expression(stmt.exc.args[0])[0]}));')
            elif isinstance(stmt, ast.Assign) and len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name):
                name = stmt.targets[0].id
                value, typ = self.expression(stmt.value)
                code.append(("let mut " if name not in self.env else "") + f"v_{name} = {value};")
                self.env[name] = typ
            elif isinstance(stmt, ast.AugAssign) and isinstance(stmt.target, ast.Name) and isinstance(stmt.op, (ast.Add, ast.Sub)):
                op = "+=" if isinstance(stmt.op, ast.Add) else "-="
                code.append(f"v_{stmt.target.id} {op} {self.expression(stmt.value)[0]};")
            elif isinstance(stmt, ast.For) and not stmt.orelse and isinstance(stmt.target, ast.Name):
                items, t = self.expression(stmt.iter)
                self.env[stmt.target.id] = itemtype(t)
                code.append(f"for v_{stmt.target.id} in {items} {{\n{indent(self.statements(stmt.body))}\n}}")
            elif isinstance(stmt, ast.If):
                test, t = self.expression(stmt.test)
                if t != "bool":
                    raise ValueError("请使用显式布尔条件")
                block = f"if {test} {{\n{indent(self.statements(stmt.body))}\n}}"
                if stmt.orelse:
                    block += " else {\n" + indent(self.statements(stmt.orelse)) + "\n}"
                code.append(block)
            elif isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
                continue
            else:
                raise ValueError(f"第 {stmt.lineno} 行暂不支持 {ast.unparse(stmt)}")
        return "\n".join(code)

    def write(self):
        name = self.fn.name
        arguments = ", ".join(f"mut v_{key}: {t}" for key, t in self.env.items())
        inputs = ", ".join(f"decode(&args[{i}])?" for i in range(len(self.env)))
        dispatch = f'("{name}", {len(self.env)}) => Ok(json!(p_{name}({inputs})?)),'
        source = f"fn p_{name}({arguments}) -> Outcome<{self.results[name]}> {{\n{indent(self.statements(self.fn.body))}\n}}"
        return source, dispatch


def generate(path, names):
    items = functions(path, names)
    returns = {item.name: typ(item.returns) for item in items}
    blocks, selectors = zip(*(Writer(item, returns).write() for item in items))
    return ("#![allow(unused_mut, unused_parens, unused_imports)]\n"
            "use crate::{decode, json, Outcome, Value};\nuse std::collections::BTreeMap;\n\n" +
            "\n\n".join(blocks) + "\n\npub fn call(name: &str, args: &[Value]) -> Outcome<Value> {\n"
            "    match (name, args.len()) {\n" + "\n".join(indent(indent(x)) for x in selectors) +
            '\n        _ => Err(("TypeError", "unknown function or wrong argument count".into())),\n    }\n}\n')
