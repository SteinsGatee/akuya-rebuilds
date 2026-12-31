// Replaced by ferry.py bridge. Kept compilable so the ABI itself can be tested independently.
use crate::{json, Outcome, Value};
pub fn call(name: &str, args: &[Value]) -> Outcome<Value> {
    match name {
        "echo" if args.len() == 1 => Ok(json!(args[0])),
        _ => Err(("TypeError", "unknown export".into())),
    }
}
