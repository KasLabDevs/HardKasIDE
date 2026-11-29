use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse},
    AppHandle, Emitter, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder,
};

/// The IDE server (HTTP + WebSocket API and the built UI) listens here; see packages/ide-server.
const PORT: u16 = 7421;
const URL: &str = "http://127.0.0.1:7421/";
const START_TIMEOUT: Duration = Duration::from_secs(40);
/// What `GET /api/info` of the IDE server names itself (packages/ide-server/src/index.ts).
const SERVER_NAME: &str = "hardkas-ide-server";

/// The Node process the app started (none when a server was already running, or in development).
struct Server(Mutex<Option<Child>>);

/// Who answers on PORT.
#[derive(Debug, PartialEq)]
enum Listener {
    /// Nothing accepts connections.
    Nothing,
    /// A HardKas IDE server of this app's version: safe to load (the page gets this window's IPC).
    Ide,
    /// Something else: another program, or a HardKas IDE server of another version. The reason says which.
    Other(String),
}

/// Reads the reply of `GET /api/info` and decides whether it comes from a HardKas IDE server of `version`.
fn identify(raw: &[u8], version: &str) -> Result<(), String> {
    let text = String::from_utf8_lossy(raw);
    let Some((head, body)) = text.split_once("\r\n\r\n") else {
        return Err("it does not answer HTTP".into());
    };
    let status = head.lines().next().unwrap_or("");
    if status.split_whitespace().nth(1) != Some("200") {
        return Err(format!("/api/info answered \"{}\"", status.trim()));
    }
    if head.lines().any(|l| {
        let l = l.to_ascii_lowercase();
        l.starts_with("transfer-encoding:") && l.contains("chunked")
    }) {
        return Err("/api/info answered in an unexpected format".into());
    }
    let info: serde_json::Value =
        serde_json::from_str(body.trim()).map_err(|_| "/api/info did not answer JSON".to_string())?;
    if info.get("name").and_then(|v| v.as_str()) != Some(SERVER_NAME) {
        return Err("it is not a HardKas IDE server".into());
    }
    match info.get("version").and_then(|v| v.as_str()) {
        Some(v) if v == version => Ok(()),
        Some(v) => Err(format!("it is HardKas IDE {v}; this app is {version}")),
        None => Err(format!("it is an older HardKas IDE; this app is {version}")),
    }
}

/// Connects to PORT and, when something accepts, asks it `GET /api/info`.
fn probe(version: &str) -> Listener {
    let addr: SocketAddr = ([127, 0, 0, 1], PORT).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) else {
        return Listener::Nothing;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    // HTTP/1.0: the reply comes whole (no chunked encoding) and the server closes the connection when done.
    let request = format!(
        "GET /api/info HTTP/1.0\r\nHost: 127.0.0.1:{PORT}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return Listener::Other("it does not answer HTTP".into());
    }
    let mut raw = Vec::new();
    let _ = (&mut stream).take(64 * 1024).read_to_end(&mut raw);
    match identify(&raw, version) {
        Ok(()) => Listener::Ide,
        Err(why) => Listener::Other(why),
    }
}

fn port_taken_message(why: &str) -> String {
    format!(
        "Port {PORT} is used by another program ({why}).\nClose that program, then start HardKas IDE again."
    )
}

