# JobsIn design system

Status: approved direction; v0 implementation next. This file is the project-specific UI contract, not a claim that the redesign has shipped.

## Product
Local-first job-search workspace for people and their AI agents. No central account, cloud database, recruitment marketplace or mandatory hosted model. Own-instance data; external model processing must be explicit. Human UI, CLI and MCP share domain operations and truthful task state.

## External guidance actually consulted
- UI UX Pro Max: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill at `16ee3db4d23d249c57e95f25f0517ab1d80ffd1d`; MIT, Next Level Builder.
- DESIGN.md library: https://github.com/voltagent/awesome-design-md at `dd50aa80080529ed23ef8e5a908e3fbd298ce625`; MIT, VoltAgent.
- Read Pro Max `.claude/skills/ui-ux-pro-max/SKILL.md`; ran local search `productivity workspace dashboard --design-system --density 7`, UX keyboard-navigation and React async-cleanup searches.
- Consulted `design-md/linear.app/DESIGN.md` and `design-md/notion/DESIGN.md` for token structure and typography/spacing. These are third-party brand analyses, primarily marketing-page references, not official brand specifications or permission to copy proprietary fonts/logos.
- Local upstream snapshots: `references/design/` (gitignored). No global skill installation, upstream install scripts, external model calls or user-data uploads used for this research. Keep upstream licenses with copied source material.

## Adopt / reject
Adopt Pro Max app-shell structure: persistent navigation, contextual search/filter, scannable primary list, adjacent details; keyboard access, visible focus, explicit labels, inline feedback, responsive layout, reduced motion.
Adopt restrained 1px surfaces and measured type/spacing hierarchy from DESIGN.md references.
Reject generated marketing heroes/KPIs, fake statistics, teal-orange palette, remote font imports, Linear's dark lavender branding, Notion marketing illustrations, heavy animation. Search recommendations are inputs, not authority; map-specific UX hit is irrelevant and excluded.

## Design read
- Artifact: operational browser workspace, not landing page.
- Audience: nontechnical local users and AI-assisted job seekers.
- Mode: redesign-overhaul; preserve data, original job URLs and identifiable state.
- Visual language: warm editorial clarity within a compact productivity shell.
- Dials: variance 4 / motion 2 / density 7 / asset dependence 1 / existing brand fidelity 4.
- View: desktop first for paired list/details, usable on mobile through sequential screens.

## Navigation / primary journeys
1. 今日机会: useful next actions and prioritized opportunities; no fabricated ranking before analysis.
2. 岗位工作台: filterable list + detail/evidence panel + editable communication draft.
3. 求职进展: explicit human decisions and verified delivery outcomes; manual recorded progress is distinct from server-confirmed send.
4. 求职档案: resume, job goals, salary/location preferences and exclusions.
Settings: model, browser, data export, agent connections. Technical task details progressively disclosed.
First-run flow: environment → extension → login → profile → discover. Explain missing prerequisites beside the blocked action.

## Tokens
| Role | Value |
|---|---|
| canvas | #F7F8F5 |
| surface | #FFFFFF |
| secondary surface | #EEF2EC |
| ink | #18231F |
| secondary ink | #526158 |
| border | #DCE3DA |
| primary | #246B50 |
| primary hover | #1B533E |
| on primary | #FFFFFF |
| warning ink/background | #805000 / #FFF4D6 |
| error ink/background | #A32D2D / #FFF0EE |
| focus | #246B50, 2px outline + 2px offset |

Font: existing locally bundled Geist Variable + PingFang SC / Microsoft YaHei / sans-serif. No runtime font CDN. Body 16px/1.55, compact metadata 13px/1.45, labels 14px/1.4, section 20px/1.3, page heading 30px/1.2. Chinese tracking remains normal; tabular numbers for salary and counters.
Spacing: 4,8,12,16,24,32,48px. Controls radius 6px, surfaces 10px; 1px border. Shadow only on transient overlays. Touch hit area 44px where practical, never rely on hover.
Motion: opacity/color/transform 150–200ms; reduced-motion disables decorative transition. No GSAP dependency.

## Layout
Desktop >=1200px: 216px navigation, flexible content; workspace list 360–420px and detail min-width 0, max readable text width 72ch. Header contains contextual actions, not global technical configuration.
Tablet 768–1199px: compact navigation, list/detail split only where readable.
Mobile <768px: one pane, explicit back preserving filters/selection, no horizontal page scrolling. Filter controls wrap or collapse into labeled dialog.

## State and correctness contracts
- Initial, loading, empty, error, offline, permission/login-required, stale and success states are designed, not deferred.
- Real current data only. Prototype examples must be separately labeled demo data, never written into the live database or represented as matches.
- Selection deep-links by job ID; stale requests must not update another job's panel. Abort/generation guards include errors/loading, not just successful responses.
- Analysis shows resume version, job version and freshness; draft must belong to the displayed job and profile.
- Agent operation shows actor, task ID, effect, progress and cancellation capability using the same state as UI.
- Secrets are write-only; display configured/not configured, never return stored API keys.
- Do not equate extension connection, cookie presence and authenticated page validation.
- Do not equate click attempted, pending confirmation and delivered message.

## v0 scope and acceptance
Build isolated `/preview` route first without replacing existing routes or mutating data. Show first-run/empty state from real readiness, a workspace shell and optional explicitly marked demo mode for layout review. User reviews v0 before full visual rollout.
Check desktop 1440x900 and mobile 390x844, keyboard traversal, labels, dialogs, focus visibility, overflow, empty/error states and selected-job continuity. Preserve backend failure evidence; no false full-workflow claims.
