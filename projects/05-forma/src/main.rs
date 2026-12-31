use cutplane::{export, solid};
mod rpc;
use solid::Part;
use std::io::Write;
use std::{env, fs, path::Path};

fn main() {
    if let Err(err) = run() {
        eprintln!("cutplane: {err}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    match args.as_slice() {
        [cmd] if cmd == "raster" => {
            let packet: export::RenderInput = serde_json::from_reader(std::io::stdin().lock())?;
            std::io::stdout().lock().write_all(&packet.png()?)?;
        }
        [cmd, ..]
            if [
                "spec", "eval", "render", "inspect", "convert", "draw", "lint", "studio", "http",
            ]
            .contains(&cmd.as_str()) =>
        {
            let exit = std::process::Command::new("python3")
                .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/studio.py"))
                .args(&args)
                .env("CUTPLANE_BIN", env::current_exe()?)
                .status()?;
            if !exit.success() {
                std::process::exit(exit.code().unwrap_or(1))
            }
        }
        [cmd] if cmd == "mcp" => rpc::serve()?,
        [cmd, file] if cmd == "check" => {
            let part = Part::make(&serde_json::from_slice(&fs::read(file)?)?)?;
            println!("{}", serde_json::to_string_pretty(&part.report)?);
        }
        [cmd, file, folder] if cmd == "build" => {
            let part = Part::make(&serde_json::from_slice(&fs::read(file)?)?)?;
            part.export(Path::new(folder))?;
            println!("{}", serde_json::to_string_pretty(&part.report)?);
        }
        _ => return Err("use check RECIPE.json | build RECIPE.json NEW_FOLDER | mcp".into()),
    }
    Ok(())
}