/// Tauri hands out `\\?\C:\…` paths on Windows, which Node does not like as a script path.
fn plain(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy().to_string();
    PathBuf::from(s.strip_prefix(r"\\?\").unwrap_or(&s))
}

#[cfg(windows)]
fn no_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
}

#[cfg(not(windows))]
fn no_console(_cmd: &mut Command) {}

/// Starts the bundled Node runtime on the bundled ide-server, which also serves the UI.
fn spawn_server(app: &AppHandle) -> Result<Child, String> {
    let resources = app.path().resource_dir().map_err(|e| format!("resource folder: {e}"))?;
    let stage = plain(resources).join("stage");
    let node = stage.join("node").join(if cfg!(windows) { "node.exe" } else { "node" });
    let server = stage.join("server");
    let entry = server.join("dist").join("index.js");
    if !node.exists() || !entry.exists() {
        return Err(format!(
            "The app files are incomplete: expected {} and {}",
            node.display(),
            entry.display()
        ));
    }
    let mut cmd = Command::new(&node);
    cmd.arg(&entry)
        .current_dir(&server)
        .env("HARDKAS_IDE_STATIC", stage.join("ui"))
        .env("HARDKAS_IDE_PORT", PORT.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    no_console(&mut cmd);
    cmd.spawn().map_err(|e| format!("could not start {}: {e}", node.display()))
}

fn stop_server(app: &AppHandle) {
    let Some(state) = app.try_state::<Server>() else { return };
    let Some(mut child) = state.0.lock().ok().and_then(|mut g| g.take()) else { return };
    #[cfg(windows)]
    {
        // The server owns terminals and jobs: take the whole process tree down with it.
        let mut kill = Command::new("taskkill");
        kill.args(["/PID", &child.id().to_string(), "/T", "/F"]).stdout(Stdio::null()).stderr(Stdio::null());
        no_console(&mut kill);
        let _ = kill.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// The Vite dev UI (`tauri dev` only). In an installed app 5173 is just as likely the user's own dApp dev server.
const DEV_UI_PORT: u16 = 5173;

/// What may load inside the IDE window: the IDE itself and its plugin pages (served by the IDE server on loopback),
/// the dev UI in development, and the splash page. Every other web link opens in the system browser instead: the
/// window has no tabs, so a `target="_blank"` link (Download installer, Release notes, docs) did nothing, and a plain
/// link would replace the IDE. That includes other localhost ports: a project's dApp dev server (`:5173`, `:3000`)
/// needs a real browser, with an address bar, devtools and the KasWare wallet extension.
fn stays_in_app(url: &Url) -> bool {
    stays_in_app_with(url, cfg!(debug_assertions))
}

fn stays_in_app_with(url: &Url, dev: bool) -> bool {
    match url.scheme() {
        "tauri" | "about" | "data" | "blob" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => true,
            Some("127.0.0.1" | "localhost" | "[::1]") => {
                let port = url.port_or_known_default();
                port == Some(PORT) || (dev && port == Some(DEV_UI_PORT))
            }
            _ => false,
        },
        _ => false,
    }
}

/// Only web pages and mail links are handed to the system; anything else (file:, custom schemes) is dropped.
fn opens_in_browser(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto")
}

#[cfg(windows)]
fn browser_command(url: &str) -> Command {
    // No shell: cmd's `start` would read `&` in a URL as a command separator.
    let mut cmd = Command::new("rundll32");
    cmd.args(["url.dll,FileProtocolHandler", url]);
    no_console(&mut cmd);
    cmd
}

#[cfg(target_os = "macos")]
fn browser_command(url: &str) -> Command {
    let mut cmd = Command::new("open");
    cmd.arg(url);
    cmd
}

#[cfg(all(unix, not(target_os = "macos")))]
fn browser_command(url: &str) -> Command {
    let mut cmd = Command::new("xdg-open");
    cmd.arg(url);
    cmd
}

/// Hands a link to the default browser (or mail client). The URL is already parsed and normalised.
fn open_in_browser(url: &Url) {
    if opens_in_browser(url) {
        let _ = browser_command(url.as_str()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
    }
}

/// Where a page may navigate inside an IDE window (the main one and the views it detaches into their own windows).
fn navigation_filter(url: &Url) -> bool {
    if stays_in_app(url) {
        return true;
    }
    open_in_browser(url);
    false
}

static POPUPS: AtomicU32 = AtomicU32::new(0);

/// `window.open` from an IDE window. An in-app URL (a detached view) gets a window built here, with the same
/// navigation and new-window filters as the main window: the default popup WebView2/WebKit would create has none,
/// so a page in it could navigate anywhere. It shares the opener's environment through `window_features`. It is not
/// listed in any capability, so it has no IPC. Anything else opens in the system browser.
fn new_window(app: &AppHandle, url: Url, features: NewWindowFeatures) -> NewWindowResponse<tauri::Wry> {
    if !stays_in_app(&url) {
        open_in_browser(&url);
        return NewWindowResponse::Deny;
    }
    let label = format!("popup-{}", POPUPS.fetch_add(1, Ordering::Relaxed) + 1);
    let opener = app.clone();
    // The runtime navigates the new webview to `url` itself; it starts blank.
    let built = WebviewWindowBuilder::new(app, &label, WebviewUrl::External("about:blank".parse().expect("about:blank")))
        .window_features(features)
        // Frameless like the IDE window: the page draws the same dark title bar and window controls.
        .decorations(false)
        .title("HardKas IDE")
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        })
        .on_navigation(navigation_filter)
        .on_new_window(move |url, features| new_window(&opener, url, features))
        .build();
    match built {
        Ok(window) => {
            if is_agent_window(&url) {
                split_with_agent(app, &window);
            }
            NewWindowResponse::Create { window }
        }
        Err(_) => NewWindowResponse::Deny,
    }
}

/// The Assistant (the agent) popped out of the IDE into its own window.
fn is_agent_window(url: &Url) -> bool {
    url.query_pairs().any(|(k, v)| k == "detachView" && v == "assistant")
}

/// A window's visible rectangle, in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Rect {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

/// Splits a screen's work area in two: the IDE's half (left) and the agent's (right).
fn halves(area: Rect) -> (Rect, Rect) {
    let half = area.w / 2;
    let left = Rect { w: half, ..area };
    let right = Rect { x: area.x + half as i32, w: area.w - half, ..area };
    (left, right)
}

/// Where to put a window (its outer position) and what inner size to give it so that what is seen covers `visible`.
/// `set_size` takes the inner size. On Windows 10/11 the frame is the same on the left, right and bottom: a 1 px visible
/// line plus an invisible resize border; the title bar is the rest of the height difference. No frame: no difference.
fn framed(visible: Rect, outer: (u32, u32), inner: (u32, u32)) -> Rect {
    let side = outer.0.saturating_sub(inner.0) / 2;
    let line = u32::from(cfg!(windows) && side > 0);
    let invisible = side - line;
    let top = outer.1.saturating_sub(inner.1).saturating_sub(invisible);
    Rect { x: visible.x - invisible as i32, y: visible.y, w: visible.w.saturating_sub(2 * line), h: visible.h.saturating_sub(top) }
}

fn place(window: &tauri::WebviewWindow, visible: Rect) {
    let (Ok(outer), Ok(inner)) = (window.outer_size(), window.inner_size()) else { return };
    let r = framed(visible, (outer.width, outer.height), (inner.width, inner.height));
    let _ = window.set_position(tauri::PhysicalPosition::new(r.x, r.y));
    let _ = window.set_size(tauri::PhysicalSize::new(r.w, r.h));
}

/// Where the IDE window was before the agent took half of the screen.
#[derive(Clone, Copy)]
enum Placement {
    Maximized,
    At(tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>),
}

/// The agent in its own window takes the right half of the screen the IDE is on and the IDE the left half, the split it
/// had docked. When the agent's window closes (Dock back, or its own close button) the IDE gets its place back.
fn split_with_agent(app: &AppHandle, agent: &tauri::WebviewWindow) {
    let Some(main) = app.get_webview_window("main") else { return };
    let Ok(Some(monitor)) = main.current_monitor() else { return };
    let before = if main.is_maximized().unwrap_or(false) {
        Placement::Maximized
    } else {
        // set_position takes the outer position and set_size the inner size.
        match (main.outer_position(), main.inner_size()) {
            (Ok(p), Ok(s)) => Placement::At(p, s),
            _ => return,
        }
    };
    let area = monitor.work_area();
    let (left, right) = halves(Rect { x: area.position.x, y: area.position.y, w: area.size.width, h: area.size.height });
    let _ = main.unmaximize();
    place(&main, left);
    place(agent, right);
    agent.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            // The IDE shows the agent in its half again (Dock back already did; its own close button did not).
            let _ = main.emit_to("main", "agent-window-closed", ());
            match before {
                Placement::Maximized => {
                    let _ = main.maximize();
                }
                Placement::At(p, s) => {
                    let _ = main.set_position(p);
                    let _ = main.set_size(s);
                }
            }
        }
    });
}

