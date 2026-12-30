#[cfg(not(target_os = "android"))]
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
#[cfg(not(target_os = "android"))]
use reqwest::redirect::Policy;
#[cfg(not(target_os = "android"))]
use serde::{Deserialize, Serialize};
#[cfg(not(target_os = "android"))]
use std::collections::HashMap;
#[cfg(not(target_os = "android"))]
use std::str::FromStr;
#[cfg(not(target_os = "android"))]
use std::time::Duration;

#[cfg(not(target_os = "android"))]
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiFetchRequest {
    url: String,
    method: String,
    headers: HashMap<String, String>,
    body: Option<String>,
    #[serde(default)]
    reject_redirects: bool,
}

#[cfg(not(target_os = "android"))]
#[derive(Debug, Serialize)]
struct ApiFetchResponse {
    status: u16,
    headers: HashMap<String, String>,
    body: String,
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn api_fetch(req: ApiFetchRequest) -> Result<ApiFetchResponse, String> {
    let parsed_url = reqwest::Url::parse(&req.url).map_err(|e| format!("无效请求地址: {e}"))?;
    match parsed_url.scheme() {
        "https" => {}
        "http" if matches!(parsed_url.host_str(), Some("localhost") | Some("127.0.0.1")) => {}
        other => return Err(format!("不支持的协议: {other}")),
    }

    let policy = if req.reject_redirects {
        Policy::none()
    } else {
        Policy::limited(5)
    };

    let client = reqwest::Client::builder()
        .redirect(policy)
        .timeout(Duration::from_secs(25))
        .user_agent("CPlayer-Native/1.0 (Android; Tauri2)")
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))?;

    let method = reqwest::Method::from_bytes(req.method.as_bytes())
        .map_err(|e| format!("无效 HTTP 方法: {e}"))?;

    let mut header_map = HeaderMap::new();
    for (k, v) in req.headers {
        if let (Ok(name), Ok(val)) = (HeaderName::from_str(&k), HeaderValue::from_str(&v)) {
            header_map.insert(name, val);
        }
    }

    let mut builder = client.request(method, parsed_url).headers(header_map);
    if let Some(body) = req.body {
        builder = builder.body(body);
    }

    let response = builder
        .send()
        .await
        .map_err(|e| format!("网络请求失败: {e}"))?;

    let status = response.status().as_u16();
    if req.reject_redirects && (300..400).contains(&status) {
        return Err("已拦截非预期的重定向响应".to_string());
    }

    let mut resp_headers = HashMap::new();
    for (name, value) in response.headers().iter() {
        if let Ok(v) = value.to_str() {
            resp_headers.insert(name.as_str().to_lowercase(), v.to_string());
        }
    }

    let body = response
        .text()
        .await
        .map_err(|e| format!("读取响应失败: {e}"))?;

    Ok(ApiFetchResponse {
        status,
        headers: resp_headers,
        body,
    })
}

#[cfg(not(target_os = "android"))]
fn is_short_link_allowed_host(host: &str) -> bool {
    matches!(host, "c6.y.qq.com" | "y.qq.com" | "i.y.qq.com" | "163cn.tv")
}

#[cfg(not(target_os = "android"))]
fn should_upgrade_redirect_host(host: &str) -> bool {
    matches!(
        host,
        "c6.y.qq.com" | "y.qq.com" | "i.y.qq.com" | "music.163.com" | "163cn.tv"
    ) || host.ends_with(".y.qq.com")
        || host.ends_with(".music.163.com")
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn resolve_redirect(url: String) -> Result<String, String> {
    let mut current = reqwest::Url::parse(url.trim()).map_err(|e| format!("无效短链接地址: {e}"))?;
    if !matches!(current.scheme(), "https" | "http") {
        return Err("不支持的短链接协议".to_string());
    }
    if !current.username().is_empty() || current.password().is_some() || current.port().is_some() {
        return Err("短链接包含非法认证或端口信息".to_string());
    }
    let initial_host = current
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .ok_or_else(|| "无效短链接主机名".to_string())?;
    if !is_short_link_allowed_host(&initial_host) {
        return Err(format!("不支持的短链接域名: {initial_host}"));
    }
    if current.scheme() == "http" {
        current
            .set_scheme("https")
            .map_err(|_| "无法升级短链接协议".to_string())?;
    }

    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(15))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))?;

    for hop in 0..=5 {
        let response = client
            .get(current.clone())
            .send()
            .await
            .map_err(|e| format!("短链接解析失败: {e}"))?;

        let status = response.status().as_u16();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());

            let Some(loc) = location else {
                return Ok(current.to_string());
            };
            if hop == 5 {
                return Err("短链接重定向次数过多".to_string());
            }

            let mut next = current
                .join(&loc)
                .map_err(|e| format!("无效重定向地址: {e}"))?;
            if !next.username().is_empty() || next.password().is_some() {
                return Err("已拦截含认证信息的重定向地址".to_string());
            }
            if next.scheme() == "http" {
                let next_host = next.host_str().map(|h| h.to_ascii_lowercase()).unwrap_or_default();
                if should_upgrade_redirect_host(&next_host) {
                    next.set_scheme("https")
                        .map_err(|_| "无法升级重定向协议".to_string())?;
                }
            }
            if next.scheme() != "https" {
                return Err("已拦截非 HTTPS 重定向".to_string());
            }
            current = next;
            continue;
        }

        return Ok(current.to_string());
    }

    Ok(current.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_haptics::init());

    #[cfg(not(target_os = "android"))]
    let builder = builder.invoke_handler(tauri::generate_handler![api_fetch, resolve_redirect]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running CPlayer Tauri application");
}
