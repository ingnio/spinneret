use serde::{Deserialize, Serialize};

// --- Cookie ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CookieParam {
    pub name: String,
    pub value: String,
    pub domain: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(rename = "httpOnly", skip_serializing_if = "Option::is_none")]
    pub http_only: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub secure: Option<bool>,
}

// --- Outbound commands (Tauri → Sidecar) ---

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum SidecarCommand {
    Ping {
        id: String,
    },
    Prepare {
        id: String,
        headless: bool,
    },
    Crawl {
        id: String,
        url: String,
        #[serde(rename = "maxDepth")]
        max_depth: Option<u32>,
        #[serde(rename = "maxPages")]
        max_pages: u32,
        concurrency: u32,
        cookies: Vec<CookieParam>,
        headless: bool,
        #[serde(rename = "loginUrl", skip_serializing_if = "Option::is_none")]
        login_url: Option<String>,
        #[serde(rename = "loginUsername", skip_serializing_if = "Option::is_none")]
        login_username: Option<String>,
        #[serde(rename = "loginPassword", skip_serializing_if = "Option::is_none")]
        login_password: Option<String>,
        #[serde(rename = "requestDelayMs")]
        request_delay_ms: u32,
        #[serde(rename = "maxRetries")]
        max_retries: u32,
        #[serde(rename = "respectRobots")]
        respect_robots: bool,
        #[serde(rename = "useSitemap")]
        use_sitemap: bool,
        #[serde(rename = "includeSubdomains")]
        include_subdomains: bool,
        #[serde(rename = "includePatterns")]
        include_patterns: Vec<String>,
        #[serde(rename = "excludePatterns")]
        exclude_patterns: Vec<String>,
    },
    Screenshot {
        id: String,
        urls: Vec<String>,
        #[serde(rename = "outputDir")]
        output_dir: String,
        cookies: Vec<CookieParam>,
        #[serde(rename = "chunkHeight", skip_serializing_if = "Option::is_none")]
        chunk_height: Option<u32>,
        #[serde(rename = "screenshotDelay")]
        screenshot_delay: f64,
        viewports: Vec<u32>,
        #[serde(rename = "exportPdf")]
        export_pdf: bool,
        headless: bool,
        #[serde(rename = "requestDelayMs")]
        request_delay_ms: u32,
        #[serde(rename = "maxRetries")]
        max_retries: u32,
        #[serde(rename = "scrollVideo")]
        scroll_video: bool,
        #[serde(rename = "scrollVideoSpeed")]
        scroll_video_speed: String,
        #[serde(rename = "htmlReport")]
        html_report: bool,
        #[serde(rename = "scrollBeforeCapture")]
        scroll_before_capture: bool,
        #[serde(rename = "hideCookieBanners")]
        hide_cookie_banners: bool,
        #[serde(rename = "hideSelectors")]
        hide_selectors: Vec<String>,
    },
    CancelCrawl {
        id: String,
    },
    CancelScreenshots {
        id: String,
    },
    ListRuns {
        id: String,
        dir: String,
    },
    Diff {
        id: String,
        #[serde(rename = "oldDir")]
        old_dir: String,
        #[serde(rename = "newDir")]
        new_dir: String,
    },
}

// --- Inbound responses (Sidecar → Tauri) ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum SidecarResponse {
    Pong {
        id: String,
    },
    PageDiscovered {
        id: String,
        url: String,
        depth: u32,
        #[serde(rename = "parentUrl")]
        parent_url: String,
    },
    PageUnreachable {
        id: String,
        url: String,
        reason: String,
    },
    CrawlComplete {
        id: String,
        total: u32,
        #[serde(rename = "stoppedEarly")]
        stopped_early: bool,
        #[serde(rename = "robotsSkipped", default)]
        robots_skipped: u32,
        #[serde(rename = "sitemapPages", default)]
        sitemap_pages: u32,
        #[serde(rename = "patternSkipped", default)]
        pattern_skipped: u32,
    },
    ScreenshotProgress {
        id: String,
        url: String,
        viewport: Option<u32>,
        status: String,
        file: Option<String>,
        error: Option<String>,
    },
    ScreenshotStarted {
        id: String,
        url: String,
        viewport: Option<u32>,
    },
    Runs {
        id: String,
        dir: String,
        runs: serde_json::Value,
    },
    DiffProgress {
        id: String,
        done: u32,
        total: u32,
    },
    DiffComplete {
        id: String,
        #[serde(rename = "reportFile")]
        report_file: String,
        changed: u32,
        added: u32,
        removed: u32,
        unchanged: u32,
    },
    ScreenshotComplete {
        id: String,
    },
    ScreenshotPdf {
        id: String,
        status: String,
        file: Option<String>,
        error: Option<String>,
    },
    ScreenshotVideo {
        id: String,
        url: String,
        viewport: Option<u32>,
        status: String,
        file: Option<String>,
        error: Option<String>,
    },
    ScreenshotReport {
        id: String,
        file: String,
    },
    SetupProgress {
        id: String,
        stage: String,
        label: Option<String>,
        percent: Option<f64>,
        size: Option<String>,
    },
    SetupComplete {
        id: String,
    },
    Error {
        id: String,
        error: String,
    },
}
