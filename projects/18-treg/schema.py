"""Validate the JSON Schema subset accepted by protocol-backed providers before billing."""
import math

from protocols import Fault, need, dumps


def valid_type(value, kind):
    if kind == "number":
        return type(value) in (int,float) and (type(value) is int or math.isfinite(value))
    return type(value) is {"string":str,"integer":int,"boolean":bool,"object":dict,"array":list,"null":type(None)}.get(kind)


def check_schema(spec, name):
    need(isinstance(spec,dict),f"{name} 的 schema 需要对象")
    kind = spec.get("type")
    need(kind in ("object","array","string","integer","number","boolean","null"),f"{name} 的类型不支持")
    allowed = {"type","description","title","enum","default","examples","$schema","format","example","deprecated"}
    if kind == "object":
        allowed |= {"properties","required","additionalProperties"}
        fields = spec.get("properties",{})
        required = spec.get("required",[])
        need(isinstance(fields,dict) and isinstance(required,list) and all(k in fields for k in required),
             f"{name} 必填项与字段不一致")
        for field, child in fields.items():
            check_schema(child, name+"."+field)
        need(isinstance(spec.get("additionalProperties",False),bool),f"{name} 暂不支持动态字段定义")
    if kind == "array":
        allowed |= {"items","minItems","maxItems"}
        check_schema(spec.get("items"), name+"[]")
    if kind == "string":
        allowed |= {"minLength","maxLength"}
    if kind in ("number","integer"):
        allowed |= {"minimum","maximum"}
        for key in ("minimum","maximum"):
            if key in spec:
                need(valid_type(spec[key],"number"),f"{name} 需要有效的数值范围")
        need(spec.get("minimum",-math.inf) <= spec.get("maximum",math.inf),f"{name} 数值范围无效")
    if kind in ("array","string"):
        suffix = "Length" if kind=="string" else "Items"
        a,b = spec.get("min"+suffix,0),spec.get("max"+suffix,65536)
        need(type(a) is int and type(b) is int and 0<=a<=b, f"{name} 长度无效")
    need(not set(spec)-allowed,f"{name} 含不支持的字段约束")
    if "enum" in spec:
        need(isinstance(spec["enum"],list) and spec["enum"] and all(valid_type(v,kind) for v in spec["enum"]),
             f"{name} 枚举不匹配")


def validate(spec, value, path="arguments"):
    kind = spec["type"]
    if not valid_type(value,kind):
        raise Fault(400,"invalid_type",f"{path} 需要 {kind}")
    if "enum" in spec and value not in spec["enum"]:
        raise Fault(400,"invalid_value",f"{path} 不在可选值内")
    if kind == "object":
        fields = spec.get("properties",{})
        for name in spec.get("required",[]):
            if name not in value:
                raise Fault(400,"missing_field",f"{path} 缺少 {name}")
        for name, data in value.items():
            if name in fields:
                validate(fields[name],data,path+"."+name)
            elif not spec.get("additionalProperties",False):
                raise Fault(400,"unknown_field",f"{path} 包含未声明字段")
            else:
                dumps(data)
    if kind in ("array","string"):
        suffix = "Length" if kind=="string" else "Items"
        if not spec.get("min"+suffix,0)<=len(value)<=spec.get("max"+suffix,65536):
            raise Fault(400,"invalid_length",f"{path} 长度超出范围")
        if kind=="array":
            for index, data in enumerate(value):
                validate(spec["items"],data,f"{path}[{index}]")
    if kind in ("number","integer") and not spec.get("minimum",-math.inf)<=value<=spec.get("maximum",math.inf):
        raise Fault(400,"invalid_value",f"{path} 数值超出范围")
