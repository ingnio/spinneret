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
    Crawl {
        id: String,
        url: String,
        #[serde(rename = "maxDepth")]
        max_depth: Option<u32>,
        #[serde(rename = "maxPages")]
        max_pages: u32,
        concurrency: u32,
        cookies: Vec<CookieParam>,
    },
    Screenshot {
        id: String,
        urls: Vec<String>,
        #[serde(rename = "outputDir")]
        output_dir: String,
        cookies: Vec<CookieParam>,
    },
    CancelCrawl {
        id: String,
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
    },
    ScreenshotProgress {
        id: String,
        url: String,
        status: String,
        file: Option<String>,
        error: Option<String>,
    },
    ScreenshotComplete {
        id: String,
    },
    Error {
        id: String,
        error: String,
    },
}
