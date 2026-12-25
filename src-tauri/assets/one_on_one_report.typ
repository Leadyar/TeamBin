// 1:1 report as 16:9 slides. Every string arrives translated and formatted
// in `sys.inputs.data` (see src/lib/oneOnOnePdf.ts); this file only lays out.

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
#let warn = rgb("#e08a00")
#let warn-soft = rgb("#fff2d9")
#let good = rgb("#12a87a")
#let good-soft = rgb("#dcf5ec")

#let fonts = if rtl-doc { ("Vazirmatn", "Plus Jakarta Sans") } else { ("Plus Jakarta Sans", "Vazirmatn") }

#set document(title: data.cover.kicker + " · " + data.cover.name)
#set text(font: fonts, lang: data.lang, dir: if rtl-doc { rtl } else { ltr }, size: 12pt, fill: ink)
#set par(leading: 0.6em)

#let slide-w = 33.867cm
#let slide-h = 19.05cm
#let margin-x = 1.7cm

#set page(
  width: slide-w,
  height: slide-h,
  margin: (x: margin-x, top: 1.5cm, bottom: 1.6cm),
  footer: context {
    if counter(page).get().first() > 1 {
      line(length: 100%, stroke: 0.6pt + line-color)
      v(-0.2cm)
      set text(size: 9pt, fill: muted)
      grid(
        columns: (1fr, auto),
        align(start, data.footer),
        align(end, counter(page).display(data.numbering)),
      )
    }
  },
)

// ---------------------------------------------------------------- helpers

#let header(title, sub: none) = {
  grid(
    columns: (auto, 1fr),
    column-gutter: 0.45cm,
    align: horizon,
    box(width: 0.22cm, height: 1.05cm, radius: 0.11cm, fill: gradient.linear(accent, accent-deep, angle: 90deg)),
    {
      text(size: 26pt, weight: 800, title)
      if sub != none {
        h(0.4cm)
        text(size: 12pt, fill: muted, sub)
      }
    },
  )
  v(0.55cm)
}

#let card(body, fill: soft, inset: 0.5cm, stroke: none) = block(
  width: 100%,
  fill: fill,
  radius: 0.35cm,
  inset: inset,
  stroke: stroke,
  body,
)

#let pill(body, fill: accent-soft, color: accent-deep) = box(
  fill: fill,
  radius: 1cm,
  inset: (x: 0.22cm, y: 0.09cm),
  text(size: 9pt, weight: 600, fill: color, body),
)

// Points along an annulus sector, angles in degrees (0 = up, clockwise).
#let sector-points(cx, cy, r0, r1, from, to, steps: 48) = {
  let pts = ()
  for i in range(steps + 1) {
    let a = (from + (to - from) * i / steps) * 1deg
    pts.push((cx + calc.sin(a) * r1, cy - calc.cos(a) * r1))
  }
  for i in range(steps + 1) {
    let a = (to - (to - from) * i / steps) * 1deg
    pts.push((cx + calc.sin(a) * r0, cy - calc.cos(a) * r0))
  }
  pts
}

// ------------------------------------------------------------ the orchestra

// Draws the circular score chart in a square of `size`. Geometry comes from
// the app in units where the chart spans -126..126.
#let orchestra(chart, centre, centre-label, size: 11cm) = {
  let k = size / 252
  let at(p) = ((p.at(0) + 126) * k, (p.at(1) + 126) * k)
  box(width: size, height: size, {
    // Soft disc behind everything.
    let r-out = (chart.outer + 4) * k
    place(top + left, dx: 126 * k - r-out, dy: 126 * k - r-out, circle(radius: r-out, fill: soft))
    for r in chart.rings {
      place(top + left, dx: (126 - r) * k, dy: (126 - r) * k, circle(radius: r * k, stroke: (paint: line-color.darken(8%), thickness: 0.7pt, dash: "dashed")))
    }
    for spoke in chart.spokes {
      let lead-fill = if spoke.flagged { warn } else { accent }
      let self-fill = if spoke.flagged { warn-soft } else { accent-soft }
      let self-stroke = if spoke.flagged { warn } else { accent }
      if spoke.lead != none {
        place(top + left, polygon(fill: lead-fill, stroke: none, ..spoke.lead.map(at)))
      }
      if spoke.self != none {
        place(top + left, polygon(fill: self-fill, stroke: 0.6pt + self-stroke, ..spoke.self.map(at)))
      }
      let rb = 9.5 * k
      let (bx, by) = at(spoke.badge)
      place(top + left, dx: bx - rb, dy: by - rb, box(
        width: 2 * rb,
        height: 2 * rb,
        radius: 50%,
        fill: if spoke.flagged { warn-soft } else { white },
        stroke: 0.7pt + if spoke.flagged { warn } else { line-color.darken(10%) },
        align(center + horizon, text(size: 8pt, weight: 800, fill: if spoke.flagged { warn.darken(25%) } else { ink }, spoke.num)),
      ))
    }
    let rc = (chart.inner - 3) * k
    place(top + left, dx: 126 * k - rc, dy: 126 * k - rc, box(
      width: 2 * rc,
      height: 2 * rc,
      radius: 50%,
      fill: white,
      stroke: 0.8pt + line-color.darken(6%),
      align(center + horizon, stack(
        spacing: 0.08cm,
        text(size: 17pt, weight: 800, centre),
        text(size: 7pt, fill: muted, centre-label),
      )),
    ))
  })
}

