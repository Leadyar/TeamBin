use crate::infrastructure::pdf_report::{one_on_one_pdf, post_mortem_pages, post_mortem_pdf};

fn render(name: &str, json: &str) -> Vec<u8> {
    let payload: serde_json::Value = serde_json::from_str(json).expect("fixture");
    let pdf = one_on_one_pdf(&payload).expect("pdf");
    assert!(pdf.starts_with(b"%PDF"));
    // Set PDF_OUT to a folder to look at the result.
    if let Ok(dir) = std::env::var("PDF_OUT") {
        std::fs::write(format!("{dir}/{name}.pdf"), &pdf).unwrap();
    }
    pdf
}

#[test]
fn renders_the_one_on_one_slides_in_persian_and_english() {
    render("fa", include_str!("fixtures/one_on_one_pdf_fa.json"));
    render("en", include_str!("fixtures/one_on_one_pdf_en.json"));
}

#[test]
fn renders_without_scores_or_timing() {
    let mut payload: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/one_on_one_pdf_en.json")).unwrap();
    payload["scores"] = serde_json::Value::Null;
    payload["timing"] = serde_json::Value::Null;
    payload["actions"]["agreed"] = serde_json::json!([]);
    payload["actions"]["carried"] = serde_json::json!([]);
    render("empty", &payload.to_string());
}

fn render_post_mortem(name: &str, json: &str) {
    let payload: serde_json::Value = serde_json::from_str(json).expect("fixture");
    let pdf = post_mortem_pdf(&payload, Vec::new()).expect("pdf");
    assert!(pdf.starts_with(b"%PDF"));
    if let Ok(dir) = std::env::var("PDF_OUT") {
        std::fs::write(format!("{dir}/pm-{name}.pdf"), &pdf).unwrap();
    }
}

#[test]
fn renders_the_post_mortem_minutes_in_persian_and_english() {
    render_post_mortem("fa", include_str!("fixtures/post_mortem_pdf_fa.json"));
    render_post_mortem("en", include_str!("fixtures/post_mortem_pdf_en.json"));
    render_post_mortem(
        "fa-long",
        include_str!("fixtures/post_mortem_pdf_fa_long.json"),
    );
    render_post_mortem(
        "en-long",
        include_str!("fixtures/post_mortem_pdf_en_long.json"),
    );
}

#[test]
fn renders_an_empty_post_mortem() {
    let mut payload: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/post_mortem_pdf_en.json")).unwrap();
    payload["cover"]["severity"] = serde_json::Value::Null;
    payload["cover"]["meta"] = serde_json::json!([]);
    for group in payload["groups"].as_array_mut().unwrap() {
        for entry in group["entries"].as_array_mut().unwrap() {
            entry["lines"] = serde_json::json!([]);
        }
    }
    payload["timeline"]["rows"] = serde_json::json!([]);
    payload["documents"]["rows"] = serde_json::json!([]);
    payload["actions"]["rows"] = serde_json::json!([]);
    payload["notes"] = serde_json::Value::Null;
    render_post_mortem("empty", &payload.to_string());
}

#[test]
fn renders_post_mortem_screenshots() {
    let mut payload: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/post_mortem_pdf_en.json")).unwrap();
    payload["screenshots"] = serde_json::json!({
        "title": "Screenshots",
        "items": [
            { "path": "/img/0", "caption": "Error rate during the outage" },
            { "path": "/img/1", "caption": "" }
        ]
    });
    let wide = include_bytes!("fixtures/screenshot_wide.png").to_vec();
    let tall = include_bytes!("fixtures/screenshot_tall.png").to_vec();
    let pdf = post_mortem_pdf(&payload, vec![wide, tall]).expect("pdf");
    assert!(pdf.starts_with(b"%PDF"));
    if let Ok(dir) = std::env::var("PDF_OUT") {
        std::fs::write(format!("{dir}/pm-shots.pdf"), &pdf).unwrap();
    }
}

#[test]
fn previews_every_post_mortem_page_as_a_png() {
    let payload: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/post_mortem_pdf_fa_long.json")).unwrap();
    let pages = post_mortem_pages(&payload, Vec::new()).expect("pages");
    // Long minutes with a 30-row timeline flow onto several pages.
    assert!(pages.len() >= 3, "{} pages", pages.len());
    for page in &pages {
        assert!(page.starts_with(b"\x89PNG"));
    }
    if let Ok(dir) = std::env::var("PDF_OUT") {
        std::fs::write(format!("{dir}/pm-preview-1.png"), &pages[0]).unwrap();
    }
}

#[test]
fn renders_library_images_and_video_notes_in_documentation() {
    let mut payload: serde_json::Value =
        serde_json::from_str(include_str!("fixtures/post_mortem_pdf_fa.json")).unwrap();
    payload["documents"]["rows"] = serde_json::json!([
        { "title": "IMG_4980", "url": "", "note": "از مستندات", "documentId": "d1", "image": "/img/0" },
        { "title": "IMG_4991", "url": "", "note": "ویدیو، در PDF قابل نمایش نیست", "documentId": "d2" }
    ]);
    let wide = include_bytes!("fixtures/screenshot_wide.png").to_vec();
    let pdf = post_mortem_pdf(&payload, vec![wide]).expect("pdf");
    assert!(pdf.starts_with(b"%PDF"));
    if let Ok(dir) = std::env::var("PDF_OUT") {
        std::fs::write(format!("{dir}/pm-docs.pdf"), &pdf).unwrap();
    }
}