fn show_error(app: &AppHandle, message: &str) {
    if let Some(w) = app.get_webview_window("main") {
        thread::sleep(Duration::from_millis(600)); // let the splash page finish loading
        let text = serde_json::to_string(message).unwrap_or_else(|_| "\"error\"".into());
        let _ = w.eval(&format!(
            "document.getElementById('msg').textContent='The IDE server did not start';document.getElementById('bar').style.display='none';document.getElementById('err').textContent={text};"
        ));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(Server(Mutex::new(None)))
        .setup(|app| {
            // The window is described in tauri.conf.json ("create": false) and built here so that links leaving the
            // IDE open in the system browser.
            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
                .ok_or("tauri.conf.json has no \"main\" window")?;
            let opener = app.handle().clone();
            WebviewWindowBuilder::from_config(app.handle(), &config)?
                .on_navigation(navigation_filter)
                .on_new_window(move |url, features| new_window(&opener, url, features))
                .build()?;

            // Development (`tauri dev`): `pnpm dev` already runs Vite and the IDE server and the window loads Vite.
            if cfg!(debug_assertions) {
                return Ok(());
            }
            // Installed app: start the server (unless one is already answering) and move the window from the splash to
            // the IDE. Whatever answers on the port gets this window's IPC, so it is loaded only when it is a HardKas IDE
            // server of this version; anything else leaves the splash with an error.
            let handle = app.handle().clone();
            let version = app.package_info().version.to_string();
            thread::spawn(move || {
                match probe(&version) {
                    Listener::Ide => {}
                    Listener::Other(why) => return show_error(&handle, &port_taken_message(&why)),
                    Listener::Nothing => {
                        match spawn_server(&handle) {
                            Ok(child) => {
                                if let Ok(mut slot) = handle.state::<Server>().0.lock() {
                                    *slot = Some(child);
                                }
                            }
                            Err(e) => return show_error(&handle, &e),
                        }
                        let started = Instant::now();
                        loop {
                            // A server that is still starting may refuse or cut a connection: only the last answer counts.
                            let last = probe(&version);
                            if last == Listener::Ide {
                                break;
                            }
                            if started.elapsed() > START_TIMEOUT {
                                let message = match last {
                                    Listener::Other(why) => port_taken_message(&why),
                                    _ => format!("Nothing answered on {URL} after {} s.", START_TIMEOUT.as_secs()),
                                };
                                return show_error(&handle, &message);
                            }
                            thread::sleep(Duration::from_millis(150));
                        }
                    }
                }
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.eval(&format!("window.location.replace('{URL}')"));
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the HardKas IDE app");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            stop_server(handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{framed, halves, identify, is_agent_window, opens_in_browser, port_taken_message, stays_in_app, stays_in_app_with, Rect};
    use tauri::Url;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    fn reply(status: &str, body: &str) -> Vec<u8> {
        format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len())
            .into_bytes()
    }

    #[test]
    fn a_hardkas_ide_server_of_this_version_is_loaded() {
        let ok = reply("200 OK", r#"{"name":"hardkas-ide-server","version":"0.3.0","port":7421}"#);
        assert_eq!(identify(&ok, "0.3.0"), Ok(()));
    }

    #[test]
    fn anything_else_on_the_port_is_refused() {
        let cases: [(Vec<u8>, &str); 8] = [
            (reply("200 OK", r#"{"name":"hardkas-ide-server","version":"0.2.0"}"#), "HardKas IDE 0.2.0"),
            (reply("200 OK", r#"{"name":"hardkas-ide-server","port":7421}"#), "older HardKas IDE"),
            (reply("200 OK", r#"{"name":"something-else","version":"0.3.0"}"#), "not a HardKas IDE"),
            (reply("200 OK", "<html>hello</html>"), "not answer JSON"),
            (reply("404 Not Found", "{}"), "404"),
            (b"SSH-2.0-OpenSSH_9.6\r\n".to_vec(), "not answer HTTP"),
            (Vec::new(), "not answer HTTP"),
            (
                b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{}\r\n0\r\n\r\n".to_vec(),
                "unexpected format",
            ),
        ];
        for (raw, why) in cases {
            let err = identify(&raw, "0.3.0").expect_err(why);
            assert!(err.contains(why), "{err} / {why}");
        }
    }

    #[test]
    fn the_port_message_names_the_port_and_the_reason() {
        let m = port_taken_message("it is not a HardKas IDE server");
        assert!(m.starts_with("Port 7421 is used by another program (it is not a HardKas IDE server)"), "{m}");
    }

    #[test]
    fn the_ide_its_plugins_and_the_splash_stay_in_the_window() {
        for s in [
            "http://127.0.0.1:7421/",
            "http://127.0.0.1:7421/?detachView=covenant",
            "http://localhost:7421/plugins/x/index.html",
            "http://[::1]:7421/",
            "tauri://localhost/index.html",
            "http://tauri.localhost/index.html",
            "about:blank",
        ] {
            assert!(stays_in_app(&u(s)), "{s}");
        }
        // Vite's dev server is the IDE only in development (`tauri dev`).
        assert!(stays_in_app_with(&u("http://localhost:5173/"), true));
    }

    #[test]
    fn the_agent_window_and_the_ide_split_the_screen_in_halves() {
        let agent = Url::parse("http://127.0.0.1:7421/?detachTab=t1&detachView=assistant&detachTitle=Assistant").unwrap();
        let lineage = Url::parse("http://127.0.0.1:7421/?detachView=lineage").unwrap();
        assert!(is_agent_window(&agent));
        assert!(!is_agent_window(&lineage));

        // A second monitor to the right, with a taskbar of 48 px; an odd width leaves the extra pixel to the agent.
        let (ide, agent) = halves(Rect { x: 1920, y: 0, w: 2561, h: 1392 });
        assert_eq!(ide, Rect { x: 1920, y: 0, w: 1280, h: 1392 });
        assert_eq!(agent, Rect { x: 3200, y: 0, w: 1281, h: 1392 });

        // Windows 11, as measured: 8 px each side (1 visible + 7 invisible), 39 px more height (32 on top, 8 at the bottom).
        // The visible window must end up exactly at `agent`: outer x 7 px to the left, visible = inner + 2 wide,
        // and visible height = inner + 39 - 7.
        let r = framed(agent, (1297, 1400), (1281, 1361));
        if cfg!(windows) {
            assert_eq!(r, Rect { x: 3193, y: 0, w: 1279, h: 1392 - 32 });
        }
        // The undecorated IDE window: no frame to make up for.
        assert_eq!(framed(ide, (800, 600), (800, 600)), ide);
    }

    #[test]
    fn a_dapp_dev_server_on_another_localhost_port_opens_in_the_browser() {
        // An installed app keeps only the IDE itself (port 7421): the project's dApp needs a real browser and wallet.
        for s in ["http://localhost:5173/", "http://127.0.0.1:3000/", "http://localhost:8080/app", "http://localhost/"] {
            assert!(!stays_in_app_with(&u(s), false), "{s}");
            assert!(opens_in_browser(&u(s)), "{s}");
        }
        assert!(stays_in_app_with(&u("http://127.0.0.1:7421/?detachView=covenant"), false));
        // `tauri dev` loads the Vite dev UI on 5173.
        assert!(stays_in_app_with(&u("http://localhost:5173/"), true));
    }

    #[test]
    fn web_links_go_to_the_system_browser() {
        for s in [
            "https://github.com/KasLabDevs/HardKasIDE/releases/download/v0.3.0/HardKas.IDE_0.3.0_x64-setup.exe",
            "https://github.com/KasLabDevs/HardKasIDE/releases/tag/v0.3.0",
            "https://docs.kaspa.org/llms.txt",
            "http://example.com/a?b=1&c=2",
            "https://localhost.evil.example/",
            "https://127.0.0.1.evil.example/",
            "mailto:dev@example.com",
        ] {
            assert!(!stays_in_app(&u(s)), "{s}");
            assert!(opens_in_browser(&u(s)), "{s}");
        }
    }

    #[test]
    fn other_schemes_neither_load_nor_open() {
        for s in ["file:///C:/Windows/System32/calc.exe", "ms-settings:privacy", "javascript:alert(1)", "vscode://file/x"] {
            assert!(!stays_in_app(&u(s)), "{s}");
            assert!(!opens_in_browser(&u(s)), "{s}");
        }
    }
}
