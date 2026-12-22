# Placeholder asset inventory (Phase 2–5)

These assets are **temporary** and must not be presented as final brand or real BCS project work.

Visible UI labels must include clear wording such as **Placeholder Image**, **Future Project**, or **Coming Soon**.

| Asset | Path | Purpose | Replace with |
|-------|------|---------|--------------|
| Temporary logo | `public/brand/bcs-logo-temporary.svg` | Hero logo reveal | Final BCS logo SVG (owner) |
| Marine silhouette | `public/brand/marine-silhouette.svg` | Homepage / service atmosphere only | Marine division hero now uses Formula photos in `public/images/marine/` |
| Aviation illustrations | `public/images/home/art-aviation-hangar.*`, `art-aviation-finish.*` | Aviation page hero and homepage aviation block; computer-drawn, always labeled "Illustration", never BCS work | Approved photos of real BCS aircraft work |
| Before/after gradients | CSS in `BeforeAfterSlider` | Interactive demo only | Matched before/after photo pair |
| Featured project copy | `i18n` `home.featured.*` | Case-study structure demo | Real approved case study |
| Marine division hero | `config/marine-photography.ts` | Authentic Formula project WebP | Keep / expand with more owner albums |
| Service heroes | `config/marketing-placeholders.ts` `serviceHero` | Service page atmosphere silhouette | Approved service photography |
| Project image slots | `config/projects.ts` framework | Empty slots labeled placeholder | Owner-approved project images |
| Contact map | Contact page map region | Labeled map placeholder — no embed | Approved map/location treatment if desired |
| Form delivery demo | `config/submission.ts` + mock adapters | Temporary “prepared” success state | Real email/CRM delivery |
| Legal review badges | Privacy / Terms pages | “Requires owner / legal review” | Approved final legal copy |
| About-page owner facts | `config/about.ts` | Typed placeholders for founding year, certs, bios | Owner-approved facts only |
| Portfolio content | `config/projects.ts` catalog | Empty published catalogue | Owner-approved projects |
| Portfolio photos | Project image model | Placeholder / test-fixture silhouettes | Consent-approved repair photography |
| Testimonials | `config/testimonials.ts` | Empty catalogue | Consent-approved quotes |
| Warranty terms | Workmanship page disclaimers | Scope-based placeholder wording | Owner/legal-approved warranty terms |
| Service-area entries | `config/service-area.ts` | South Florida + Fort Lauderdale only | Additional owner-approved locations |
| Marina entries | `config/marinas.ts` | Empty unpublished directory | Approved marina references (no implied partnership) |
| Map treatment | Service Area map placeholder | Static labeled placeholder — no SDK | Approved static/map treatment |
| Resource review status | `content/resources.ts` | Educational articles with org author | Named reviewers when approved |

Config references:

- `config/home-placeholders.ts`
- `config/marketing-placeholders.ts`
- `config/projects.ts` (`published` + owner-approved only)
- `config/about.ts`
- `config/testimonials.ts`
- `config/service-area.ts`
- `config/marinas.ts`
- `config/submission.ts`
- `docs/assets/PORTFOLIO_IMAGE_GUIDE.md`
