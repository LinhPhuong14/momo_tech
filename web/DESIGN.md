---
name: Ví Nhỏ
description: A personal budget assistant whose mascot, Ví, shows how the month is going with a face instead of a table.
colors:
  primary: "#A50064"
  accent: "#D4007A"
  success: "#00B14F"
  warning: "#FFA500"
  caution: "#F2661B"
  danger: "#E53935"
  canvas: "#F9F4F7"
  heading: "#24091A"
  body: "#5A4752"
  line: "#F1E8ED"
  well: "#F6EFF3"
  blush: "#FCE4F1"
  surface: "#FFFFFF"
  warnink: "#8F5600"
  cautionink: "#A63D00"
  successink: "#08703A"
  dangerink: "#B3261E"
  gold: "#FFC14D"
  goldsoft: "#FFF3D6"
  goldink: "#7A4E00"
  mint: "#7FDDBF"
  mintsoft: "#E2F6EF"
  mintink: "#0B5E48"
  plum: "#6B0040"
typography:
  display:
    fontFamily: "Manrope, system-ui, -apple-system, Segoe UI, Arial, sans-serif"
    fontSize: "clamp(2.5rem, 5.4vw, 4.6rem)"
    fontWeight: 700
    lineHeight: 1.04
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Manrope, system-ui, -apple-system, Segoe UI, Arial, sans-serif"
    fontSize: "clamp(2rem, 3.75vw, 3.2rem)"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.035em"
  title:
    fontFamily: "Manrope, system-ui, -apple-system, Segoe UI, Arial, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  figure:
    fontFamily: "Manrope, system-ui, -apple-system, Segoe UI, Arial, sans-serif"
    fontSize: "26px"
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "-0.02em"
    fontFeature: "\"tnum\" 1"
  body:
    fontFamily: "Manrope, system-ui, -apple-system, Segoe UI, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Manrope, system-ui, -apple-system, Segoe UI, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  tile: "10px"
  well: "16px"
  quick: "14px"
  panel: "26px"
  frame: "24px"
  full: "9999px"
spacing:
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "20px"
  xl: "32px"
  section: "64px"
  section-lg: "112px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.well}"
    padding: "0 20px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.accent}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.heading}"
    rounded: "{rounded.well}"
    padding: "0 20px"
    height: "44px"
  button-secondary-hover:
    textColor: "{colors.primary}"
  chip-suggestion:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.full}"
    padding: "6px 12px"
  chip-suggestion-hover:
    backgroundColor: "{colors.blush}"
  input-chat:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.heading}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
  card-panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.panel}"
    padding: "20px"
  card-well:
    backgroundColor: "{colors.well}"
    rounded: "{rounded.well}"
    padding: "12px"
  bubble-user:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    padding: "8px 14px"
  bubble-assistant:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.heading}"
    padding: "8px 14px"
  fab:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.full}"
    size: "56px"
---

# Design System: Ví Nhỏ

## Overview

**Creative North Star: "A Face Instead of a Table"**

Ví Nhỏ is a bright, warm budgeting surface in MoMo's magenta family. Its center of gravity is Ví, a rounded magenta purse with a two-ball gold clasp and a mint card peeking out. Ví changes expression with the real state of the budget (calm, worried, stressed, celebrate) and says one sentence in place of a report. Every other element is there to hold that face and the numbers behind it: white panels with thin blush borders on a canvas that leans faintly pink, near-black plum headings, and magenta used for action and emphasis.

The landing page (`/`) follows a bright fintech composition (references of 29/11: an airy wash hero inside a rounded container, floating UI chips, orbit rings, tonal bento cards, a full-bleed colour band with a giant watermark). The hero is a 32px-radius `.wash` container (white with an orchid glow top-right and a clasp-gold glow bottom-left) holding a left-aligned promise with the one gradient phrase, pill CTAs (magenta "Tạo tài khoản" with an arrow in a white circle; white "Dùng thử demo" with a play circle), feature pills, and on the right a product composition: the app home card with Ví, a dark plum balance card behind it, two orbit rings and three slowly floating chips (streak, 90% alert, reallocation). Below: the four-mood preview as its own section, a bento of feature cards in four surfaces (white, plum, blush, clasp-gold) with large faint watermark icons, a full-bleed magenta band for the three steps with a plum balance card and a giant white-7% "Ví Nhỏ" watermark, the agent section inside a large white rounded container, FAQ as rounded cards, and a light wash CTA banner with Ví and orbit rings. Section H2s are two-tone: one phrase in solid magenta (gold on the band); the gradient stays on the hero H1 only. Landing and app buttons are pills. The demo (`/demo`) is a phone banking-style app with the same tokens: a magenta header band where Ví sits beside a speech bubble, a white summary panel overlapping the band, category rows, a bottom nav with a raised round add button, and bottom sheets. Density is comfortable and mobile-first; text never drops below 11.5px on product surfaces.

