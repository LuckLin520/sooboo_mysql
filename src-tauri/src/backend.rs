use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tokio::sync::oneshot;

/**
 * Node 侧车连接管理。
 *
 * 渲染进程的每次 invoke 都会变成 Rust → stdin 的一行 JSON 请求；
 * 侧车通过 stdout 回包/事件。侧车在第一次请求到来时惰性启动，
 * 避免窗口加载与进程拉起相互等待。
 */
pub struct BackendState {
    inner: Mutex<Inner>,
    spawn_lock: Mutex<()>,
    /// 资源完整性校验结果缓存：成功/失败只算一次，避免每次 IPC 重复读 12MB 文件
    integrity_result: Mutex<Option<Result<(), String>>>,
    next_id: AtomicU64,
}

struct Inner {
    child: Option<CommandChild>,
    pending: HashMap<u64, oneshot::Sender<Result<Value, String>>>,
}

impl BackendState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                child: None,
                pending: HashMap::new(),
            }),
            spawn_lock: Mutex::new(()),
            integrity_result: Mutex::new(None),
            next_id: AtomicU64::new(1),
        }
    }

    /// 首次请求时拉起侧车（幂等）
    fn ensure_spawned(&self, app: &AppHandle) -> Result<(), String> {
        if self.inner.lock().unwrap().child.is_some() {
            return Ok(());
        }
        let _guard = self.spawn_lock.lock().unwrap();
        if self.inner.lock().unwrap().child.is_some() {
            return Ok(());
        }

        let shell = app.shell();

        let mut command = if cfg!(debug_assertions) {
            // 开发期：系统 Node 执行 esbuild 产物
            let entry = concat!(env!("CARGO_MANIFEST_DIR"), "/../backend/dist/backend.cjs");
            if !std::path::Path::new(entry).exists() {
                return Err(format!(
                    "后端产物不存在：{entry}\n请先执行 npm run build:backend 或 npm run dev"
                ));
            }
            shell.command("node").args([entry])
        } else {
            // 打包：内置 Node 运行时执行 loader.cjs，再加载 backend.jsc 字节码
            let loader = app
                .path()
                .resolve("resources/backend/loader.cjs", tauri::path::BaseDirectory::Resource)
                .map_err(|e| format!("无法定位后端 loader: {e}"))?;
            let bytecode = app
                .path()
                .resolve("resources/backend/backend.jsc", tauri::path::BaseDirectory::Resource)
                .map_err(|e| format!("无法定位后端字节码: {e}"))?;
            // 打包环境先校验资源未被替换，再启动侧车（结果缓存，避免每次请求重算哈希）
            let cached = self.integrity_result.lock().unwrap().clone();
            let verified = match cached {
                Some(result) => result,
                None => {
                    let result = crate::integrity::verify_backend_resources(&loader, &bytecode);
                    if let Err(error) = &result {
                        log_backend(&format!("[integrity] {error}"));
                    }
                    self.integrity_result.lock().unwrap().replace(result.clone());
                    result
                }
            };
            verified?;
            shell
                .sidecar("sooboo-backend")
                .map_err(|e| format!("无法定位后端可执行文件: {e}"))?
                .args([
                    loader.to_string_lossy().to_string(),
                    bytecode.to_string_lossy().to_string(),
                ])
        };

        let mysql_bin_dir = if cfg!(debug_assertions) {
            concat!(env!("CARGO_MANIFEST_DIR"), "/../resources/mysql-bin").to_string()
        } else {
            app.path()
                .resolve("resources/mysql-bin", tauri::path::BaseDirectory::Resource)
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default()
        };
        command = command.env("SOOBOO_MYSQL_BIN_DIR", mysql_bin_dir);

        let (mut rx, child) = command
            .spawn()
            .map_err(|e| format!("后端进程启动失败: {e}"))?;
        self.inner.lock().unwrap().child = Some(child);

        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut out_buf: Vec<u8> = Vec::new();
            let mut err_buf: Vec<u8> = Vec::new();
            while let Some(event) = rx.recv().await {
                match event {
                    CommandEvent::Stdout(chunk) => {
                        out_buf.extend_from_slice(&chunk);
                        drain_lines(&app_handle, &mut out_buf, false);
                    }
                    CommandEvent::Stderr(chunk) => {
                        err_buf.extend_from_slice(&chunk);
                        drain_lines(&app_handle, &mut err_buf, true);
                    }
                    CommandEvent::Error(err) => {
                        log_backend(&format!("[shell error] {err}"));
                    }
                    CommandEvent::Terminated(payload) => {
                        log_backend(&format!(
                            "[backend terminated] code={:?} signal={:?}",
                            payload.code, payload.signal
                        ));
                        fail_all_pending(&app_handle, "后端进程已退出，请重启应用");
                    }
                    _ => {}
                }
            }
        });

        Ok(())
    }

    fn write_line(&self, value: &Value) -> Result<(), String> {
        let mut guard = self.inner.lock().unwrap();
        let child = guard
            .child
            .as_mut()
            .ok_or_else(|| "后端服务未启动".to_string())?;
        let mut line = serde_json::to_vec(value).map_err(|e| e.to_string())?;
        line.push(b'\n');
        child
            .write(&line)
            .map_err(|e| format!("写入后端失败: {e}"))
    }

    /// 请求-响应；no_reply 为 true 时只发不等（对应 ipcRenderer.send）
    pub async fn request(
        &self,
        app: &AppHandle,
        channel: &str,
        args: Vec<Value>,
        no_reply: bool,
    ) -> Result<Value, String> {
        self.ensure_spawned(app)?;

        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let message = json!({
            "type": "request",
            "id": id,
            "channel": channel,
            "args": args,
            "noReply": no_reply,
        });

        if no_reply {
            self.write_line(&message)?;
            return Ok(Value::Null);
        }

        let (tx, rx) = oneshot::channel();
        self.inner.lock().unwrap().pending.insert(id, tx);
        if let Err(err) = self.write_line(&message) {
            self.inner.lock().unwrap().pending.remove(&id);
            return Err(err);
        }
        rx.await.unwrap_or_else(|_| Err("后端进程已断开".to_string()))
    }
}

