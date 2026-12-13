//! `ImmutableBuildAssets`: a hashed Vite file under `/build/assets/` may be kept for a year;
//! nothing else is, a missing asset included.

#[cfg(test)]
mod build_assets {
    use std::path::PathBuf;

    use laravel::db;
    use laravel::testing::prelude::*;

    const SCHEMA: &str = include_str!("fixtures/schema.sql");
    const IMMUTABLE: &str = "public, max-age=31536000, immutable";

    /// A hashed asset written into `public/build/assets/` (ignored by git) for one test, and
    /// removed when the test ends.
    struct Asset(PathBuf);

    impl Asset {
        fn new() -> Self {
            let name = format!("cache-header-check-{}.js", std::process::id());
            let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("public/build/assets");
            drop(std::fs::create_dir_all(&directory));
            let path = directory.join(name);
            assert!(std::fs::write(&path, "export {};\n").is_ok(), "the asset is written");
            Self(path)
        }

        fn url(&self) -> String {
            let name = self.0.file_name().and_then(|name| name.to_str()).unwrap_or_default();
            format!("/build/assets/{name}")
        }
    }

    impl Drop for Asset {
        fn drop(&mut self) {
            drop(std::fs::remove_file(&self.0));
        }
    }

    fn assets_app() -> Application {
        let database = std::env::temp_dir().join(format!("zagrajmy-build-assets-{}.sqlite3", std::process::id()));
        drop(std::fs::remove_file(&database));
        app::configure()
            .for_testing(env!("CARGO_MANIFEST_DIR"))
            .with_envs([
                ("APP_URL", "http://assets.test".to_owned()),
                ("DB_CONNECTION", "sqlite".to_owned()),
                ("DATABASE_URL", format!("sqlite://{}?mode=rwc", database.display())),
                ("DJANGO_SECRET_KEY", "build-assets-test-secret".to_owned()),
                ("INERTIA_SSR", "false".to_owned()),
                ("LOG_LEVEL", "error".to_owned()),
            ])
            .create()
    }

    #[laravel::test(app = assets_app)]
    async fn only_a_served_build_asset_is_immutable(app: Application) -> laravel::Result<()> {
        db::default_connection()?.query(SCHEMA).unprepared().await?;
        let asset = Asset::new();

        app.get(asset.url())
            .await
            .assert_status(200)
            .assert_header("cache-control", IMMUTABLE);

        let missing = app.get("/build/assets/never-built-0000.js").await;
        missing.assert_status(404);
        assert_ne!(
            missing.header("cache-control"),
            Some(IMMUTABLE),
            "a missing asset is not kept"
        );

        let favicon = app.get("/favicon.ico").await;
        favicon.assert_status(200);
        assert_ne!(
            favicon.header("cache-control"),
            Some(IMMUTABLE),
            "a file outside the build keeps its name across builds"
        );
        Ok(())
    }
}
