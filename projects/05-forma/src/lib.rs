//! Cutplane's geometry and CPU rendering library, shared by CLI and WebAssembly.
pub mod export;
pub mod solid;

#[cfg(target_arch = "wasm32")]
mod wasm;