/// 按行切分 stdout/stderr 缓冲区；stdout 行是协议，stderr 行写日志
fn drain_lines(app: &AppHandle, buffer: &mut Vec<u8>, is_stderr: bool) {
    while let Some(pos) = buffer.iter().position(|b| *b == b'\n') {
        let line: Vec<u8> = buffer.drain(..=pos).collect();
        let text = String::from_utf8_lossy(&line[..line.len().saturating_sub(1)]).to_string();
        let text = text.trim_end_matches('\r');
        if text.is_empty() {
            continue;
        }
        if is_stderr {
            log_backend(text);
        } else {
            handle_protocol_line(app, text);
        }
    }
}

fn handle_protocol_line(app: &AppHandle, text: &str) {
    let message: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(_) => {
            log_backend(&format!("[backend stdout 非协议输出] {text}"));
            return;
        }
    };
    match message.get("type").and_then(|v| v.as_str()) {
        Some("response") => {
            let id = message.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
            let ok = message.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            let state = app.state::<BackendState>();
            let sender = state.inner.lock().unwrap().pending.remove(&id);
            if let Some(sender) = sender {
                if ok {
                    let result = message.get("result").cloned().unwrap_or(Value::Null);
                    let _ = sender.send(Ok(result));
                } else {
                    let err = message
                        .get("error")
                        .and_then(|v| v.as_str())
                        .unwrap_or("后端处理失败")
                        .to_string();
                    let _ = sender.send(Err(err));
                }
            }
        }
        Some("event") => {
            let payload = json!({
                "channel": message.get("channel").cloned().unwrap_or(Value::Null),
                "args": message.get("args").cloned().unwrap_or_else(|| json!([])),
            });
            let _ = app.emit("backend:event", payload);
        }
        Some("ready") => {
            log_backend(&format!(
                "[backend ready] pid={}",
                message.get("pid").and_then(|v| v.as_u64()).unwrap_or(0)
            ));
        }
        _ => {}
    }
}

fn fail_all_pending(app: &AppHandle, reason: &str) {
    let state = app.state::<BackendState>();
    let mut inner = state.inner.lock().unwrap();
    inner.child = None;
    for (_, sender) in inner.pending.drain() {
        let _ = sender.send(Err(reason.to_string()));
    }
}

/// 后端日志：开发期打到终端，打包后追加到日志目录，便于用户反馈问题
pub fn log_backend(message: &str) {
    eprintln!("{message}");
    if cfg!(debug_assertions) {
        return;
    }
    let Some(home) = home_dir() else { return };
    let dir = home.join(".sooboo").join("logs");
    let _ = std::fs::create_dir_all(&dir);
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("backend.log"))
    {
        let _ = writeln!(file, "{message}");
    }
}

fn home_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(std::path::PathBuf::from)
}