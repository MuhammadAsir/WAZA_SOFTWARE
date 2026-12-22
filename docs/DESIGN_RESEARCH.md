# Storefront design research and direction

## How the research was done (and its limits)
I read case studies, award pages and write-ups for the 13 references below using web search and page fetches. I could read what their teams and juries said about them, and the stated techniques. **I could not browse them in an interactive browser**, so I did not experience their animations first-hand and I do not claim to have measured their performance. Nothing was copied: no code, assets, layouts, copy or brand elements from any reference are in WAZA.

| # | Reference | Why it was relevant |
|---|---|---|
| 1 | Floema, spaces for people — https://www.awwwards.com/floema-spaces-for-people-made-for-life.html (also https://contra.com/p/WeeBMqOB-floema) | A commerce site that uses WebGL in service of product storytelling; case study discusses building and content workflow |
| 2 | iyO case study, selling an audio computer — https://www.awwwards.com/iyo-case-study-selling-the-worlds-first-audio-computer.html | WebGL used to make a physical product feel tangible while still selling it |
| 3 | Lando Norris — https://www.awwwards.com/sites/lando-norris | Awwwards-winning scroll storytelling with a strong, personal identity |
| 4 | OFF+BRAND story (Codrops) — https://tympanus.net/codrops/2026/08/17/creativity-at-enterprise-scale-without-compromise-the-offbrand-story/ | How an agency balances ambitious motion with production constraints |
| 5 | Cartier Watches & Wonders 2026 — https://www.awwwards.com/sites/cartier-watches-wonders-2026 | Luxury restraint: few elements, high craft, motion that supports the product |
| 6 | Cartier 365 behind the scenes — https://www.awwwards.com/behind-the-scenes-designing-and-building-365-a-year-of-cartier.html | A designer/developer account of building an immersive, long-form experience |
| 7 | The Renaissance Edition — https://rgd.ca/hiring-designers/award-winners/2026-in-house-award-winners/the-renaissance-edition | Editorial typography and subtle parallax in a brand-led site |
| 8 | Scout Motors (Locomotive) — https://locomotive.ca/en/work/scout-motors | Large-scale product site that mixes 3D, scroll and a real purchase journey |
| 9 | The Fold — https://www.awwwards.com/sites/the-fold | Awwwards nominee: a material (paper) as the central metaphor |
| 10 | Vectr — https://www.awwwards.com/sites/vectr | Awwwards nominee: clear hierarchy with restrained 3D |
| 11 | Dream with AI — https://www.awwwards.com/sites/dream-with-ai | Awwwards nominee: motion-led storytelling |
| 12 | The Romans — https://www.awwwards.com/sites/the-romans | Awwwards nominee: type-led, atmospheric layout |
| 13 | Creative websites roundup — https://kota.co.uk/blog/creative-websites-were-obsessed-with-this-month | Context on current patterns (and over-used ones) |

## What the research changed
1. **3D must be the product's idea, not decoration.** The strongest examples use WebGL to express the thing being sold. A clothing brand's raw material is *cloth*, so WAZA's 3D is a procedural woven fabric (plain weave with a turmeric-thread motif) that ripples with the cursor and shifts colour as you scroll through collections. It is original, needs no downloaded 3D models, and weighs nothing in assets.
2. **WebGL is a layer on top of working HTML.** Headline, navigation, products and checkout are ordinary DOM. If WebGL is unavailable, the device is weak, the visitor prefers reduced motion, or Save-Data is on, the same page renders with a CSS woven texture instead. This was tested in a real browser both ways.
3. **Keep the money path plain.** Award juries score creativity above usability; a shop cannot. Product pages, cart and checkout use no 3D, no scroll-jacking and no animation beyond small fades.
4. **Performance budget.** The 3D code (Three.js) is a lazy chunk (~215 kB gzip) that loads after the text and products render; it pauses when off-screen or the tab is hidden, caps pixel ratio, uses fewer polygons on phones, and is never loaded in static mode. Product photos are resized to ≤1600 px WebP at upload, lazy-loaded, with reserved aspect ratios (no layout shift).
5. **Editorial typography.** A high-contrast serif for display (Fraunces) against a neutral sans (Inter) with Bangla falling back to the system Bengali font; generous whitespace; small-caps style labels.

## Visual identity (original)
- **Idea:** *thread over thread.* The brand colours come from natural dyes: **madder red**, **turmeric**, **lamp-black** and **raw-silk ivory** (indigo is used inside collections).
- **Palette:** ivory `#F1EBDD`, lamp-black `#16130F`, madder `#A32A1F`, turmeric `#D9A31C`. Collection accent colours are owner-editable and drive the cloth colour.
- **Layout:** full-bleed hero, a scroll-driven "chapters" section (one chapter per published collection, minimum three), square-cornered buttons and hairline rules (no rounded SaaS cards), a dark footer.
- **Motion:** slow cloth drift; text rises in once; image hover zoom; every animation respects `prefers-reduced-motion`.

## Accessibility decisions
Skip link, visible focus ring, labelled form controls with inline error messages, `aria-live` stock/price updates, keyboard-operable gallery and drawer (Esc closes), colour never the only signal (sold-out sizes are struck through and labelled), contrast checked by eye against the palette (not formally audited).

## Not done / honest limits
- No 3D garment models, virtual try-on or AR. Those need photogrammetry/asset production the project does not have.
- The 3D scene was verified with software WebGL in headless Chromium (renders, scrolls, no shader errors, phone "lite" mode). Real-device frame rates (low-end Android, iOS Safari) are **unmeasured**.
- Single-page app: search engines that do not run JavaScript will see little. Product structured data (JSON-LD) and titles are set client-side. Server-side rendering/prerendering is a future improvement.
