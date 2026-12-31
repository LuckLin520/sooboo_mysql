use crate::backend::{log_backend, BackendState};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, UserAttentionType, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;

/**
 * 前端 `ipcRenderer.invoke` 的统一入口。
 *
 * 原生能力（对话框/剪贴板/价格窗口/更新）在 Rust 侧直接处理，
 * 其余通道透传给 Node 侧车，保持原有 channel 名称完全不变。
 */
#[tauri::command]
pub async fn backend_invoke(
    app: AppHandle,
    channel: String,
    args: Vec<Value>,
) -> Result<Value, String> {
    if let Some(result) = handle_host_invoke(&app, &channel, &args).await? {
        return Ok(result);
    }
    let state = app.state::<BackendState>();
    state.request(&app, &channel, args, false).await
}

/** 前端 `ipcRenderer.send` 的统一入口（无返回值的通知类调用） */
#[tauri::command]
pub async fn backend_send(
    app: AppHandle,
    channel: String,
    args: Vec<Value>,
) -> Result<(), String> {
    match channel.as_str() {
        "app:notify" => {
            let payload = args.first().cloned().unwrap_or_else(|| json!({}));
            notify(&app, &payload);
            Ok(())
        }
        "app:stopFlash" => {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.request_user_attention(None);
            }
            Ok(())
        }
        "app:rendererReady" => {
            crate::ui::reveal_main(&app);
            Ok(())
        }
        _ => {
            let state = app.state::<BackendState>();
            state.request(&app, &channel, args, true).await.map(|_| ())
        }
    }
}

/** 原生通道拦截：返回 Some 表示已处理，None 表示交给侧车 */
async fn handle_host_invoke(
    app: &AppHandle,
    channel: &str,
    args: &[Value],
) -> Result<Option<Value>, String> {
    match channel {
        "clipboard:readText" => {
            let text = app
                .clipboard()
                .read_text()
                .map_err(|e| format!("读取剪贴板失败: {e}"))?;
            Ok(Some(json!(text)))
        }
        "crypto:encrypt" => {
            let text = args.first().and_then(|v| v.as_str()).unwrap_or("");
            Ok(Some(json!(crate::crypto::encrypt(text))))
        }
        "crypto:decrypt" => {
            let text = args.first().and_then(|v| v.as_str()).unwrap_or("");
            Ok(Some(json!(crate::crypto::decrypt(text))))
        }
        "crypto:isAvailable" => Ok(Some(json!(crate::crypto::is_available()))),
        "dialog:pickFile" => Ok(Some(json!(pick_file(app, args).await?))),
        "backup:selectSavePath" => Ok(Some(json!(save_sql_file(app, args).await?))),
        "exportImport:selectDirectory" => Ok(Some(json!(pick_directory(app).await?))),
        "exportImport:selectFiles" => Ok(Some(json!(pick_sql_files(app).await?))),
        "app:openPriceWindow" => Ok(Some(json!(open_price_window(app, args).await?))),
        "app:openExternal" => {
            let url = args.first().and_then(|v| v.as_str()).unwrap_or("");
            app.opener()
                .open_url(url, None::<&str>)
                .map_err(|e| format!("打开外部链接失败: {e}"))?;
            Ok(Some(json!(true)))
        }
        "app:closeResponse" => {
            let action = args
                .first()
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            let remember = args.get(1).and_then(|v| v.as_bool()).unwrap_or(false);
            crate::ui::close_response(app, action, remember);
            Ok(Some(json!(true)))
        }
        "app:openDevTools" => {
            let candidate = args.first().and_then(|v| v.as_str()).unwrap_or("");
            Ok(Some(json!(crate::ui::open_devtools(app, candidate))))
        }
        "update:check" => Ok(Some(crate::update::check_now(app).await?)),
        "update:install" => Ok(Some(json!(crate::update::install(app)?))),
        _ => Ok(None),
    }
}

fn notify(app: &AppHandle, payload: &Value) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    // 窗口在前台时不打扰：antd notification 已经足够
    if win.is_focused().unwrap_or(false) {
        return;
    }
    let _ = win.request_user_attention(Some(UserAttentionType::Critical));

    let title = payload
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("通知")
        .to_string();
    let body = payload
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if let Err(err) = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .show()
    {
        log_backend(&format!("[notify] 系统通知发送失败: {err}"));
    }
}