Confirmed rejection: the indigo and navy accents of the reference landing style. The person directed that the MoMo palette stay; indigo does not appear.

**Key Characteristics:**
- One mascot, four moods, always driven by `moodOf()` from real budget data, never decorative.
- MoMo magenta for fills and actions; the brighter accent pink for hover, focus, caret and glow.
- Plum-tinted neutrals: no pure black, no cool grey.
- Nested rounded containers (24 → 20 → 12 → 10) on a faintly pink canvas.
- Two-layer shadows: a small plum contact shadow plus a wide magenta ambient.
- Manrope throughout, self-hosted with the Vietnamese subset; tabular figures for every amount.

## Colors

A single magenta family carries the brand; status colors are kept clear of it so a warning never reads as decoration.

### Primary
- **MoMo Magenta** (primary): primary CTAs, the demo header band, user chat bubbles, the raised add button, filled quick-action tiles, kept streak days, the total-budget progress bar, links and inline money highlights.
- **Bright Orchid** (accent): hover state of every primary fill, the focus ring, the text caret, the top stop of the H1 gradient phrase, and blurred glow blobs behind the hero, the preview frame and the final CTA.

### Status
- **Budget Green** (success): category bars and tiles under 70%, success toasts and check icons.
- **Amber** (warning): category bars at 70–89%; on tinted tiles its text uses **Deep Amber Ink** (warnink) for 4.5:1 contrast. Also the offline banner tint.
- **Caution Orange** (caution): category bars at 90–100%, a strong orange chosen to be clearly distinct from the brand pinks; tile text uses **Burnt Ink** (cautionink).
- **Alert Red** (danger): over-budget bars, "Vượt …" notes, the over-budget alert strip and negative remaining amounts.

### Neutral
- **Mist Canvas** (canvas): page background on landing, demo and app; the chat input fill. A near-neutral with a faint plum lean (changed 29/11 from a visibly pink canvas) so magenta reads as the accent instead of the whole room.
- **Plum Ink** (heading): headings, amounts, primary text, the phone bezel, the warning toast, and the sheet scrim at 40%.
- **Mauve Body** (body): body copy, secondary labels, inactive nav items (7:1 on canvas).
- **Blush Line** (line): panel borders, dividers, progress tracks at 70%, the sheet grabber, scrollbars.
- **Petal Well** (well): nested panels inside white cards, neutral tiles, hover fill for icon buttons.
- **Pale Blush** (blush): soft accent fill for secondary quick actions, chips on hover, numbered badges, text selection.
- **White** (surface): cards, panels, bubbles, nav bars, sheets.

### Ví Accents
- **Clasp Gold** (gold, goldsoft, goldink): streak and reward moments: the flame in the header chip and on the streak hero, earned badges, the streak profile chip, the "Gợi ý chi tiêu" quick action.
- **Card Mint** (mint, mintsoft, mintink): the assistant: the "Hỏi trợ lý" quick action and its Settings row.
- Both come from Ví's own asset palette. They give the screen a second and third voice beside magenta and never carry budget status (status stays green / amber / orange / red with its own ink tokens).

### Balance
Roughly 60 / 30 / 10: neutral canvas and white panels; magenta for the header band, the one primary action per surface and active navigation; gold and mint as small supporting tiles. Status tints on tiles and the streak heatmap are soft (12–16% fill with a dark ink), so a page of green and red days reads calm rather than loud.

### Named Rules
**The Two Pinks Rule.** Magenta is the resting fill; Bright Orchid appears only as a response (hover, focus, caret) or as atmosphere (glow, gradient top stop). A resting button is never flat accent; the primary action surfaces (raised add button, the strong quick action, the total-budget bar) may use the orchid → magenta gradient, top-left to bottom-right.

**The Caution Is Not Brand Rule.** The 90% state uses Caution Orange, never a brand pink, and every status color is paired with a text note ("Còn …", "Vượt …", "Chi cố định") so status never relies on color alone.

