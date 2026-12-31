//! A synchronous, copy-in/copy-out ABI with buffers owned entirely by Rust.
//! The JS wrapper copies each result before handing the instance another job.
use crate::solid::{Part, Recipe};
use std::cell::RefCell;
thread_local! {
    static INPUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
    static OUTPUT:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
}

#[unsafe(no_mangle)]
pub extern "C" fn prepare(length: usize) -> *mut u8 {
    INPUT.with_borrow_mut(|data| {
        data.resize(length, 0);
        data.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn result_pointer() -> *const u8 {
    OUTPUT.with_borrow(|data| data.as_ptr())
}

fn evaluate(data: &[u8], format: u32) -> Result<Vec<u8>, String> {
    let recipe: Recipe = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    let part = Part::make(&recipe)?;
    let mut bytes = vec![];
    match format {
        0 => {
            bytes = serde_json::to_vec(&serde_json::json!({
                "points":part.points, "faces":part.faces,"report":part.report
            }))
            .map_err(|e| e.to_string())?;
        }
        1 => part.stl(&mut bytes).map_err(|e| e.to_string())?,
        2 => part.obj(&mut bytes).map_err(|e| e.to_string())?,
        3 => bytes = part.preview().map_err(|e| e.to_string())?,
        _ => return Err("Expected mesh, stl, obj or png".into()),
    }
    Ok(bytes)
}

#[unsafe(no_mangle)]
pub extern "C" fn compute(format: u32) -> i32 {
    let result = INPUT.with_borrow(|data| evaluate(data, format));
    OUTPUT.with_borrow_mut(|data| {
        let success = result.is_ok();
        *data = result.unwrap_or_else(|err| err.into_bytes());
        if success {
            data.len() as i32
        } else {
            -(data.len() as i32)
        }
    })
}
