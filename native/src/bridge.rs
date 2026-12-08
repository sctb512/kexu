use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread,
};

pub struct Reply {
    pub id: u64,
    pub result: Result<Value, String>,
}
pub struct Bridge {
    writer: mpsc::Sender<Value>,
    pub replies: mpsc::Receiver<Reply>,
    child: Arc<Mutex<Child>>,
    next: u64,
}
impl Bridge {
    pub fn start(project: &Path, data: &Path) -> Result<Self> {
        std::fs::create_dir_all(data)?;
        let executable_path=std::env::current_exe()?;
        let parent=executable_path.parent().unwrap();
        let bundled=if cfg!(windows){parent.join("service")}else{
            let resources=parent.join("../Resources");
            let arch=if cfg!(target_arch="aarch64"){ "arm64" }else{ "x64" };
            let specific=resources.join(format!("service-{arch}"));
            if specific.is_dir(){specific}else{resources.join("service")}
        };
        let executable = if cfg!(windows) { bundled.join("kexu-service.exe") } else { bundled.join("kexu-service") };
        let mut command = if executable.exists() {
            Command::new(executable)
        } else {
            let python = std::env::var_os("KEXU_PYTHON").map(PathBuf::from).unwrap_or_else(|| {
                project.join(if cfg!(windows) { "backend/.venv/Scripts/python.exe" } else { "backend/.venv/bin/python" })
            });
            let mut command = Command::new(python);
            command.arg(project.join("backend/service.py"));
            command
        };
        command.arg("--db").arg(data.join("kexu.sqlite3"))
            .arg("--templates").arg(data.join("templates"))
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit());
        #[cfg(windows)] {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command.spawn().context("无法启动排课服务，请检查随程序交付的服务文件")?;
        let output = child.stdout.take().unwrap();
        let mut input = child.stdin.take().unwrap();
        let (writer, requests) = mpsc::channel::<Value>();
        let (sender, replies) = mpsc::channel();
        thread::spawn(move || {
            for message in requests {
                if writeln!(input, "{message}").is_err() { break; }
                if input.flush().is_err() { break; }
            }
        });
        thread::spawn(move || {
            for line in BufReader::new(output).lines() {
                match line {
                    Ok(line) => {
                        if let Ok(value) = serde_json::from_str::<Value>(&line) {
                            let result = if value["error"].is_object() {
                                Err(value["error"]["message"].as_str().unwrap_or("操作失败").to_string())
                            } else { Ok(value["result"].clone()) };
                            if sender.send(Reply { id: value["id"].as_u64().unwrap_or(0), result }).is_err() { return; }
                        }
                    }
                    Err(error) => { let _ = sender.send(Reply { id: 0, result: Err(error.to_string()) }); return; }
                }
            }
            let _ = sender.send(Reply { id: 0, result: Err("本地排课服务已经退出，请重新打开应用".into()) });
        });
        Ok(Self { writer, replies, child: Arc::new(Mutex::new(child)), next: 0 })
    }
    pub fn send(&mut self, method: &str, params: Value) -> u64 {
        self.next += 1;
        let _ = self.writer.send(json!({"id": self.next, "method": method, "params": params}));
        self.next
    }
}
impl Drop for Bridge {
    fn drop(&mut self) {
        // Closing stdin lets the service finish its current atomic file operation.
        let (dummy, _) = mpsc::channel();
        drop(std::mem::replace(&mut self.writer, dummy));
        let child = self.child.clone();
        thread::spawn(move || {
            if let Ok(mut process) = child.lock() {
                for _ in 0..200 {
                    if process.try_wait().ok().flatten().is_some() { return; }
                    thread::sleep(std::time::Duration::from_millis(50));
                }
                let _ = process.kill();
                let _ = process.wait();
            }
        });
    }
}

pub fn project_path() -> PathBuf {
    if let Some(path) = std::env::var_os("KEXU_PROJECT") { return path.into(); }
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
    if manifest.join("backend/service.py").exists() { return manifest; }
    std::env::current_exe().unwrap().parent().unwrap().to_path_buf()
}
pub fn data_path() -> PathBuf {
    if let Some(path) = std::env::var_os("KEXU_NATIVE_DATA") { return path.into(); }
    #[cfg(target_os = "macos")]
    let root = PathBuf::from(std::env::var_os("HOME").unwrap()).join("Library/Application Support");
    #[cfg(windows)]
    let root = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap());
    #[cfg(not(any(target_os = "macos", windows)))]
    let root = PathBuf::from(std::env::var_os("HOME").unwrap()).join(".local/share");
    root.join("课序GPUI")
}