**The Fixed Cost Rule.** A fixed-cost category (Bills) at 90% renders neutral (Mauve Body at 50% on the bar, Petal Well tile), matching Ví's calm face; only exceeding the limit turns it red.

### Pastel Vibe (app, since 30/11/2026)
The app after sign-in follows an airy pastel fintech reference (soft colour wash, white rounded cards, gradient pill chips, a floating pill dock), translated into the MoMo family; the palette never turns blue.
1. **Ground.** The device frame (`.device-screen`) paints one clean vertical gradient (milky rose to off-white) with two very faint, very large magenta glows that exist only so glass cards have something to frost. No patchy multi-colour washes. Screens do not lay full-width white or canvas bars over it; headers are transparent.
2. **Cards are frosted glass.** Components write `rounded-panel bg-white shadow-panel` (26px radius, no border class); inside the app frame a CSS rule turns them into glass: white at 78% to 60%, `backdrop-filter: blur(22px) saturate(1.6)`, a 1px white rim, a top highlight and a soft magenta shadow (solid white where backdrop-filter is unsupported). Nested groups are `rounded-well bg-well` (16px), no border.
3. **Buttons are pills.** Solid action buttons (magenta, gradient, danger, dark) and the outlined buttons paired with them render as pills through one rule in `index.css`; components keep writing `rounded-well bg-primary` or `rounded-well border border-line bg-white min-h-[44px]`.
4. **Chips.** Quick actions use `QuickAction` (`components/Budget.tsx`): a pill with a horizontal tint gradient (`chip-primary`, `chip-blush`, `chip-gold`, `chip-mint`) and the icon in a white circle; rows of chips scroll sideways. Filter chips are full pills.
5. **Icons.** Thin 1.45 stroke with a 20% duotone fill; icon holders are white or tinted circles without hard borders. No emoji as icons.
6. **Headers.** `PageHeader`: transparent, white circular back button with a soft magenta shadow, 18px semibold title; tab roots use the `large` 27px bold title. The Overview header is `.wash-head`: a light pastel block with a magenta cloud top-right, dark text and a 34px rounded bottom.
7. **Type.** Manrope, mostly 500 to 700; extrabold only for the single hero number of a screen.
8. **Magenta band.** `.band` is a softer magenta gradient with a pink glow; at most one per screen (Streak hero, account card, group hero).
9. **Nav.** See Navigation · App bottom nav (floating dock).

### Header Band
`.band` in `src/index.css`: an orchid glow top-right, a faint clasp-gold glow bottom-left, over a magenta → plum diagonal. Used on the Dashboard header (app and `/demo`), the Streak hero and the Settings account card. It replaces the flat magenta with a blurred accent blob.

## Motion

