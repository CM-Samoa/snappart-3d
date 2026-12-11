fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "key_set",
                "key_get",
                "key_clear",
                "boot_report",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
