// Post-mortem minutes as an A4 document. Every string arrives translated and
// formatted in `sys.inputs.data` (see src/lib/postMortemPdf.ts); this file
// only lays out. Blocks may break across pages: minutes are long free text.

#let data = json(bytes(sys.inputs.data))
#let rtl-doc = data.dir == "rtl"

// Palette
#let ink = rgb("#16132d")
#let muted = rgb("#6c6889")
#let line-color = rgb("#e6e3f1")
#let soft = rgb("#f6f5fc")
#let accent = rgb("#6d4aff")
#let accent-deep = rgb("#4b2fd1")
#let accent-soft = rgb("#ddd4ff")
#let good = rgb("#12a87a")
#let good-soft = rgb("#dcf5ec")

#let severity-colors = (
  critical: (rgb("#c62828"), rgb("#fde4e4")),
  high: (rgb("#d9480f"), rgb("#ffe8d9")),
  medium: (rgb("#b7791f"), rgb("#fff2d9")),
  low: (rgb("#4b5563"), rgb("#eceff3")),
)

#let fonts = if rtl-doc { ("Vazirmatn", "Plus Jakarta Sans") } else { ("Plus Jakarta Sans", "Vazirmatn") }

#set document(title: data.cover.kicker + " — " + data.cover.title)
#set text(font: fonts, lang: data.lang, dir: if rtl-doc { rtl } else { ltr }, size: 10.5pt, fill: ink)
#set par(leading: 0.7em, justify: false)

#set page(
  paper: "a4",
  margin: (x: 1.8cm, top: 1.6cm, bottom: 1.8cm),
  footer: context {
    line(length: 100%, stroke: 0.5pt + line-color)
    v(-0.15cm)
    set text(size: 8pt, fill: muted)
    grid(
      columns: (1fr, auto),
      align(start, data.footer),
      align(end, counter(page).display(data.numbering)),
    )
  },
)

// ---------------------------------------------------------------- helpers

#let pill(body, fill: accent-soft, color: accent-deep) = box(
  fill: fill,
  radius: 1cm,
  inset: (x: 0.25cm, y: 0.1cm),
  text(size: 8.5pt, weight: 600, fill: color, body),
)

#let heading-bar(title) = {
  v(0.5cm)
  block(breakable: false, sticky: true, below: 0.3cm, grid(
    columns: (auto, 1fr),
    column-gutter: 0.3cm,
    align: horizon,
    box(width: 0.16cm, height: 0.62cm, radius: 0.08cm, fill: gradient.linear(accent, accent-deep, angle: 90deg)),
    text(size: 14pt, weight: 800, title),
  ))
}

#let paragraphs(lines) = {
  if lines.len() == 0 {
    text(fill: muted, style: "italic", data.emptyText)
  } else {
    let bullets = ()
    for line in lines {
      if line.bullet {
        bullets.push(line.text)
      } else {
        if bullets.len() > 0 {
          list(..bullets.map(item => [#item]))
          bullets = ()
        }
        par(line.text)
      }
    }
    if bullets.len() > 0 { list(..bullets.map(item => [#item])) }
  }
}

#let entry(label, lines) = block(width: 100%, below: 0.45cm, {
  block(below: 0.15cm, sticky: true, text(size: 10pt, weight: 700, fill: accent-deep, label))
  paragraphs(lines)
})

// ------------------------------------------------------------------ cover

#block(
  width: 100%,
  radius: 0.35cm,
  inset: (x: 0.7cm, y: 0.6cm),
  fill: gradient.linear(accent-deep, accent, angle: 0deg),
  {
    set text(fill: white)
    text(size: 9pt, weight: 600, tracking: 0.04em, data.cover.kicker)
    v(0.1cm)
    text(size: 21pt, weight: 800, data.cover.title)
    v(0.25cm)
    pill(data.cover.status, fill: white.transparentize(80%), color: white)
    if data.cover.severity != none {
      h(0.2cm)
      let colors = severity-colors.at(data.cover.severity.level)
      pill(data.cover.severity.label, fill: colors.at(1), color: colors.at(0))
    }
  },
)

#v(0.35cm)

#grid(
  columns: (auto, 1fr),
  column-gutter: 0.5cm,
  row-gutter: 0.22cm,
  ..data.cover.meta.map(row => (text(fill: muted, row.label), text(weight: 600, row.value))).flatten(),
)

#v(0.35cm)

#grid(
  columns: (1fr,) * data.cover.stats.len(),
  column-gutter: 0.3cm,
  ..data.cover.stats.map(stat => block(
    width: 100%,
    fill: soft,
    radius: 0.25cm,
    inset: (x: 0.35cm, y: 0.3cm),
    {
      text(size: 14pt, weight: 800, fill: accent-deep, stat.value)
      linebreak()
      text(size: 8.5pt, fill: muted, stat.label)
    },
  )),
)

#v(0.3cm)
#block(
  width: 100%,
  inset: (x: 0.35cm, y: 0.2cm),
  stroke: (left: none, right: none, top: none, bottom: none),
  fill: soft,
  radius: 0.2cm,
  text(size: 8.5pt, fill: muted, style: "italic", data.cover.blameless),
)

