//! 窗口与托盘行为：闪屏、主窗口显示、关闭询问、托盘菜单、开发者工具入口。
//! 与 Electron 版保持一致的交互语义。

use serde_json::json;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::time::Duration;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub struct UiState {
    prompting_close: AtomicBool,
    last_focus_refresh: AtomicI64,
}

impl UiState {
    pub fn new() -> Self {
        Self {
            prompting_close: AtomicBool::new(false),
            last_focus_refresh: AtomicI64::new(0),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum CloseAction {
    Minimize,
    Exit,
}

impl CloseAction {
    fn as_str(self) -> &'static str {
        match self {
            CloseAction::Minimize => "minimize",
            CloseAction::Exit => "exit",
        }
    }
}

fn close_behavior_path() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)?;
    Some(home.join(".sooboo").join("data").join("closeBehavior.json"))
}

fn read_close_action() -> Option<CloseAction> {
    let text = fs::read_to_string(close_behavior_path()?).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    match json.get("action").and_then(|v| v.as_str()) {
        Some("minimize") => Some(CloseAction::Minimize),
        Some("exit") => Some(CloseAction::Exit),
        _ => None,
    }
}

fn write_close_action(action: Option<CloseAction>) {
    let Some(path) = close_behavior_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    match action {
        Some(action) => {
            let _ = fs::write(
                &path,
                serde_json::to_string_pretty(&json!({ "action": action.as_str() })).unwrap_or_default(),
            );
        }
        None => {
            let _ = fs::remove_file(&path);
        }
    }
}

/// 关闭 splash、显示并聚焦主窗口（幂等）
pub fn reveal_main(app: &AppHandle) {
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.close();
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn setup(app: &AppHandle) {
    create_splash(app);
    setup_main_window(app);
    setup_tray(app);

    // 渲染层异常时不能让闪屏卡死：10s 兜底显示主窗口
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(10)).await;
        reveal_main(&handle);
    });
}

fn create_splash(app: &AppHandle) {
    if app.get_webview_window("splash").is_some() {
        return;
    }
    // dev 由 Vite 提供 splash.html；打包后从内嵌前端资源读取
    let url = if cfg!(debug_assertions) {
        match "http://localhost:5173/splash.html".parse() {
            Ok(url) => WebviewUrl::External(url),
            Err(_) => return,
        }
    } else {
        WebviewUrl::App("splash.html".into())
    };

    let _ = WebviewWindowBuilder::new(app, "splash", url)
        .title("SooBoo")
        .inner_size(480.0, 330.0)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .center()
        .always_on_top(true)
        .skip_taskbar(true)
        .build();
}

/// WebView2 加固（仅打包构建）：关闭默认右键菜单、浏览器快捷键，并拦截 DevTools 快捷键。
///
/// 主防线是 `Cargo.toml` 不启用 tauri 的 `devtools` feature——release 构建里 wry 以
/// `devtools = false` 创建 WebView，DevTools 根本不存在。这里再加一层：
/// 关 `AreDefaultContextMenusEnabled` / `AreBrowserAcceleratorKeysEnabled`，并在
/// `AcceleratorKeyPressed` 事件里直接吞掉 F12 与 Ctrl+Shift+I/J/C。
///
/// 注意：WebView2 的设置若在 `NavigationStarting` 之后修改，要等下一次顶层导航才生效，
/// 而 SPA 不会再发生顶层导航，所以设置完成后主动重载一次页面让设置落地；此时窗口隐藏、
/// 闪屏在前台，用户看不到这次重载。
#[cfg(windows)]
fn harden_webview(window: &tauri::WebviewWindow) {
    use webview2_com::{
        AcceleratorKeyPressedEventHandler,
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2AcceleratorKeyPressedEventArgs, ICoreWebView2Controller,
            ICoreWebView2Settings3,
        },
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_SHIFT};
    use windows_core::Interface;

    let result = window.with_webview(|webview| {
        // WebView2 的设置接口只能在 UI 线程调用，with_webview 已负责调度
        let controller = webview.controller();
        let core = match unsafe { controller.CoreWebView2() } {
            Ok(core) => core,
            Err(error) => {
                crate::backend::log_backend(&format!("[webview] 获取 CoreWebView2 失败: {error}"));
                return;
            }
        };
        let settings = match unsafe { core.Settings() } {
            Ok(settings) => settings,
            Err(error) => {
                crate::backend::log_backend(&format!("[webview] 获取 WebView2 设置失败: {error}"));
                return;
            }
        };
        unsafe {
            let _ = settings.SetAreDevToolsEnabled(false);
            let _ = settings.SetAreDefaultContextMenusEnabled(false);
            if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
            }
        }
        // 上述设置需在一次新的顶层导航中才生效，主动重载一次
        if let Err(error) = unsafe { core.Reload() } {
            crate::backend::log_backend(&format!("[webview] 重载以应用安全设置失败: {error}"));
        }

        // 兜底：WebView2 的设置对 Ctrl+Shift+I 不一定生效，直接在宿主层拦截按键。
        // AcceleratorKeyPressed 在按键交给浏览器处理之前触发，SetHandled(true) 即可吞掉。
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(
            |_sender: Option<ICoreWebView2Controller>,
             args: Option<ICoreWebView2AcceleratorKeyPressedEventArgs>|
             -> windows_core::Result<()> {
                if let Some(args) = args {
                    let mut virtual_key = 0u32;
                    unsafe { args.VirtualKey(&mut virtual_key)? };
                    let ctrl_down = unsafe { GetKeyState(VK_CONTROL.0 as i32) } < 0;
                    let shift_down = unsafe { GetKeyState(VK_SHIFT.0 as i32) } < 0;
                    // F12；以及 Ctrl+Shift+I / J / C（DevTools / 控制台）
                    let devtools_combo = virtual_key == 0x7B
                        || (ctrl_down && shift_down && matches!(virtual_key, 0x49 | 0x4A | 0x43));
                    if devtools_combo {
                        unsafe { args.SetHandled(true)? };
                    }
                }
                Ok(())
            },
        ));
        let mut token = 0i64;
        if let Err(error) = unsafe { controller.add_AcceleratorKeyPressed(&handler, &mut token) } {
            crate::backend::log_backend(&format!("[webview] 注册快捷键拦截失败: {error}"));
        }
    });

    if let Err(error) = result {
        crate::backend::log_backend(&format!("[webview] 安全设置应用失败: {error}"));
    }
}

