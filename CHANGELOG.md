# Changelog

A simple record of updates and fixes made to StashCast.

## [v1.2] - 2026-12-22

### Added
- New public landing page with a feature overview, sign-in button, and cleaner page links (by MoshuWazuya)
- Smarter demand forecasting that works with daily, monthly, and yearly sales records, handles larger sales histories smoothly and loads faster.
- Upgraded StashCast AI chat with message bubbles, follow-up memory, saved chat on refresh, a clear button and a live online/offline status indicator. (by MoshuWazuya)
- Stronger security and privacy: forecasting and AI features now require a signed-in account, sensitive details are kept out of AI prompts and server access is limited to approved sites.

### Changed (by MoshuWazuya)
- Complete UI redesign across the app, adding a collapsible sidebar, mobile menu and cleaner light and dark themes.
- Updated landing page text and AI quick prompts to accurately match live features.
- Simplified how the web app connects to the forecasting server so it is ready for online hosting.

### Fixed
- Fixed an uneven empty space under the Dashboard category chart so both charts line up neatly.
- Fixed local connection issues between the web app and forecasting server and replaced technical AI errors with clearer messages.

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