// --------------------------------------------------------------- sections

#let timeline-block = {
  heading-bar(data.timeline.title)
  if data.timeline.rows.len() == 0 {
    text(fill: muted, style: "italic", data.emptyText)
  } else {
    grid(
      columns: (4.4cm, 0.5cm, 1fr),
      row-gutter: 0.28cm,
      ..data.timeline.rows.map(row => (
        text(size: 9pt, weight: 600, fill: muted, row.at),
        align(center + horizon, circle(radius: 0.08cm, fill: accent)),
        row.text,
      )).flatten(),
    )
  }
}

#for (index, group) in data.groups.enumerate() {
  heading-bar(group.title)
  for item in group.entries { entry(item.label, item.lines) }
  if index == data.timelineAfter { timeline-block }
}

// Screenshots: as wide as the text, but never taller than most of a page.
#let shot(bytes) = context {
  let natural = measure(image(bytes))
  let full = 17.4cm
  let max-h = 16cm
  let w = if natural.width > 0pt and natural.height / natural.width * full > max-h {
    max-h * (natural.width / natural.height)
  } else { full }
  align(center, block(radius: 0.2cm, clip: true, stroke: 0.5pt + line-color, image(bytes, width: w)))
}

#heading-bar(data.documents.title)
#if data.documents.rows.len() == 0 {
  text(fill: muted, style: "italic", data.emptyText)
} else {
  for row in data.documents.rows {
    let image = row.at("image", default: none)
    let note = row.at("note", default: "")
    // A title stays on the same page as its image.
    block(breakable: image == none, below: if image == none { 0.22cm } else { 0.5cm }, {
      text(weight: 600, row.title)
      if row.url != "" {
        linebreak()
        text(size: 8.5pt, fill: accent-deep, dir: ltr, row.url)
      }
      if note != "" {
        linebreak()
        text(size: 8.5pt, fill: muted, note)
      }
      if image != none {
        v(0.2cm)
        shot(read(image, encoding: none))
      }
    })
  }

}

#if data.at("screenshots", default: none) != none and data.screenshots.items.len() > 0 {
  heading-bar(data.screenshots.title)
  for item in data.screenshots.items {
    block(breakable: false, below: 0.5cm, {
      shot(read(item.path, encoding: none))
      if item.caption != "" {
        v(0.15cm)
        align(center, text(size: 9pt, fill: muted, item.caption))
      }
    })
  }
}

#heading-bar(data.actions.title)
#if data.actions.rows.len() == 0 {
  text(fill: muted, style: "italic", data.emptyText)
} else {
  table(
    columns: (auto, 1fr, auto, auto),
    stroke: (x, y) => if y > 0 { (top: 0.5pt + line-color) } else { none },
    inset: (x: 0.2cm, y: 0.22cm),
    align: (start + horizon, start + horizon, start + horizon, start + horizon),
    table.header(
      [],
      [],
      text(size: 8.5pt, fill: muted, data.actions.ownerLabel),
      text(size: 8.5pt, fill: muted, data.actions.dueLabel),
    ),
    ..data.actions.rows.map(row => (
      if row.done { pill(row.status, fill: good-soft, color: good) } else { pill(row.status) },
      row.text,
      text(size: 9pt, row.owner),
      text(size: 9pt, row.due),
    )).flatten(),
  )
}

#if data.notes != none {
  heading-bar(data.notes.title)
  paragraphs(data.notes.lines)
}
