#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
mod app;
mod bridge;
mod model;
use gpui::{App, Application};
fn main(){
    let project=bridge::project_path();
    let mut data=bridge::data_path();
    let args:Vec<_>=std::env::args().collect();
    let demo=args.iter().any(|s|s=="--demo");
    if demo && std::env::var_os("KEXU_NATIVE_DATA").is_none() { data=data.with_file_name("课序GPUI演示"); }
    let automation=args.windows(2).find(|pair|pair[0]=="--automation")
        .and_then(|pair|std::fs::read_to_string(&pair[1]).ok()).and_then(|s|serde_json::from_str(&s).ok());
    eprintln!("kexu-native: starting GPU platform");
    Application::new().run(move|cx:&mut App|{
        eprintln!("kexu-native: opening workbench");
        app::start(cx,project,data,demo,automation)
    });
}