// ------------------------------------------------------------------ slide 1

#page(margin: 0pt, footer: none, background: {
  rect(width: 100%, height: 100%, fill: gradient.linear(rgb("#120d33"), rgb("#2c1a7a"), rgb("#5b35e6"), angle: 20deg))
})[
  // Echo of the chart: rings and spokes drifting off the far side.
  #let deco = 24cm
  #let c = deco / 2
  #place(end + horizon, dx: if rtl-doc { -7cm } else { 7cm }, box(width: deco, height: deco, {
    for (i, r) in (3.2, 5.2, 7.2, 9.2, 11.2).enumerate() {
      place(top + left, dx: c - r * 1cm, dy: c - r * 1cm, circle(radius: r * 1cm, stroke: (paint: white.transparentize(86%), thickness: 1.2pt)))
    }
    let lens = (3.6, 7.8, 5.4, 9.0, 6.4, 8.2, 4.6, 7.2, 8.8, 5.8, 6.8, 9.4, 7.4)
    for (i, len) in lens.enumerate() {
      let a = i * 360 / lens.len()
      place(top + left, polygon(
        fill: white.transparentize(if calc.rem(i, 3) == 0 { 72% } else { 87% }),
        ..sector-points(c, c, 2.2cm, len * 1cm, a, a + 17, steps: 8),
      ))
    }
  }))
  #pad(x: 2.2cm, top: 2.4cm, bottom: 1.8cm, block(height: 100%, {
    set text(fill: white)
    box(fill: white.transparentize(85%), radius: 1cm, inset: (x: 0.4cm, y: 0.15cm), text(size: 11pt, weight: 600, tracking: 0.04em, data.cover.kicker))
    v(0.9cm)
    block(width: 60%, text(size: 50pt, weight: 800, data.cover.name))
    v(0.3cm)
    for l in data.cover.lines {
      text(size: 14pt, fill: white.transparentize(25%), l)
      linebreak()
    }
    v(1fr)
    grid(
      columns: data.cover.stats.len() * (5.4cm,),
      column-gutter: 0.45cm,
      ..data.cover.stats.map(s => box(
        width: 100%,
        fill: white.transparentize(90%),
        stroke: 0.8pt + white.transparentize(80%),
        radius: 0.35cm,
        inset: (x: 0.45cm, y: 0.4cm),
        stack(spacing: 0.2cm, text(size: 30pt, weight: 800, s.value), text(size: 11pt, fill: white.transparentize(20%), s.label)),
      ))
    )
  }))
]

// ------------------------------------------------------------------ slide 2

