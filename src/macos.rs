// Read-only Accessibility adapter. No keyboard, screen capture, or AXPress.
use super::{AppItem, Scan};
use core_foundation_sys::{array::*, base::*, string::*};
use objc2_app_kit::{NSApplicationActivationPolicy, NSWorkspace};
use std::{
    ffi::{c_void, CStr, CString},
    ptr,
    time::{Duration, Instant},
};
type Ref = *const c_void;
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> bool;
    fn AXUIElementCreateApplication(pid: i32) -> Ref;
    fn AXUIElementCopyAttributeValue(el: Ref, name: CFStringRef, out: *mut Ref) -> i32;
    fn AXUIElementSetMessagingTimeout(el: Ref, t: f32) -> i32;
    fn AXValueGetValue(value: Ref, kind: u32, dest: *mut c_void) -> bool;
    fn AXValueGetTypeID() -> CFTypeID;
}
struct Owned(Ref);
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) }
    }
}
unsafe fn attr(el: Ref, key: &str) -> Option<Owned> {
    let name = CString::new(key).ok()?;
    let string = CFStringCreateWithCString(ptr::null(), name.as_ptr(), kCFStringEncodingUTF8);
    if string.is_null() {
        return None;
    }
    let mut val = ptr::null();
    let status = AXUIElementCopyAttributeValue(el, string, &mut val);
    CFRelease(string as _);
    if status == 0 && !val.is_null() {
        Some(Owned(val))
    } else {
        None
    }
}
unsafe fn label(el: Ref, key: &str) -> Option<String> {
    let value = attr(el, key)?;
    if CFGetTypeID(value.0) != CFStringGetTypeID() {
        return None;
    }
    let mut s = [0i8; 512];
    if CFStringGetCString(value.0 as _, s.as_mut_ptr(), 512, kCFStringEncodingUTF8) == 0 {
        return None;
    }
    Some(
        CStr::from_ptr(s.as_ptr())
            .to_string_lossy()
            .trim()
            .to_lowercase(),
    )
}
unsafe fn pair(el: Ref, key: &str, kind: u32) -> Option<[f64; 2]> {
    let value = attr(el, key)?;
    let mut pair = [0f64; 2];
    if CFGetTypeID(value.0) == AXValueGetTypeID()
        && AXValueGetValue(value.0, kind, pair.as_mut_ptr() as _)
        && pair.iter().all(|x| x.is_finite())
    {
        Some(pair)
    } else {
        None
    }
}
pub fn trusted() -> bool {
    unsafe { AXIsProcessTrusted() }
}
pub fn apps() -> Vec<AppItem> {
    objc2::rc::autoreleasepool(|_| {
        let apps = NSWorkspace::sharedWorkspace().runningApplications();
        let mut list = vec![];
        for i in 0..apps.count() {
            let a = apps.objectAtIndex(i);
            let pid = a.processIdentifier();
            if pid > 0
                && pid != std::process::id() as i32
                && a.activationPolicy() == NSApplicationActivationPolicy::Regular
            {
                if let Some(name) = a.localizedName() {
                    let bundle = a
                        .bundleIdentifier()
                        .map(|s| s.to_string().to_lowercase())
                        .unwrap_or_default();
                    if bundle == "app.hostess.coach" || name.to_string() == "Хостес" {
                        continue;
                    }
                    let browser = [
                        "company.thebrowser.dia",
                        "company.thebrowser.browser",
                        "com.google.chrome",
                        "com.apple.safari",
                        "org.mozilla.firefox",
                        "org.chromium.chromium",
                        "com.brave.browser",
                        "com.microsoft.edgemac",
                        "com.vivaldi.vivaldi",
                        "com.operasoftware.opera",
                        "com.yandex.browser",
                        "app.zen-browser.zen",
                        "com.duckduckgo.macos.browser",
                        "com.kagi.kagimacOS",
                    ]
                    .iter()
                    .any(|s| bundle == s.to_lowercase() || bundle.starts_with(&format!("{s}.")));
                    list.push(AppItem {
                        browser,
                        pid,
                        name: name.to_string(),
                    })
                }
            }
        }
        list.sort_by_key(|a| a.name.to_lowercase());
        list
    })
}
fn active(pid: i32) -> bool {
    objc2::rc::autoreleasepool(|_| {
        NSWorkspace::sharedWorkspace()
            .frontmostApplication()
            .is_some_and(|a| a.processIdentifier() == pid)
    })
}
struct Search<'a> {
    names: &'a [String],
    check: &'a str,
    start: Instant,
    visited: u16,
    matches: Vec<[f64; 4]>,
    found: usize,
    cut: bool,
}
impl Search<'_> {
    fn result(mut self) -> Scan {
        let rect = if self.matches.len() == 1 && !self.cut {
            self.matches.pop()
        } else {
            None
        };
        Scan {
            state: if self.cut {
                "partial"
            } else if rect.is_some() {
                "found"
            } else {
                "absent"
            },
            rect,
            check: !self.cut && self.found == 1,
        }
    }

    unsafe fn walk(&mut self, el: Ref, depth: u8) {
        if self.visited >= 480 || self.start.elapsed() > Duration::from_millis(380) {
            self.cut = true;
            return;
        }
        self.visited += 1;
        let role = label(el, "AXRole").unwrap_or_default();
        if !matches!(
            role.as_str(),
            "axsecuretextfield" | "axtextarea" | "axwebarea" | "axstatictext"
        ) {
            let names = [label(el, "AXTitle"), label(el, "AXDescription")];
            let mut target = false;
            let mut result = false;
            for v in names.iter().flatten().filter(|x| !x.is_empty()) {
                if self.names.contains(v) {
                    target = true
                }
                if self.check == v {
                    result = true
                }
            }
            if target || result {
                if let (Some([x, y]), Some([w, h])) =
                    (pair(el, "AXPosition", 1), pair(el, "AXSize", 2))
                {
                    if w >= 3. && h >= 3. && w < 2400. && h < 1300. {
                        if target {
                            self.matches.push([x, y, w, h])
                        }
                        if result {
                            self.found += 1
                        }
                    }
                }
            }
        }
        if depth >= 15
            || matches!(
                role.as_str(),
                "axsecuretextfield" | "axtextarea" | "axtextfield" | "axwebarea" | "axstatictext"
            )
        {
            return;
        }
        if let Some(children) = attr(el, "AXChildren") {
            let arr = children.0 as CFArrayRef;
            if CFGetTypeID(children.0) != CFArrayGetTypeID() {
                return;
            }
            for i in 0..CFArrayGetCount(arr) {
                let child = CFArrayGetValueAtIndex(arr, i);
                if !child.is_null() {
                    self.walk(child, depth + 1)
                }
                if self.cut {
                    break;
                }
            }
        }
    }
}
pub fn scan(pid: i32, names: Vec<String>, check: String) -> Scan {
    if !trusted() {
        return Scan::reason("permission");
    }
    if pid <= 0 || !active(pid) {
        return Scan::reason("inactive");
    }
    let labels: Vec<_> = names
        .iter()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    let check = check.trim().to_lowercase();
    let mut s = Search {
        names: &labels,
        check: &check,
        start: Instant::now(),
        visited: 0,
        matches: vec![],
        found: 0,
        cut: false,
    };
    unsafe {
        let root = AXUIElementCreateApplication(pid);
        if root.is_null() {
            return Scan::reason("absent");
        }
        let app = Owned(root);
        AXUIElementSetMessagingTimeout(app.0, 0.08);
        let Some(window) = attr(app.0, "AXFocusedWindow") else {
            return Scan::reason("absent");
        };
        s.walk(window.0, 0);
    }
    if !active(pid) {
        return Scan::reason("inactive");
    }
    s.result()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn highlight_and_automatic_progress_require_unique_complete_matches() {
        for (targets, found, cut, state, check) in [
            (1, 1, false, "found", true),
            (1, 2, false, "found", false),
            (1, 0, false, "found", false),
            (0, 1, false, "absent", true),
            (2, 0, false, "absent", false),
            (1, 1, true, "partial", false),
        ] {
            let result = Search {
                names: &[],
                check: "settings",
                start: Instant::now(),
                visited: 0,
                matches: vec![[5., 10., 20., 30.]; targets],
                found,
                cut,
            }
            .result();
            assert_eq!(result.state, state);
            assert_eq!(result.rect.is_some(), state == "found");
            assert_eq!(result.check, check);
        }
    }
}
