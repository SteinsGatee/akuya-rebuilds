// One allocator on both sides of the ABI. The caller copies the JSON reply before ferry_free.
use serde_json::{json, Value};
use std::ffi::{c_char, CString};

mod port;

type Failure = (&'static str, String);
type Outcome<T> = Result<T, Failure>;

fn decode<T: serde::de::DeserializeOwned>(input: &Value) -> Outcome<T> {
    serde_json::from_value(input.clone()).map_err(|e| ("TypeError", e.to_string()))
}

fn dispatch(bytes: &[u8]) -> Outcome<Value> {
    let (name, args): (String, Vec<Value>) =
        serde_json::from_slice(bytes).map_err(|e| ("ValueError", e.to_string()))?;
    if let Some(function) = name.strip_prefix("@batch:") {
        let mut values = Vec::with_capacity(args.len());
        for row in args {
            let inputs = row
                .as_array()
                .ok_or_else(|| ("TypeError", "expected argument row".into()))?;
            values.push(port::call(function, inputs)?);
        }
        return Ok(Value::Array(values));
    }
    port::call(&name, &args)
}

/// # Safety
/// input must point to len readable bytes for the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn ferry_call(input: *const u8, len: usize) -> *mut c_char {
    let outcome = std::panic::catch_unwind(|| dispatch(std::slice::from_raw_parts(input, len)));
    let response = match outcome {
        Ok(Ok(value)) => json!({"ok":value}),
        Ok(Err((name, message))) => json!({"error":name,"message":message}),
        Err(_) => json!({"error":"ArithmeticError","message":"Rust computation panicked"}),
    };
    CString::new(response.to_string()).unwrap().into_raw()
}

/// # Safety
/// Pass the original pointer returned by ferry_call, exactly once.
#[no_mangle]
pub unsafe extern "C" fn ferry_free(reply: *mut c_char) {
    if !reply.is_null() {
        drop(CString::from_raw(reply));
    }
}
