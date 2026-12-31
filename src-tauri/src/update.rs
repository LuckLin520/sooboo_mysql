//! 无感自动更新（tauri-plugin-updater）
//!
//! 与旧 Electron 版行为对齐：
//! - 启动 10s 后首次检查，窗口激活时复查（1 小时节流）
//! - 发现新版本后台静默下载，完成后推送 `update:status` 的 `downloaded`
//! - 用户点「立即重启」时安装并重启；未点则下次启动重新检查下载
//!   （Tauri 的 NSIS 安装器不提供 Electron 的 autoInstallOnAppQuit 时机）
//!
//! 事件统一经 `backend:event` 的 `update:status` 通道转发，前端代码零改动。

use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const CHECK_THROTTLE_MS: i64 = 60 * 60 * 1000;
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(10);

pub struct UpdateState {
    pending: Mutex<Option<PendingUpdate>>,
    checking: AtomicBool,
    last_check: AtomicI64,
}

struct PendingUpdate {
    update: Update,
    bytes: Vec<u8>,
}

impl UpdateState {
    pub fn new() -> Self {
        Self {
            pending: Mutex::new(None),
            checking: AtomicBool::new(false),
            last_check: AtomicI64::new(0),
        }
    }
}

fn emit_status(app: &AppHandle, event: &str, info: Value) {
    let _ = app.emit(
        "backend:event",
        json!({
            "channel": "update:status",
            "args": [{ "event": event, "info": info }]
        }),
    );
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 启动时调用：延迟首次检查并订阅窗口激活后的节流复查由 ui 模块触发
pub fn init_auto_update(app: &AppHandle) {
    // dev 构建没有更新产物，避免无意义的网络请求
    if cfg!(debug_assertions) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_DELAY).await;
        let _ = check_now(&handle).await;
    });
}

/// 窗口重新激活时调用：1 小时节流
pub fn check_if_due(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let state = app.state::<UpdateState>();
    let last = state.last_check.load(Ordering::Relaxed);
    if now_ms() - last < CHECK_THROTTLE_MS {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = check_now(&handle).await;
    });
}

/// 手动/自动共用的检查入口：返回给前端的结构与 Electron 版一致
pub async fn check_now(app: &AppHandle) -> Result<Value, String> {
    // dev 构建没有更新产物，手动检查也返回与旧版一致的友好提示
    if cfg!(debug_assertions) {
        return Ok(json!({ "success": false, "error": "当前环境不支持自动更新" }));
    }
    let state = app.state::<UpdateState>();
    if state.checking.swap(true, Ordering::SeqCst) {
        return Err("正在检查更新".to_string());
    }
    state.last_check.store(now_ms(), Ordering::Relaxed);
    emit_status(app, "checking", json!({}));

    let result = do_check(app).await;

    app.state::<UpdateState>()
        .checking
        .store(false, Ordering::SeqCst);

    match result {
        Ok(Some(version)) => Ok(json!({ "success": true, "hasUpdate": true, "version": version })),
        Ok(None) => Ok(json!({ "success": true, "hasUpdate": false })),
        Err(error) => {
            emit_status(app, "error", json!({ "message": error }));
            Ok(json!({ "success": false, "error": error }))
        }
    }
}

/// 返回 Some(version) 表示已下载完成；None 表示无更新
async fn do_check(app: &AppHandle) -> Result<Option<String>, String> {
    let updater = app.updater().map_err(|e| format!("更新器初始化失败: {e}"))?;
    let update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => {
            emit_status(
                app,
                "not-available",
                json!({ "version": app.package_info().version.to_string() }),
            );
            return Ok(None);
        }
        Err(error) => return Err(format!("检查更新失败: {error}")),
    };

    let version = update.version.clone();
    emit_status(
        app,
        "available",
        json!({
            "version": version,
            "releaseNotes": update.body,
            "releaseDate": update.date.map(|d| d.to_string()),
        }),
    );

    // 下载并节流上报进度（每 2% 或 1s 一次，避免事件刷屏）
    let mut transferred: u64 = 0;
    let mut last_percent: u64 = 0;
    let mut last_emit = Instant::now();
    let emit_app = app.clone();
    let bytes = update
        .download(
            move |chunk_len, total| {
                transferred += chunk_len as u64;
                let percent = total
                    .filter(|t| *t > 0)
                    .map(|t| (transferred * 100 / t).min(100))
                    .unwrap_or(0);
                if percent >= last_percent + 2 || last_emit.elapsed() >= Duration::from_secs(1) {
                    last_percent = percent;
                    last_emit = Instant::now();
                    emit_status(
                        &emit_app,
                        "progress",
                        json!({
                            "percent": percent,
                            "transferred": transferred,
                            "total": total.unwrap_or(0),
                        }),
                    );
                }
            },
            || {},
        )
        .await
        .map_err(|e| format!("下载更新失败: {e}"))?;

    app.state::<UpdateState>().pending.lock().unwrap().replace(PendingUpdate {
        update,
        bytes,
    });

    emit_status(app, "downloaded", json!({ "version": version }));
    Ok(Some(version))
}

/// 用户确认安装：NSIS 安装器接管后进程自行退出
pub fn install(app: &AppHandle) -> Result<bool, String> {
    let pending = app
        .state::<UpdateState>()
        .pending
        .lock()
        .unwrap()
        .take()
        .ok_or_else(|| "更新尚未下载完成，请稍后再试".to_string())?;

    pending
        .update
        .install(&pending.bytes)
        .map_err(|e| format!("安装更新失败: {e}"))?;
    Ok(true)
}