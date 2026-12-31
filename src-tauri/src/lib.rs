mod api;
mod backend;
pub mod crypto;
mod integrity;
mod ui;
mod update;

pub fn run() {
    tauri::Builder::default()
        // 单实例必须最先注册：重复启动时聚焦已有窗口而不是新开
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            ui::reveal_main(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(backend::BackendState::new())
        .manage(ui::UiState::new())
        .manage(update::UpdateState::new())
        .setup(|app| {
            let handle = app.handle().clone();
            ui::setup(&handle);
            update::init_auto_update(&handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api::backend_invoke,
            api::backend_send
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}