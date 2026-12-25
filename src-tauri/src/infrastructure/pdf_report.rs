//! Renders report PDFs with an embedded Typst engine.
//!
//! The frontend builds every string (already translated, with the right
//! digits) and every number; this module only lays them out. The payload goes
//! to the template as JSON through `sys.inputs.data`.

use std::sync::OnceLock;

use typst::foundations::{Dict, IntoValue};
use typst_as_lib::TypstEngine;
use typst_layout::PagedDocument;

static ONE_ON_ONE_TEMPLATE: &str = include_str!("../../assets/one_on_one_report.typ");
static POST_MORTEM_TEMPLATE: &str = include_str!("../../assets/post_mortem_report.typ");

static FONTS: [&[u8]; 6] = [
    include_bytes!("../../assets/pdf-fonts/vazirmatn-400.ttf"),
    include_bytes!("../../assets/pdf-fonts/vazirmatn-600.ttf"),
    include_bytes!("../../assets/pdf-fonts/vazirmatn-800.ttf"),
    include_bytes!("../../assets/pdf-fonts/jakarta-400.ttf"),
    include_bytes!("../../assets/pdf-fonts/jakarta-600.ttf"),
    include_bytes!("../../assets/pdf-fonts/jakarta-800.ttf"),
];

type Engine = TypstEngine<typst_as_lib::TypstTemplateMainFile>;

fn build(template: &'static str) -> Engine {
    TypstEngine::builder()
        .main_file(template)
        .fonts(FONTS)
        .build()
}

fn compile(engine: &Engine, payload: &serde_json::Value) -> Result<PagedDocument, String> {
    let mut inputs = Dict::new();
    inputs.insert("data".into(), payload.to_string().into_value());
    engine
        .compile_with_input(inputs)
        .output
        .map_err(|error| format!("{error:?}"))
}

fn pdf_bytes(doc: &PagedDocument) -> Result<Vec<u8>, String> {
    typst_pdf::pdf(doc, &Default::default()).map_err(|errors| format!("{errors:?}"))
}

fn render(engine: &Engine, payload: &serde_json::Value) -> Result<Vec<u8>, String> {
    pdf_bytes(&compile(engine, payload)?)
}

/// Lays out a 1:1 report as slides and returns the PDF bytes.
pub fn one_on_one_pdf(payload: &serde_json::Value) -> Result<Vec<u8>, String> {
    static ENGINE: OnceLock<Engine> = OnceLock::new();
    render(ENGINE.get_or_init(|| build(ONE_ON_ONE_TEMPLATE)), payload)
}

/// Lays out post-mortem minutes as an A4 document. `images` are the
/// screenshots in order; the payload refers to image `i` as the file
/// `/img/i`, which the template reads as bytes.
fn post_mortem_document(
    payload: &serde_json::Value,
    images: Vec<Vec<u8>>,
) -> Result<PagedDocument, String> {
    static ENGINE: OnceLock<Engine> = OnceLock::new();
    if images.is_empty() {
        return compile(ENGINE.get_or_init(|| build(POST_MORTEM_TEMPLATE)), payload);
    }
    let names: Vec<String> = (0..images.len())
        .map(|index| format!("img/{index}"))
        .collect();
    let files: Vec<(&str, Vec<u8>)> = names.iter().map(String::as_str).zip(images).collect();
    let engine = TypstEngine::builder()
        .main_file(POST_MORTEM_TEMPLATE)
        .fonts(FONTS)
        .with_static_file_resolver(files)
        .build();
    compile(&engine, payload)
}

/// The post-mortem minutes as PDF bytes.
pub fn post_mortem_pdf(
    payload: &serde_json::Value,
    images: Vec<Vec<u8>>,
) -> Result<Vec<u8>, String> {
    pdf_bytes(&post_mortem_document(payload, images)?)
}

/// The post-mortem minutes as one PNG per page, for an on-screen preview
/// that also prints; `pixel_per_pt` 2 is sharp on retina screens and paper.
pub fn post_mortem_pages(
    payload: &serde_json::Value,
    images: Vec<Vec<u8>>,
) -> Result<Vec<Vec<u8>>, String> {
    let doc = post_mortem_document(payload, images)?;
    let options = typst_render::RenderOptions {
        pixel_per_pt: typst::utils::Scalar::new(2.0),
        ..Default::default()
    };
    doc.pages()
        .iter()
        .map(|page| {
            typst_render::render(page, &options)
                .encode_png()
                .map_err(|error| error.to_string())
        })
        .collect()
}
