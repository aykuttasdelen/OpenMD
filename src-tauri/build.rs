use std::path::Path;
use std::process::Command;

#[cfg(target_os = "macos")]
fn compile_swift_if_missing(src: &str, dest: &str) {
    let swift_src = Path::new(src);
    let bin_dest = Path::new(dest);

    if swift_src.exists() && !bin_dest.exists() {
        let status = Command::new("swiftc")
            .args(["-O", src, "-o", dest])
            .status();

        match status {
            Ok(st) if !st.success() => {
                eprintln!("cargo:warning=swiftc failed to compile {src}");
            }
            Err(_) => {
                eprintln!("cargo:warning=swiftc is not available");
            }
            Ok(_) => {}
        }
    }
}

fn main() {
    #[cfg(target_os = "macos")]
    {
        compile_swift_if_missing("native/ocr_engine.swift", "native/ocr_engine");
        compile_swift_if_missing("native/pdf_exporter.swift", "native/pdf_exporter");
    }

    tauri_build::build();
}

