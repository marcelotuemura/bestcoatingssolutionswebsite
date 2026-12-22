# Brand assets (`public/brand`)

## Official logo (owner-approved)

The official Best Coatings Solutions mark includes a powerboat, a business jet,
metallic blue “BCS” lettering, and the company name.

### Drop order (first match wins)

1. `bcs-logo-official.svg` — preferred production vector  
2. `bcs-logo-official.webp` — optimized interim raster  
3. `bcs-logo-official.png` — optimized interim raster  

Preserve untouched masters under `docs/branding/originals/`.

### Transparent export (2026-12-19)

`bcs-logo-official.{webp,png}` and `bcs-logo-header*.{webp,png}` are the same
artwork with the black background removed, so the mark sits on the site's dark
navy without a black box. Method: each pixel is "unblended" from black
(alpha = brightest channel, colour divided by alpha), with a small floor that
clears the faint hex texture; shown over black it matches the original. Nothing
in the mark was redrawn. The original on black is kept as
`docs/branding/originals/bcs-logo-official-on-black.png` and
`public/brand/bcs-logo-on-black.png` (for social images and light pages, where
the transparent version would look washed out).

When any official file is present, the header/footer switch from the text
wordmark to the image automatically (`config/brand-logo.ts`).

### Estimates and invoices

`bcs-logo-document.jpg` is `bcs-logo-official.png` flattened onto pure black for
the black header band on estimates and invoices (PDF and web page). Do not put the
transparent files on white: they wash out.

## Not the official logo

| File | Role |
|------|------|
| `bcs-logo-temporary.svg` | Legacy layout scaffolding only — never treat as official |
| `marine-silhouette.svg` | Decorative placeholder |
| `aviation-silhouette.svg` | Decorative placeholder |

Do not redesign the official mark. Do not invent boat/jet artwork.
