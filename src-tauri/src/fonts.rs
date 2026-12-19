#[tauri::command]
pub async fn list_font_families() -> crate::AppResult<Vec<String>> {
    crate::blocking(|| Ok(installed_families())).await
}

#[cfg(not(windows))]
fn installed_families() -> Vec<String> {
    Vec::new()
}

#[cfg(windows)]
fn installed_families() -> Vec<String> {
    use std::ptr::null_mut;
    use windows_sys::Win32::Graphics::Gdi::{
        EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, LOGFONTW, TEXTMETRICW,
    };

    unsafe extern "system" fn collect(
        font: *const LOGFONTW,
        _: *const TEXTMETRICW,
        _: u32,
        context: isize,
    ) -> i32 {
        // GDI supplies a LOGFONTW for this call and returns our exclusive collection pointer.
        let names = unsafe { &mut *(context as *mut Vec<String>) };
        let face = unsafe { &(*font).lfFaceName };
        if let Some(name) = family_name(face) {
            names.push(name);
        }
        1
    }

    let query = LOGFONTW {
        lfCharSet: DEFAULT_CHARSET,
        ..Default::default()
    };
    let mut names = Vec::new();
    // Enumeration is synchronous. The collection outlives every callback and the
    // screen DC is released on the same thread that acquired it.
    unsafe {
        let dc = GetDC(null_mut());
        if !dc.is_null() {
            EnumFontFamiliesExW(dc, &query, Some(collect), &mut names as *mut _ as isize, 0);
            ReleaseDC(null_mut(), dc);
        }
    }
    names.sort_unstable();
    names.dedup();
    names
}

#[cfg(any(windows, test))]
fn family_name(face: &[u16]) -> Option<String> {
    let end = face
        .iter()
        .position(|&unit| unit == 0)
        .unwrap_or(face.len());
    let name = String::from_utf16(&face[..end]).ok()?;
    let name = name.trim();
    (!name.is_empty() && !name.starts_with('@')).then(|| name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::family_name;

    #[cfg(windows)]
    #[test]
    fn windows_enumeration_returns_distinct_selectable_families() {
        let names = super::installed_families();
        assert!(!names.is_empty());
        assert!(names.windows(2).all(|pair| pair[0] < pair[1]));
        assert!(names
            .iter()
            .all(|name| !name.is_empty() && !name.starts_with('@')));
    }

    #[test]
    fn reads_family_names_without_vertical_aliases_or_unused_buffer_contents() {
        let decode = |name: &str| family_name(&name.encode_utf16().collect::<Vec<_>>());
        let family = "\u{793a}\u{4f8b} Mono";
        assert_eq!(decode(&format!("{family}\0tail")).as_deref(), Some(family));
        assert_eq!(decode(&format!("@{family}")), None);
        assert_eq!(decode("\0tail"), None);
        assert_eq!(family_name(&[0xd800]), None);
    }
}