#if data.scores != none {
  let s = data.scores
  page[
    #header(s.title, sub: s.average)
    #grid(
      columns: (11.2cm, 1fr),
      column-gutter: 1.2cm,
      align: (center + horizon, start + top),
      {
        orchestra(s.chart, s.centre, s.leadLabel, size: 11.2cm)
        v(0.15cm)
        set text(size: 9pt, fill: muted)
        box(width: 0.5cm, height: 0.3cm, radius: 0.08cm, fill: accent)
        h(0.15cm)
        s.leadLabel
        h(0.6cm)
        box(width: 0.5cm, height: 0.3cm, radius: 0.08cm, fill: accent-soft, stroke: 0.6pt + accent)
        h(0.15cm)
        s.selfLabel
      },
      {
        // Numbered legend with mini bars.
        let bar(v, fill, stroke: none) = box(width: 2.4cm, height: 0.2cm, radius: 0.1cm, fill: line-color, {
          if v != none { place(start, box(width: 2.4cm * v / 10, height: 0.2cm, radius: 0.1cm, fill: fill, stroke: stroke)) }
        })
        grid(
          columns: (0.65cm, 1fr, 2.4cm, 1.9cm),
          column-gutter: 0.3cm,
          row-gutter: 0.1cm,
          align: (center + horizon, start + horizon, start + horizon, end + horizon),
          ..s.items.map(it => (
            box(width: 0.56cm, height: 0.56cm, radius: 50%, fill: if it.flagged { warn-soft } else { soft },
              align(center + horizon, text(size: 8pt, weight: 800, fill: if it.flagged { warn.darken(25%) } else { ink }, it.num))),
            text(size: 10.5pt, weight: if it.flagged { 600 } else { 400 }, it.name),
            stack(spacing: 0.07cm, bar(it.lead, accent), bar(it.self, accent-soft, stroke: 0.5pt + accent)),
            text(size: 10pt, weight: 600, it.leadText + text(fill: muted, weight: 400, " / " + it.selfText)),
          )).flatten()
        )
        v(0.35cm)
        let ranked(title, list, fill, color) = card(fill: fill, inset: (x: 0.4cm, y: 0.3cm), {
          text(size: 10pt, weight: 800, fill: color, title)
          v(0.1cm)
          grid(
            columns: (1fr, auto),
            row-gutter: 0.12cm,
            ..list.map(x => (text(size: 9.5pt, x.name), text(size: 9.5pt, weight: 800, fill: color, x.value))).flatten(),
          )
        })
        grid(
          columns: if s.develop.len() > 0 { (1fr, 1fr) } else { (1fr,) },
          column-gutter: 0.4cm,
          ranked(s.strengthsTitle, s.strengths, good-soft, good.darken(20%)),
          ..if s.develop.len() > 0 { (ranked(s.developTitle, s.develop, warn-soft, warn.darken(25%)),) } else { () },
        )
      },
    )
  ]

  // ---------------------------------------------------------------- slide 3

  page[
    #header(s.alignTitle)
    #let track = 15cm
    #let pos(v) = {
      let x = track * (v - 1) / 9
      if rtl-doc { track - x } else { x }
    }
    #let row-h = 0.78cm
    #let track-cell(it) = box(width: track, height: row-h, {
      place(top + left, dy: row-h / 2, line(length: track, stroke: 0.6pt + line-color))
      if it.self != none and it.lead != none {
        let (a, b) = (pos(it.self), pos(it.lead))
        let (x0, x1) = (calc.min(a, b), calc.max(a, b))
        place(top + left, dx: x0, dy: row-h / 2 - 0.07cm, box(width: x1 - x0, height: 0.14cm, radius: 0.07cm,
          fill: if it.flagged { warn.transparentize(40%) } else { accent-soft }))
      }
      if it.lead != none {
        let r = if it.self == it.lead { 0.11cm } else { 0.2cm }
        place(top + left, dx: pos(it.lead) - r, dy: row-h / 2 - r, circle(radius: r, fill: if it.flagged { warn } else { accent }))
      }
      if it.self != none {
        place(top + left, dx: pos(it.self) - 0.18cm, dy: row-h / 2 - 0.18cm, circle(radius: 0.18cm, fill: none, stroke: 1.6pt + if it.flagged { warn } else { accent }))
      }
    })
    #let ticks = box(width: track, height: 0.5cm, {
      for t in s.ticks {
        place(top + left, dx: pos(t.value) - 0.5cm, box(width: 1cm, align(center, text(size: 8.5pt, fill: muted, t.text))))
      }
    })
    #grid(
      columns: (7.2cm, track, 1fr, 1fr),
      column-gutter: 0.5cm,
      row-gutter: 0.05cm,
      align: (start + horizon, center + horizon, center + horizon, center + horizon),
      [], ticks, text(size: 9pt, fill: muted, weight: 600, s.gapLabel), text(size: 9pt, fill: muted, weight: 600, s.changeLabel),
      ..s.items.map(it => (
        text(size: 10.5pt, weight: if it.flagged { 600 } else { 400 }, it.num + ". " + it.name),
        track-cell(it),
        if it.flagged { pill(it.gapText, fill: warn-soft, color: warn.darken(25%)) } else { text(size: 10pt, fill: muted, it.gapText) },
        text(size: 10pt, fill: if it.changeText.starts-with("+") { good.darken(10%) } else if it.changeText.starts-with("-") { warn.darken(20%) } else { muted }, it.changeText),
      )).flatten()
    )
    #v(1fr)
    #text(size: 9.5pt, fill: muted, s.alignLegend + " " + s.hint)
  ]
}

