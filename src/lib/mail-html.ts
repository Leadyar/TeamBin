/**
 * Turns the HTML of an email into a standalone document for a sandboxed iframe.
 *
 * The sender's own `<style>` blocks and inline styles are kept, so mail looks the way
 * it was designed. Anything that could run code, submit data or load from the network
 * is removed: remote images are stripped (they track opens), and `cid:` images are
 * marked so the reader can fill them in from the message's inline attachments.
 */

/** Elements dropped with everything inside them. */
const DROP = [
  "script",
  "noscript",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "meta",
  "base",
  "link",
  "title",
  "template",
  "portal",
  "input",
  "textarea",
  "select",
  "button",
  "audio",
  "video",
  "source",
  "track",
];

/** Elements replaced by their children. */
const UNWRAP = ["form", "fieldset"];

/** Attributes that only ever point at the network. */
const DROP_ATTRIBUTES = new Set(["srcset", "action", "formaction", "ping", "poster", "background", "lowsrc", "dynsrc"]);

/** Attributes allowed on `<body>`, copied to the rebuilt document. */
const BODY_ATTRIBUTES = new Set(["style", "class", "bgcolor", "text", "link", "vlink", "alink", "dir", "lang"]);

/** Image `src` values that are safe to show as they are. */
const SAFE_IMAGE = /^data:image\/(png|gif|jpe?g|webp|bmp);/i;
const SAFE_LINK = /^(https?:|mailto:|#)/i;

/** Font stack of the app, without the web fonts the iframe cannot load. */
const FONT_STACK = `-apple-system, BlinkMacSystemFont, "Segoe UI", Tahoma, Roboto, "Vazirmatn", "IRANSans", sans-serif`;

/**
 * Base look of an email, placed before the sender's styles so theirs win.
 * Mail is designed for a light page, so it stays light in the dark theme too.
 */
const BASE_STYLE = `
:root { color-scheme: light; }
html, body { margin: 0; padding: 0; }
body {
  padding: 4px 2px 12px;
  background: transparent;
  color: CanvasText;
  font: 14px/1.6 ${FONT_STACK};
  overflow-wrap: anywhere;
  word-break: normal;
}
img { max-width: 100%; height: auto; }
img[data-mail-cid]:not([src]) { display: inline-block; min-width: 1px; min-height: 1px; }
pre { white-space: pre-wrap; }
[data-mail-blocked-image] {
  display: inline-block;
  padding: 2px 8px;
  border: 1px dashed color-mix(in srgb, CanvasText 25%, transparent);
  border-radius: 4px;
  color: color-mix(in srgb, CanvasText 60%, transparent);
  font-size: 12px;
}
blockquote { margin-inline: 0.5em 0; padding-inline-start: 0.75em; border-inline-start: 3px solid color-mix(in srgb, CanvasText 15%, transparent); }
a { color: LinkText; }
`;

/** Network access inside the iframe: none, except data images and inline styles. */
const FRAME_POLICY = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:";

export type SanitizedMail = {
  /** Complete document for `<iframe srcdoc>`. */
  document: string;
  /** Content ids referenced as `cid:` images, lower-cased. */
  inlineImageIds: string[];
  /** Remote images that were removed. */
  remoteImages: number;
};

export function sanitizeMailHtml(html: string, parser: DOMParser = new DOMParser()): SanitizedMail {
  const doc = parser.parseFromString(html, "text/html");
  const inlineImageIds = new Set<string>();
  let remoteImages = 0;

  for (const element of Array.from(doc.querySelectorAll(DROP.join(",")))) element.remove();
  for (const element of Array.from(doc.querySelectorAll(UNWRAP.join(",")))) {
    element.replaceWith(...Array.from(element.childNodes));
  }
  // Comments can hide Outlook conditionals; they are never shown anyway.
  removeComments(doc);

  for (const element of Array.from(doc.querySelectorAll("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      if (name.startsWith("on") || DROP_ATTRIBUTES.has(name)) {
        element.removeAttribute(attribute.name);
      } else if ((name === "href" || name === "xlink:href") && !SAFE_LINK.test(value)) {
        element.removeAttribute(attribute.name);
      } else if (name === "style" && /url\s*\(|expression\s*\(|behavior\s*:/i.test(value)) {
        element.setAttribute("style", stripStyleUrls(value));
      }
    }
    if (element.tagName.toLowerCase() === "img") {
      const src = (element.getAttribute("src") ?? "").trim();
      if (/^cid:/i.test(src)) {
        const id = normalizeContentId(src.slice(4));
        inlineImageIds.add(id);
        element.setAttribute("data-mail-cid", id);
        element.removeAttribute("src");
      } else if (!SAFE_IMAGE.test(src)) {
        if (src) remoteImages += 1;
        // Tracking pixels and spacers leave no gap; real images leave their alt text.
        const alt = (element.getAttribute("alt") ?? "").trim();
        if (alt) {
          const placeholder = doc.createElement("span");
          placeholder.setAttribute("data-mail-blocked-image", "");
          placeholder.textContent = alt;
          element.replaceWith(placeholder);
        } else {
          element.remove();
        }
      }
    }
    if (element.tagName.toLowerCase() === "a" && element.hasAttribute("href")) {
      element.setAttribute("rel", "noopener noreferrer");
    }
  }

  const styles = Array.from(doc.querySelectorAll("style"))
    .map((style) => `<style>${stripStyleUrls(style.textContent ?? "")}</style>`)
    .join("\n");
  for (const style of Array.from(doc.body.querySelectorAll("style"))) style.remove();

  const bodyAttributes = Array.from(doc.body.attributes)
    .filter((attribute) => BODY_ATTRIBUTES.has(attribute.name.toLowerCase()))
    .map((attribute) => ` ${attribute.name}="${escapeAttribute(attribute.value)}"`)
    .join("");
  // Persian mail without its own direction still reads right to left.
  const direction = doc.body.hasAttribute("dir") ? "" : ' dir="auto"';

  const document = [
    "<!doctype html>",
    "<html><head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}">`,
    `<style>${BASE_STYLE}</style>`,
    styles,
    `</head><body${bodyAttributes}${direction}>`,
    doc.body.innerHTML,
    "</body></html>",
  ].join("\n");

  return { document, inlineImageIds: Array.from(inlineImageIds), remoteImages };
}

/** `<Logo@Mail>` and `logo@mail` name the same inline image. */
export function normalizeContentId(raw: string): string {
  let id = raw.trim();
  try {
    id = decodeURIComponent(id);
  } catch {
    // Keep the raw value when it is not URL-encoded.
  }
  return id.replace(/^<|>$/g, "").trim().toLowerCase();
}

/** Remote `url(...)` and old IE script hooks in CSS; data URLs stay. */
function stripStyleUrls(css: string): string {
  return css
    .replace(/@import[^;]*;?/gi, "")
    .replace(/url\s*\(\s*(['"]?)(?!data:image\/)[^)]*\1\s*\)/gi, "none")
    .replace(/expression\s*\([^)]*\)/gi, "none")
    .replace(/behavior\s*:[^;"]*/gi, "");
}

function removeComments(doc: Document) {
  const walker = doc.createTreeWalker(doc, 128 /* NodeFilter.SHOW_COMMENT */);
  const comments: Node[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  for (const comment of comments) comment.parentNode?.removeChild(comment);
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** Image types the reader previews as thumbnails. */
export function isPreviewableImage(name: string, contentType: string | null): boolean {
  if (contentType && /^image\/(png|gif|jpe?g|webp|bmp)$/i.test(contentType.split(";")[0].trim())) return true;
  return /\.(png|gif|jpe?g|webp|bmp)$/i.test(name);
}

/** Short type label for a file card, from its extension. */
export function attachmentKind(name: string): string {
  const match = /\.([a-z0-9]{1,5})$/i.exec(name.trim());
  return match ? match[1].toUpperCase() : "FILE";
}
