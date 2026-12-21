# Changelog

A simple record of updates and fixes made to StashCast.

## [v1.2] - 2026-12-22

### Added
- Public landing page with navigation, feature overview, and direct sign-in call-to-action, along with URL-based page routing and Vercel rewrite support.
- Responsive collapsible sidebar layout with mobile drawer support and saved collapse state.
- 3-tier forecasting engine supporting daily, monthly, and yearly sales records, paginated database loading (avoiding the 1,000-row limit), a 3-minute storewide forecast cache, and a `/health` status endpoint.
- Multi-turn chat interface for StashCast AI with conversation bubbles, follow-up memory, session persistence across refreshes, a Clear Chat button, and a live ML Online/Offline indicator.
- Backend security and privacy protections: Supabase token verification on all forecast and AI endpoints, restricted CORS origin handling, accidental email/ID redaction before external AI calls, and removal of unit supplier cost (`cost_rm`) from AI prompts.

### Changed
- Centralized the ML backend URL configuration using `VITE_ML_API_URL` and an authenticated `mlFetch` helper for cloud deployment.
- Unified app styling and light/dark theme tokens across pages, replacing remaining inline styles and cleaning up landing page copy and AI quick prompts to match live features.

### Fixed
- Fixed an uneven whitespace gap beneath the Dashboard category bar chart so both overview charts align evenly on desktop screens.
- Fixed CORS preflight errors across local development ports and replaced raw AI server error messages with cleaner user-facing responses.

---

## [v1.1] - 2026-12-07

### Changed
- Moved page styling into separate CSS files to make future design edits cleaner and easier.
- Updated login handling so closing the browser tab automatically signs the user out.

### Fixed
- Fixed an issue where clicking Logout did not properly clear the session or return to the login screen.
- Fixed an issue where automatic session checks would reset the page the user was currently viewing.

---

## [v1.0] - 2026-11-28

### Added
- First complete working version of StashCast combining the web app and the demand forecasting server in one project.
- Core pages and features: sales overview dashboard, demand forecasting charts, inventory list, automatic category price markup, sales file upload with duplicate date checks, checkout terminal, AI restock chat assistant and account settings with light and dark mode.