// ------------------------------------------------------------------ slide 4

#if data.timing != none {
  let tm = data.timing
  page[
    #header(tm.title)
    #grid(
      columns: (9cm, 1fr),
      column-gutter: 1.2cm,
      align: (center + top, start + top),
      {
        let size = 8cm
        let c = size / 2
        box(width: size, height: size, {
          place(top + left, polygon(fill: line-color, ..sector-points(c, c, 2.85cm, 3.85cm, 0, 359.9, steps: 96)))
          if tm.rate != none and tm.rate > 0 {
            let sweep = 360 * tm.rate * if rtl-doc { -1 } else { 1 }
            place(top + left, polygon(fill: gradient.linear(accent, accent-deep), ..sector-points(c, c, 2.85cm, 3.85cm, 0, sweep, steps: 96)))
          }
          place(center + horizon, stack(spacing: 0.15cm, text(size: 34pt, weight: 800, tm.rateText), text(size: 11pt, fill: muted, tm.rateLabel)))
        })
      },
      {
        grid(
          columns: (1fr, 1fr),
          column-gutter: 0.4cm,
          row-gutter: 0.4cm,
          ..tm.rows.map(r => card(inset: 0.42cm, stack(spacing: 0.15cm, text(size: 9.5pt, fill: muted, r.at(0)), text(size: 13pt, weight: 600, r.at(1)))))
        )
        if tm.slips.len() > 0 {
          v(0.5cm)
          text(size: 11pt, weight: 800, tm.slipsTitle)
          v(0.2cm)
          for sl in tm.slips {
            text(size: 10pt, sl.text)
            v(-0.15cm)
            box(width: 100%, height: 0.22cm, radius: 0.11cm, fill: line-color,
              place(start, box(width: 100% * sl.ratio, height: 0.22cm, radius: 0.11cm, fill: gradient.linear(warn.lighten(30%), warn))))
            v(0.15cm)
          }
        }
      },
    )
    #v(1fr)
    #text(size: 9.5pt, fill: muted, tm.method)
  ]
}

// ------------------------------------------------------------------ slide 5

#let ac = data.actions
#page[
  #header(ac.title)
  #let action-list(list) = {
    if list.len() == 0 {
      text(fill: muted, ac.empty)
    }
    for a in list {
      card(inset: 0.4cm, fill: if a.done { good-soft.lighten(40%) } else { soft }, grid(
        columns: (auto, 1fr),
        column-gutter: 0.35cm,
        align: (center + horizon, start + horizon),
        box(width: 0.5cm, height: 0.5cm, radius: 0.12cm, fill: if a.done { good } else { white }, stroke: 1pt + if a.done { good } else { line-color.darken(15%) },
          if a.done {
            place(top + left, line(start: (0.12cm, 0.26cm), end: (0.22cm, 0.36cm), stroke: (paint: white, thickness: 1.6pt, cap: "round")))
            place(top + left, line(start: (0.22cm, 0.36cm), end: (0.39cm, 0.15cm), stroke: (paint: white, thickness: 1.6pt, cap: "round")))
          }),
        stack(spacing: 0.12cm, text(size: 11pt, a.text), if a.done { pill(ac.doneLabel, fill: good-soft, color: good.darken(25%)) } else { pill(ac.openLabel) }),
      ))
      v(-0.2cm)
    }
  }
  #grid(
    columns: if ac.carried.len() > 0 { (1fr, 1fr) } else { (1fr,) },
    column-gutter: 1cm,
    {
      text(size: 13pt, weight: 800, ac.agreedTitle)
      v(0.25cm)
      action-list(ac.agreed)
    },
    ..if ac.carried.len() > 0 {
      ({
        text(size: 13pt, weight: 800, ac.carriedTitle)
        v(0.25cm)
        action-list(ac.carried)
      },)
    } else { () },
  )
]