/** 解析 Electron 风格的 { name, extensions } 过滤器，忽略 "*" 通配 */
fn apply_filters<R: tauri::Runtime>(
    mut builder: tauri_plugin_dialog::FileDialogBuilder<R>,
    args: &[Value],
) -> tauri_plugin_dialog::FileDialogBuilder<R> {
    let Some(filters) = args
        .first()
        .and_then(|v| v.get("filters"))
        .and_then(|v| v.as_array())
    else {
        return builder;
    };
    for filter in filters {
        let name = filter
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("文件");
        let exts: Vec<String> = filter
            .get("extensions")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str())
                    .filter(|s| !s.contains('*') && !s.is_empty())
                    .map(|s| s.trim_start_matches('.').to_string())
                    .collect()
            })
            .unwrap_or_default();
        if exts.is_empty() {
            continue;
        }
        let refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        builder = builder.add_filter(name, &refs);
    }
    builder
}

async fn pick_file(app: &AppHandle, args: &[Value]) -> Result<String, String> {
    let builder = apply_filters(app.dialog().file(), args).set_title("选择文件");
    let (tx, rx) = oneshot::channel::<Option<tauri_plugin_dialog::FilePath>>();
    builder.pick_file(move |path| {
        let _ = tx.send(path);
    });
    let path = rx.await.map_err(|_| "对话框已关闭".to_string())?;
    Ok(path.map(file_path_string).unwrap_or_default())
}

async fn save_sql_file(app: &AppHandle, args: &[Value]) -> Result<Option<String>, String> {
    let default_name = args.first().and_then(|v| v.as_str()).unwrap_or("backup.sql");
    let builder = app
        .dialog()
        .file()
        .set_title("保存备份文件")
        .set_file_name(default_name)
        .add_filter("SQL 文件", &["sql"]);
    let (tx, rx) = oneshot::channel::<Option<tauri_plugin_dialog::FilePath>>();
    builder.save_file(move |path| {
        let _ = tx.send(path);
    });
    let path = rx.await.map_err(|_| "对话框已关闭".to_string())?;
    Ok(path.map(file_path_string))
}

async fn pick_directory(app: &AppHandle) -> Result<Option<String>, String> {
    let builder = app.dialog().file().set_title("选择导出目录");
    let (tx, rx) = oneshot::channel::<Option<tauri_plugin_dialog::FilePath>>();
    builder.pick_folder(move |path| {
        let _ = tx.send(path);
    });
    let path = rx.await.map_err(|_| "对话框已关闭".to_string())?;
    Ok(path.map(file_path_string))
}

async fn pick_sql_files(app: &AppHandle) -> Result<Vec<String>, String> {
    let builder = app
        .dialog()
        .file()
        .set_title("选择 SQL 文件")
        .add_filter("SQL 文件", &["sql"]);
    let (tx, rx) = oneshot::channel::<Option<Vec<tauri_plugin_dialog::FilePath>>>();
    builder.pick_files(move |paths| {
        let _ = tx.send(paths);
    });
    let paths = rx.await.map_err(|_| "对话框已关闭".to_string())?;
    Ok(paths
        .unwrap_or_default()
        .into_iter()
        .map(file_path_string)
        .collect())
}

fn file_path_string(path: tauri_plugin_dialog::FilePath) -> String {
    match path.into_path() {
        Ok(p) => p.to_string_lossy().to_string(),
        Err(_) => String::new(),
    }
}

/** 价格页改用独立窗口（Tauri 无 <webview> 标签） */
async fn open_price_window(app: &AppHandle, args: &[Value]) -> Result<bool, String> {
    let url_text = args.first().and_then(|v| v.as_str()).unwrap_or("");
    if url_text.is_empty() {
        return Err("价格页地址未配置".to_string());
    }
    let url: tauri::Url = url_text
        .parse()
        .map_err(|e| format!("价格页地址无效: {e}"))?;

    if let Some(win) = app.get_webview_window("price") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        return Ok(true);
    }

    WebviewWindowBuilder::new(app, "price", WebviewUrl::External(url))
        .title("升级 Pro")
        .inner_size(760.0, 560.0)
        .min_inner_size(560.0, 480.0)
        .center()
        .build()
        .map_err(|e| format!("打开价格窗口失败: {e}"))?;
    Ok(true)
}