Motion explains state; it never asks the user to wait. All of it is CSS in `src/index.css` plus one hook (`useCountUp`), no library (Change Boundaries #10), and every effect collapses under `prefers-reduced-motion`.

- **Focal moment: money moves.** "Còn chi được" counts from its last shown value to the new one (700ms, expo ease-out), and progress bars grow from 0 on first paint (`bar-in`, 900ms) then slide with a 700ms width transition. After adding an expense the number visibly drops by that amount while Ví changes face: cause and result in one glance. The count remembers its last value per month within the session, so returning to Tổng quan does not recount from 0. Screen readers get the final figure only.
- **Continuity.** Each route enters with `page-in` (260ms, 8px rise + fade). Sheets keep `sheet-in`.
- **Lists.** `rise-in` staggers list items by `--i` (36ms steps, capped at 8); bars stagger by 50ms; streak cells pop with `cell-in` (14ms steps).
- **Feedback.** `.press` scales the pressed element to 0.96 in 140ms (never its neighbours); the active tab grows a blush pill (`tab-pill`); a badge earned today gets a single `shine` sweep and a gold ring.
- **Streak art** (`components/StreakArt.tsx`): a three-layer SVG flame (clasp gold → orange, light core) whose layers sway out of phase, used in the Dashboard streak chip, `/demo` and the Streak hero (unlit outline at 0 days); gold medallion badges with magenta ribbons and the day count engraved (locked: grey face, dashed rim, small lock), tilting on hover; a progress bar from the last milestone to the next with one tick per remaining day and a slow sheen; today's open heatmap cell breathes a magenta ring. Reaching a milestone replaces the old emoji toast with `MilestoneBurst`: the medal drops in, rays and confetti fan out once, and the card fades by itself after 2.6s without blocking input.
- **Ví loops** are unchanged (see Ví below).



**Display Font:** Manrope (with system-ui, -apple-system, Segoe UI, Arial, sans-serif)
**Body Font:** Manrope (same stack)

**Character:** One geometric-humanist sans in weights 400–800 does everything; hierarchy comes from size, weight and tight negative tracking on large sizes, not from a second family. The Vietnamese subset is self-hosted so diacritics render in the same face.

### Hierarchy
- **Display** (700, clamp(2.5rem, 5.2vw, 4.5rem), 1.03, -0.04em; fixed 3.6rem from `xl` where the hero splits into two columns): landing hero H1 only, max 18ch, balanced wrapping; one phrase inside it may carry the gradient.
- **Headline** (700, clamp(2rem, 3.75vw, 3.2rem), 1.08, -0.035em): landing section H2s, max 18–20ch.
- **Title** (700, 20px, tight, -0.02em): feature-card titles; 24px for the preview aside, 26–28px for demo screen headings, 19px for sheet titles, 17px for in-app section titles.
- **Figure** (800, 26px, -0.02em, tabular): the remaining-budget amount; 32px in the amount input.
- **Body** (400, 15px, 1.6): card copy and app text, max 44–56ch; the hero lead steps up to 16/17/18px across breakpoints.
- **Label** (600, 13px): meta lines, captions, disclaimers, category notes (12px), bottom-nav and quick-action labels (11.5px).

### Named Rules
**The Tabular Money Rule.** Every VND amount uses tabular numerals and goes through `formatVND`; amounts are set bolder or darker than the text around them.

**The One Gradient Phrase Rule.** The accent-to-primary text gradient appears on a single phrase of the hero H1 and nowhere else, with a solid magenta fallback.

## Layout

Content is centered in a 1120px container with 20px side gutters (32px from `md`). Landing sections breathe at 64px vertical padding on mobile and 96–112px on desktop. The hero is centered; the feature grid is 12 columns on desktop with cards spanning unequal widths, collapsing to one column on mobile; the three steps are a 3-column grid. The mood preview frame is capped at 960px with a 400px app column beside an explanatory aside.

The app (after sign-in) and the demo share one device stage (`components/DeviceStage.tsx`): full-bleed at mobile widths (100dvh, safe-area insets honored on header, nav, toasts and sheets); from `md` a 390px bezelled device centered on the canvas with a slow-breathing atmosphere behind it (orchid top-right, clasp gold bottom-left, blurred); from `lg` a 3-column grid with asides on either side. The left aside names what the current screen does (back link, wordmark, a two-line title, one caption); the right aside lists two or three things worth trying there, each with a white icon disc. Aside copy is keyed by route in `app/stageCopy.ts` and only describes what the product does today. Inside the app, sections use 16px gutters, the summary panel overlaps the magenta header band by 40px, and lists sit in white panels with dividers. Tap targets are at least 44px; inputs are at least 16px text.

## Elevation & Depth

The system is lightly lifted. Surfaces are white on a pink canvas, separated by thin Blush Line borders; shadows add a soft magenta ambience rather than hard structure. Every shadow is two layers: a tight plum-ink contact shadow and a wide, negatively spread magenta shadow below.

### Shadow Vocabulary
- **Panel** (`0 1px 2px rgba(36,9,26,0.04), 0 12px 32px -16px rgba(165,0,100,0.18)`): resting cards, panels, the tablist, demo account buttons.
- **Lift** (`0 2px 4px rgba(36,9,26,0.06), 0 24px 48px -20px rgba(165,0,100,0.32)`): the preview frame, Ví's speech bubble, toasts.
- **CTA** (`0 2px 6px rgba(165,0,100,0.25), 0 12px 24px -10px rgba(212,0,122,0.45)`): primary CTAs and the raised add button.
- **Phone** (`0 4px 12px rgba(36,9,26,0.08), 0 40px 80px -30px rgba(165,0,100,0.35)`): the desktop phone bezel only.

### Named Rules
**The Tinted Shadow Rule.** Shadows are never neutral grey; the ambient layer is magenta and the contact layer is plum ink.

## Shapes

Soft, friendly rounding with strict nesting: the outer frame (24px) holds panels (26px in the app since 30/11), panels hold wells (16px), wells hold tiles and inner rows (10px). Pills (full) are used for every action button, chips, the chat composer, avatars, progress tracks, numbered badges and the nav dock. Chat and speech bubbles are 16–18px with one tighter corner (6px) pointing at the speaker. Bottom sheets round only their top corners (24px). Borders are 1px Blush Line; the amount input uses a 2px underline that turns magenta on focus.

### Named Rules
**The Nested Radii Rule.** An inner container is always less rounded than its parent; never put a 20px panel inside a 12px well.

## Components

### Buttons
Confident and soft: solid magenta with a pink glow, lifting a pixel on hover.
- **Shape:** pill, min height 44px (40px in the sticky header). Written as `rounded-well` in components; a global rule in `index.css` renders action buttons as pills.
- **Primary:** MoMo Magenta fill, white 15px bold text, 20px horizontal padding, trailing arrow icon, CTA shadow.
- **Hover / Focus:** fill shifts to Bright Orchid and the button rises 1px over 200ms; active returns to 0. Focus shows the global 2px Bright Orchid outline at 2px offset.
- **Secondary:** white fill, 1px Blush Line border, Plum Ink bold text; on hover the border goes to magenta at 40% and the text to magenta.
- **Icon buttons:** 40px square, 12px radius (or round in the app), Petal Well fill on hover.

### Chips
- **Suggestion chips (chat):** white pill, 1px magenta-at-30% border, 13px semibold magenta text; Pale Blush fill on hover; 40% opacity when disabled.
- **Inline actions (category row):** small Pale Blush pill with magenta text that inverts to a magenta fill with white text on hover.

### Cards / Containers
- **Corner Style:** 26px panels in the app (20px on the landing); 16px wells; 24px preview frame.
- **Background:** white panels on canvas; Petal Well for nested groups; tinted status wells (success, danger at 10%) for good/bad examples.
- **Shadow Strategy:** Panel at rest, Lift for floating elements (see Elevation & Depth).
- **Border:** none in the app (cards float on the pastel wash with the Panel shadow); 1px Blush Line on the landing.
- **Internal Padding:** 20px (24px from `md`) for feature cards, 16px for app panels, 12px for wells.

### Inputs / Fields
- **Priority picker (budget form):** a 3-option segmented control (Thấp · Trung bình · Cao) on a Petal Well track; the selected option is a white pill with magenta text and Panel shadow. It replaces a native select so all three choices are visible at once.
- **Chat composer:** a floating white pill with the Panel shadow, borderless 16px input, mic and send as round buttons inside; caret is Bright Orchid.
- **Amount input:** borderless 32px extrabold tabular figure over a 2px Blush Line underline that turns magenta on focus.

### Navigation
- **Landing header:** sticky, 64px, transparent until scrolled, then canvas at 90% with backdrop blur and a Blush Line bottom border. Links 15px semibold Mauve Body, magenta on hover. Below `md` a menu button opens a stacked list with a full-width primary CTA.
- **Screen headers:** transparent over the pastel wash, never a white bar or rule. Tab roots (Streak, Gợi ý) use a large 27px bold title; other screens a 64px row with a 44px white round back button and an 18px semibold title.
- **App bottom nav:** a floating pill dock (white at 92% with backdrop blur and a soft magenta shadow) centred above the safe area. Tabs are 48px icon-only circles on a pale blush fill; the active tab widens into a blush gradient pill with its 13px semibold label sliding in. The add button is a 48px magenta gradient circle in the middle. Tab names stay available as `aria-label` and `title`.

### Category Row
A 40px tinted icon tile (12px radius, tinted by status), the category name (15px semibold), spent / limit right-aligned in tabular 13px, a 6px pill progress bar colored by status, and a 12px note that names the state in words. Rows stack in a white panel with Blush Line dividers.

### Ví (Signature Component)
Since 30/11/2026 Ví is a 3D model built in code with three.js (`components/mascot3d/`): a kiss-lock coin purse with toon shading on height gradients (pink top, MoMo magenta, plum bottom, peach bounce), rim light, an anime highlight and plum ink outlines; gathered fabric under the gold frame, U piping with stitches, hinge rivets, springy kiss-lock beads and a mint card with a chip; Foku-style glossy eyes with layered irises that blink and glance. Limbs are seamless tapered shapes in a deeper plum so they read against the body. Poses per mood: calm waves, worried clasps hands, stressed holds its cheeks, celebrate jumps while the clasp opens and a coin fountain rises. Speaking lip-syncs to the `--lvl` CSS variable. One shared WebGLRenderer draws every instance; offscreen ones pause; static renders per mood (`public/mascot/vi-<mood>.webp`) cover loading and no-WebGL. The older description below is kept for the landing wordmark and history: a single 120-unit SVG: magenta-to-deep-magenta body gradient (#E0218A → primary), plum limbs, gold two-ball clasp (#FFC14D), mint card (#7FDDBF), Plum Ink face. These asset colors live only inside the mascot and the wordmark. Each mood has its own face, arm pose and idle loop: calm breathes (4.2s), worried sways (2.6s), stressed shivers (0.9s) with a sweat drop, celebrate hops (1.1s) with confetti. On mood change the face pops in (360ms, `cubic-bezier(0.16,1,0.3,1)`) and the speech line slides up (420ms). Wherever Ví stands on the magenta band (app and `/demo` header, Streak hero) it sits inside `.vi-halo`: a soft warm-white radial light (core white, clasp-gold rim, fully faded at the edge) that breathes with the calm loop, so the magenta body never melts into the magenta background. Ví sits at 104px in the app header beside a white speech bubble, 28px beside assistant chat bubbles, and inside the landing preview where four real tabs switch the mood. When the adjacent sentence already states the mood, Ví is hidden from assistive tech; otherwise it is labelled "Ví đang …".

### Bottom Sheet and Toast
- **Sheet:** white, 24px top corners, a 40px Blush Line grabber, Plum Ink scrim at 40%; slides up 24px with fade over 320ms.
- **Toast:** 12px radius, Lift shadow, 14px semibold; info is white with a line border, success adds a green check, warning is Plum Ink with white text. Toasts stack under the top safe area.

## Do's and Don'ts

### Do:
- **Do** use the Tailwind tokens (`primary`, `accent`, `canvas`, `heading`, `body`, `line`, `well`, `blush`, status colors) in components; the only literal hex values belong to Ví's asset palette and the wordmark.
- **Do** drive Ví's mood from `moodOf()` and real budget data, and pair every mood with one sentence.
- **Do** pair every status color with a text note and use Caution Orange (not pink) for the 90% state.
- **Do** keep tap targets at 44px and input text at 16px or larger.
- **Do** use two-layer plum-plus-magenta shadows from the four named levels.
- **Do** use emoji only inside copy; icons (flame, trophy, lock) come from `Icon.tsx`.
- **Do** honor `prefers-reduced-motion`: all mascot loops and transitions collapse to near-zero duration.

### Don't:
- **Don't** introduce indigo, navy or any cool accent; the MoMo magenta family is a brand commitment.
- **Don't** base Ví or any illustration on an existing MoMo mascot.
- **Don't** use pure black text or neutral grey shadows; text is Plum Ink or Mauve Body.
- **Don't** use Bright Orchid as a resting fill for buttons or tiles.
- **Don't** repeat the gradient text effect beyond the single hero phrase.
- **Don't** add uppercase tracked labels above headings; headings stand on their own.
- **Don't** present illustrative numbers or sample data without a visible label saying so.

## Change Boundaries (read before refactoring)

This section protects decisions that are easy to undo by accident. Anything listed here changes only after a new entry in `docs/DECISIONS.md` states the new choice and its reason. A refactor that "cleans up" one of these without that entry is a regression.

### Locked decisions
1. **Palette.** MoMo magenta stays the brand. Do not switch to the indigo/navy of the marketlab.vn reference, even when copying more of its layout. The reference supplies layout and type only.
2. **Ví is the status display.** The top of the home screen is Ví plus one sentence, not a table, chart or KPI row. Numbers sit below it. Do not swap the mascot for a chat icon, an emoji or a generic avatar.
3. **Mood logic lives in one pure function.** `moodOf()` and `isFixedCost()` in `shared/src/mood.ts` are the only place that maps budget data to a mood and a sentence. Do not compute mood in a component, in the API or with an LLM. Changing priority (over > 90% > streak ≥ 3 > green), the Bills exemption or the sentences means updating `api/test/mood.test.ts` in the same change.
4. **One 3D model, four moods.** `src/components/Vi.tsx` lazy-loads the three.js model in `components/mascot3d/` with `calm | worried | stressed | celebrate` (decided 30/11/2026, see `docs/DECISIONS.md`). No Lottie, no raster sprite sheets, no other animation library; three.js is allowed only for the mascot. The WebP stills are regenerated from the model whenever it changes. A new mood needs a product reason, a `Mood` type change and tests.
5. **Status colors.** green < 70%, amber 70–89%, caution orange 90–100%, red over. Bills at 90–100% render neutral. The 90% state is never a brand pink.
6. **Demo must never go blank.** `src/demo/client.ts` keeps both paths: online (`/api/demo/clone`, falling back to `demo-login`) and offline (snapshot in the browser). Do not delete the offline path or the "Kết nối lại" banner. When API rules for `statusOf` or reallocation change, update the offline copy in `client.ts` too; when the seed changes, recapture `src/demo/snapshot.ts`.
7. **Each visitor gets a private copy.** The demo clones the seed per session so judges sharing demo1 do not break scene A for each other. Do not go back to a shared `demoLogin('demo1')` on load.
8. **Spec wording is fixed.** Strings from the acceptance criteria stay verbatim, even where they clash with Ví's casual voice: the chat greeting "Xin chào! Tôi có thể tra cứu ngân sách…", the quick replies, "N/20 tin nhắn", the reallocation toast "Đã tái phân bổ … từ … sang … lúc HH:MM", "Hầu hết ngân sách tháng này đã được phân bổ hết", "Bỏ qua tất cả", and the price disclaimer.
9. **Routes.** Public: `/` landing, `/auth` login, `/demo` phone app (`?account=demo1|demo2` deep link); any other unknown path renders `NotFound`. The landing's primary CTA is the real product path (`/auth?tab=register`, or `/dashboard` when signed in); the demo is the secondary CTA. Every route in `src/app/routes.ts` (`/dashboard`, `/suggestions`, `/chat`, `/streak`, `/reallocation`, `/budget/setup`, `/onboarding`, `/transactions`, `/settings`, `/settings/account`) needs a session and redirects to `/auth?redirect=<path>` without one. `src/router.tsx` is the real router (T10) and stays dependency-free; add a screen by adding a row to `APP_ROUTES`, not a second router.
10. **No new UI dependencies.** Icons come from `src/components/Icon.tsx` (hand-drawn, 24 grid, 1.45 stroke, duotone: icons with a solid shape carry a 20% fill of the stroke colour under the line; line-only glyphs such as plus, arrows and chevrons stay single-tone); add a path (and its fill shape) there instead of installing an icon pack. Each icon has its own one-shot gesture (home hops, tag swings, bell rings, flame flickers, plus turns, refresh spins, arrows nudge) that plays only on hover or press of a `.press` control and when a tab or option becomes selected; it never loops and never plays on page load. Icon tiles on light surfaces use `.tile-soft`: a top-left sheen, an inner highlight and a same-hue drop shadow, so the tiles read as soft, slightly inflated objects. Manrope is self-hosted in `public/fonts` with the Vietnamese subset; do not switch back to the Google Fonts CDN.
11. **Truthful landing.** No testimonials, user counts, partner logos, pricing or press. Every sample number keeps its "minh họa" / "Dữ liệu mẫu" label.

### Known gaps (bring these up to the system, not the other way round)
- `RecCard` is on the system since 29/11 (Panel shadow, Blush Line border, 12px radius, text ≥ 11.5px, external-link icon). The suggestions grid (`RecGrid`) should match it if it still differs. Do not add `page`, `ink` or `muted` to new code.
- Streak comes from `GET /api/streak` in both the app and `/demo` and feeds `streakDays` into `moodOf()`. `DEMO_STREAK` in `src/demo/snapshot.ts` stays only for the offline path (Change Boundaries #6).
- The app name "Ví Nhỏ" is temporary and lives in `APP_NAME` (`src/components/Budget.tsx`), the page titles in `src/main.tsx` and `index.html`. Rename in those places only.

### Working notes
- After editing `tailwind.config.js`, restart `npm run dev:web`. The dev server keeps serving the old token set otherwise, and screenshots will show the wrong font and colors.
- Check UI changes at 390×844 and 1440×900, and run scene A end to end: Minh Anh → add 390.000đ to Ăn uống → Ví stressed → apply the first suggestion → toast → Ví worried.
- When a UI part is finished, add a 1–2 sentence entry to `docs/DECISIONS.md`: what was chosen and why.