fn setup_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    // 打包环境关闭 DevTools 与原生右键菜单；debug 环境保留，便于开发调试
    #[cfg(windows)]
    if !cfg!(debug_assertions) {
        harden_webview(&window);
    }

    if let Ok(Some(monitor)) = window.current_monitor() {
        let scale = monitor.scale_factor();
        let logical = monitor.size().to_logical::<f64>(scale);
        let width = (logical.width * 0.75).max(1024.0);
        let height = (logical.height * 0.8).max(680.0);
        let _ = window.set_size(tauri::LogicalSize::new(width, height));
        let _ = window.center();
    }

    let app_handle = app.clone();
    let win = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(true) => {
            let now = now_ms();
            let state = app_handle.state::<UiState>();
            let last = state.last_focus_refresh.load(Ordering::Relaxed);
            if now - last >= 60_000 {
                state.last_focus_refresh.store(now, Ordering::Relaxed);
                let _ = app_handle.emit(
                    "backend:event",
                    json!({ "channel": "app:focusRefreshUser", "args": [] }),
                );
            }
            // 窗口激活时顺便做一次节流的更新检查
            crate::update::check_if_due(&app_handle);
        }
        WindowEvent::CloseRequested { api, .. } => match read_close_action() {
            Some(CloseAction::Exit) => {
                api.prevent_close();
                app_handle.exit(0);
            }
            Some(CloseAction::Minimize) => {
                api.prevent_close();
                let _ = win.hide();
            }
            None => {
                api.prevent_close();
                let state = app_handle.state::<UiState>();
                if state.prompting_close.swap(true, Ordering::SeqCst) {
                    return;
                }
                let _ = app_handle.emit(
                    "backend:event",
                    json!({ "channel": "app:closeRequest", "args": [] }),
                );
            }
        },
        _ => {}
    });
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// ===== 托盘 =====

fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let action = read_close_action();
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let header = MenuItem::with_id(app, "header", "关闭窗口时：", false, None::<&str>)?;
    let minimize = CheckMenuItem::with_id(
        app,
        "beh_minimize",
        "最小化到托盘",
        true,
        action == Some(CloseAction::Minimize),
        None::<&str>,
    )?;
    let exit = CheckMenuItem::with_id(
        app,
        "beh_exit",
        "直接退出",
        true,
        action == Some(CloseAction::Exit),
        None::<&str>,
    )?;
    let ask = CheckMenuItem::with_id(
        app,
        "beh_ask",
        "每次询问",
        true,
        action.is_none(),
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "立即退出", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    Menu::with_items(
        app,
        &[&show, &sep1, &header, &minimize, &exit, &ask, &sep2, &quit],
    )
}

fn refresh_tray_menu(app: &AppHandle) {
    if let Some(tray) = app.tray_by_id("main") {
        if let Ok(menu) = build_tray_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

fn setup_tray(app: &AppHandle) {
    let Ok(menu) = build_tray_menu(app) else {
        return;
    };

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("SooBoo MySQL Client")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => reveal_main(app),
            "beh_minimize" => {
                write_close_action(Some(CloseAction::Minimize));
                refresh_tray_menu(app);
            }
            "beh_exit" => {
                write_close_action(Some(CloseAction::Exit));
                refresh_tray_menu(app);
            }
            "beh_ask" => {
                write_close_action(None);
                refresh_tray_menu(app);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                reveal_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    if let Err(error) = builder.build(app) {
        crate::backend::log_backend(&format!("[tray] 托盘创建失败: {error}"));
    }
}

/// 前端关闭询问弹窗的回调：minimize / exit / null(取消)
pub fn close_response(app: &AppHandle, action: Option<String>, remember: bool) {
    app.state::<UiState>()
        .prompting_close
        .store(false, Ordering::SeqCst);

    match action.as_deref() {
        Some("minimize") => {
            if remember {
                write_close_action(Some(CloseAction::Minimize));
                refresh_tray_menu(app);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.hide();
            }
        }
        Some("exit") => {
            if remember {
                write_close_action(Some(CloseAction::Exit));
                refresh_tray_menu(app);
            }
            app.exit(0);
        }
        _ => {}
    }
}

/// 打开开发者工具（仅 debug 构建）。
///
/// release 构建不再编译 tauri 的 `devtools` feature，`open_dev_tools` 在该构建下
/// 也不存在，因此 `app:openDevTools` 一律返回 false——DevTools 从 WebView 创建时
/// 就被 wry 关掉了，没有可打开的对象。
pub fn open_devtools(app: &AppHandle, candidate: &str) -> bool {
    #[cfg(debug_assertions)]
    {
        let _ = candidate;
        match app.get_webview_window("main") {
            Some(window) => {
                window.open_devtools();
                true
            }
            None => false,
        }
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = (app, candidate);
        false
    }
}

