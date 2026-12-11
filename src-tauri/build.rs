fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "key_set",
                "key_get",
                "key_clear",
                "boot_report",
                "http_request",
                "http_stream",
                "packaged_test_config",
                "pick_export_path",
                "write_export",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
