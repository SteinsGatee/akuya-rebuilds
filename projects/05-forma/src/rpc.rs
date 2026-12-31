use crate::solid::{Part, Recipe};
use base64::Engine;
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};

fn schema() -> Value {
    json!({
        "name":"build_part",
        "description":"Build a millimetre part from ordered z extrusions. Outputs a PNG preview, OBJ, STL and dimensions in a new local directory. Use profile {kind:box,size:[w,h],radius:r}, {kind:circle,radius:r} or {kind:polygon,points:[[x,y],...]}. Angles are degrees. Each z is [bottom,top].",
        "inputSchema":{
            "type":"object","required":["name","features"],"additionalProperties":false,
            "properties":{
                "name":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"},
                "features":{"type":"array","minItems":1,"maxItems":128,"items":{
                    "type":"object","required":["op","z","profile"],"additionalProperties":false,
                    "properties":{
                        "op":{"enum":["add","cut","intersect"]},
                        "z":{"type":"array","minItems":2,"maxItems":2,"items":{"type":"number"}},
                        "profile":{"type":"object","required":["kind"],"properties":{"kind":{"enum":["box","circle","polygon"]}}},
                        "at":{"type":"array","items":{"type":"array","items":{"type":"number"}}},
                        "rotate":{"type":"number"}
                    }
                }}
            }
        }
    })
}

fn build(params: &Value) -> Result<Value, String> {
    if params["name"] != "build_part" {
        return Err("unknown tool".into());
    }
    let args = &params["arguments"];
    let name = args["name"].as_str().unwrap_or("");
    if name.is_empty()
        || name.len() > 64
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
    {
        return Err("name must be a simple directory name".into());
    }
    let recipe: Recipe =
        serde_json::from_value(json!({"features":args["features"]})).map_err(|e| e.to_string())?;
    let part = Part::make(&recipe)?;
    let image = part
        .export(std::path::Path::new(name))
        .map_err(|e| e.to_string())?;
    let data = base64::engine::general_purpose::STANDARD.encode(image);
    let result = json!({"directory":name,"measurements":part.report});
    Ok(
        json!({"content":[{"type":"text","text":result.to_string()},{"type":"image","mimeType":"image/png","data":data}]}),
    )
}

fn answer(request: Value) -> Option<Value> {
    let id = request.get("id")?;
    let params = &request["params"];
    let result = match request["method"].as_str() {
        Some("initialize") => {
            let version = match params["protocolVersion"].as_str() {
                Some(v @ ("2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25")) => v,
                _ => "2025-11-25",
            };
            json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"cutplane","version":env!("CARGO_PKG_VERSION")}})
        }
        Some("ping") => json!({}),
        Some("tools/list") => json!({"tools":[schema()]}),
        Some("tools/call") => build(params)
            .unwrap_or_else(|e| json!({"isError":true,"content":[{"type":"text","text":e}]})),
        _ => {
            return Some(
                json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Unknown method"}}),
            );
        }
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}

pub fn serve() -> io::Result<()> {
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let reply = match serde_json::from_str(&line?) {
            Ok(v) => answer(v),
            Err(_) => Some(
                json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}),
            ),
        };
        if let Some(value) = reply {
            writeln!(out, "{value}")?;
            out.flush()?
        }
    }
    Ok(())
}
