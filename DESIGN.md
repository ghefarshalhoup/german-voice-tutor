# DESIGN.md — einfach reden (Sunrise Clouds & Frosted Glass)

## Visual World

**einfach reden** lives inside a continuous, luminous sunrise sky above a sea of painterly clouds. Instead of cutting between sterile white boxes on a flat grey floor, the sky stays present behind every state of the app while interactive surfaces hover in front of it as frosted translucent glass.

- **Atmosphere**: Golden-hour peach and soft coral sky radiating from a calm central sun; voluminous lavender, periwinkle, and warm rose-rimmed clouds creating real foreground/midground/background depth.
- **Spatial model**: Scroll moves gently *through* the clouds (real multi-plane parallax with genuine RGBA alpha cloud layers), revealing floating frosted-glass surfaces for choosing a path, studying, speaking, and reviewing progress.
- **Copy language**: English for navigation, pathway labels, and UI chrome (*Learn a rule*, *Speak*, *Quick challenge*, *Report*, *Profile*). German stays strictly for German study content, prompts, examples, and spoken transcripts.

---

## Palette (Sampled from the Sunrise Cloud Reference)

Six core semantic roles + one primary accent, with tinted dark-plum neutrals (never flat `#888` grey, never pure `#000` black).

| Role | Token | Value | Use |
|---|---|---|---|
| Sky fallback canvas | `--cloud-sky-top` / `--cloud-sky-mid` / `--cloud-sky-low` | `#f4a694` → `#f9c3a7` → `#c4a9d8` | Fallback sky gradient while plates load and behind seamless seams |
| Primary ink (on glass) | `--ink` | `#231a2e` | Headlines, card titles, primary reading text on glass (contrast > 11:1) |
| Body ink (on glass) | `--ink-body` | `#362b44` | Running text, German prompts, coach prose (contrast > 8:1) |
| Soft ink (on glass) | `--ink-soft` | `#594b69` | Secondary labels, helper text, metadata (tinted warm violet, ≥ 4.8:1 on glass) |
| Sky ink (on open sky) | `--ink-sky` | `#fffaf4` | `Einfach Reden` hero wordmark & top-nav text over open sunrise sky |
| Frosted glass (primary) | `--glass-bg` | `linear-gradient(180deg, rgba(255, 251, 247, 0.72) 0%, rgba(252, 244, 249, 0.38) 100%)` | Active floating cards (Pathway dock, Chat, Worksheet, Report, Profile deck) |
| Frosted glass (elevated) | `--glass-bg-strong` | `linear-gradient(180deg, rgba(255, 251, 248, 0.78) 0%, rgba(252, 244, 250, 0.46) 100%)` | Focused center card, active inputs, selected pills |
| Frosted glass (subtle) | `--glass-bg-soft` | `rgba(255, 249, 246, 0.44)` | Secondary chips, floating nav pill, hover backdrops |
| Glass edge light | `--glass-edge` | `rgba(255, 255, 255, 0.68)` | 1px top specular lip / crisp hairline on glass cards |
| Primary accent | `--accent` | `#a83b3b` | Primary CTA fills, active states, focus rings, key links (rich sunrise terracotta, ≥ 5.1:1 on frosted glass & 5.9:1 with `#fffaf6`) |
| Accent pressed / hover | `--accent-active` | `#8e2e2f` | Hover / active CTA state |
| Accent soft tint | `--accent-soft` | `rgba(200, 90, 83, 0.12)` | Soft active tint inside glass surfaces |
| Feedback semantic | `--ok` / `--warn` / `--err` | `#1f7a55` / `#a96518` / `#be3c3a` | Always paired with ✓ / ✗ / word; never color alone |
| Noun gender hues | `--der` / `--die` / `--das` | `#3a5bb8` / `#a3427e` / `#1e7e77` | Distinct from right/wrong verdicts |

---

## Typography

Two families only (no third decorative face):

1. **Display & German Language — `Newsreader`** (self-hosted via `@fontsource/newsreader`):
   - Hero sky title (`Einfach Reden`): italic, weight 500, `clamp(3.6rem, 6.8vw, 5.5rem)` on desktop, `clamp(2.35rem, 9.5vw, 3.1rem)` on mobile, tracking `-0.025em`, line-height `1.02`, subtle warm directional shadow `0 6px 32px rgba(68, 36, 72, 0.28)` for sky legibility.
   - German words, prompts, examples, and phrases inside cards: regular 400 / medium 500.
2. **Interface & UI Copy — `Plus Jakarta Sans`** (self-hosted via `@fontsource/plus-jakarta-sans`, fallback `system-ui, sans-serif`):
   - Clean humanist geometric warmth matching the friendly sky world.
   - Strict 5-step type scale (floor `13px`):
     - `--text-sm`: `13px` (labels, metadata, timestamps)
     - `--text-md`: `15px` (body, buttons, chat, inputs)
     - `--text-lg`: `18px` (pathway titles, important sentences, German examples)
     - `--text-xl`: `24px` (section / card titles, scores)
     - `--text-2xl`: `clamp(2rem, 3.2vw, 2.75rem)` (secondary display moments)
   - `text-wrap: balance` on headings; `text-wrap: pretty` on body; body measure `45ch–68ch`.

---

## Elevation, Glass & Radii

- **Three elevation levels**:
  - `--e1`: `0 8px 24px -10px rgba(48, 28, 66, 0.14)` (chips, floating nav pill)
  - `--e2`: `0 18px 48px -18px rgba(48, 28, 66, 0.22)` (main hovering glass cards)
  - `--e3`: `0 28px 64px -22px rgba(48, 28, 66, 0.30)` (focused center card / active voice stage)
- **Glass recipe**: `backdrop-filter: blur(22px) saturate(1.25)` + `box-shadow: inset 0 1px 0 var(--glass-edge), var(--e2)` — never stacked double borders, never zero-offset neon halos.
- **Radii**: `--radius-sm: 10px` (controls, inputs), `--radius-md: 20px` (floating glass cards), `--radius-full: 9999px` (pills, orb, round call controls).

---

## Spatial Parallax & Motion Contract

- **Multi-plane Hero depth** (`CloudStage`):
  - **Plane 0 (Sky + Sun plate)**: `translate3d(0, calc(var(--sc-p) * -6vh), 0) scale(calc(1 + var(--sc-p) * 0.04))`
  - **Plane 1 (Midground cloud bank, RGBA alpha)**: `translate3d(0, calc(var(--sc-p) * -14vh), 0) scale(calc(1 + var(--sc-p) * 0.08))`
  - **Plane 2 (Hero HTML title `Einfach Reden` + Sun orb)**: seated *between* Plane 1 and Plane 3; smoothly lifts and fades as foreground clouds rise and part.
  - **Plane 3 (Foreground cloud crests Left/Right, RGBA alpha)**: `translate3d(calc(var(--sc-p) * ±5vw), calc(var(--sc-p) * -28vh), 0) scale(calc(1 + var(--sc-p) * 0.14))` — visible occlusion and near/far separation.
- **Scroll budget**: Tight, purposeful hero travel (`175vh` desktop, `145vh` mobile) — zero dead scroll, zero artificial pinning traps.
- **Motion easing**: Exponential ease-out `cubic-bezier(0.22, 1, 0.36, 1)` for UI transitions; `prefers-reduced-motion: reduce` disables parallax translation and presents a clean, complete static composition with full visual depth.
- **Hard bans**: No cliché "scroll down" arrows or mouse icons, no `01 / 03` section counters, no eyebrow kickers above headings, no em dashes in visible copy, no gradient text, no nested cards, no baked-in text in generated images.
