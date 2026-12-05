use std::{env, fs, path::PathBuf, process::Command};
fn main() {
    println!("cargo:rerun-if-changed=../build/icons/kexu.ico");
    println!("cargo:rerun-if-changed=windows.manifest");
    println!("cargo:rerun-if-env-changed=WINDRES");
    println!("cargo:rerun-if-env-changed=RC");
    let target=env::var("TARGET").unwrap();
    if !target.contains("windows") {return;}
    let out=PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let icon=PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../build/icons/kexu.ico").canonicalize().unwrap();
    let resource=out.join("kexu.rc");
    fs::write(&resource,format!("#pragma code_page(65001)\n1 ICON \"{}\"\n",icon.to_string_lossy().trim_start_matches(r"\\?\").replace('\\',"/").replace('"',"\\\""))).unwrap();
    // GPUI embeds its manifest on a Windows build host. Its host-gated build
    // script does not do so for macOS cross-builds; supply the manifest there.
    if !env::var("HOST").unwrap().contains("windows") {
        let manifest=PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("windows.manifest").canonicalize().unwrap();
        use std::io::Write;
        writeln!(fs::OpenOptions::new().append(true).open(&resource).unwrap(),"1 24 \"{}\"",manifest.to_string_lossy().trim_start_matches(r"\\?\").replace('\\',"/").replace('"',"\\\"")).unwrap();
    }
    let output;
    let status;
    if target.ends_with("gnu") {
        output=out.join("kexu-icon.o");
        let compiler=env::var("WINDRES").unwrap_or_else(|_|if target.starts_with("x86_64"){"x86_64-w64-mingw32-windres".into()}else{"i686-w64-mingw32-windres".into()});
        status=Command::new(compiler).args(["-i"]).arg(&resource).args(["-o"]).arg(&output).args(["-O","coff"]).status();
    }else{
        output=out.join("kexu-icon.res");
        let compiler=env::var_os("RC").map(PathBuf::from).unwrap_or_else(|| {
            let base=PathBuf::from(env::var_os("ProgramFiles(x86)").unwrap_or_else(||"C:\\Program Files (x86)".into())).join("Windows Kits/10/bin");
            let mut found:Vec<_>=fs::read_dir(base).into_iter().flatten().filter_map(|entry|entry.ok()).map(|entry|entry.path().join("x64/rc.exe")).filter(|file|file.exists()).collect();
            found.sort();found.pop().unwrap_or_else(||PathBuf::from("rc.exe"))
        });
        status=Command::new(compiler).arg("/nologo").arg(format!("/fo{}",output.display())).arg(&resource).status();
    }
    assert!(status.expect("无法启动 Windows 图标资源编译器").success(),"Windows 图标资源编译失败");
    println!("cargo:rustc-link-arg={}",output.display());
}
