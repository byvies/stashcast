# Changelog

A simple record of updates and fixes made to StashCast.

## [v1.4] - 2026-12-26

### Added
- Managers can now edit product details (name, category, cost, stock, and reorder level) and delete products directly from the Inventory page, including an option to remove linked sales history when needed.
- Added a light and dark theme toggle to the landing page navigation bar.
- Added support for uploading Excel (`.xlsx`) sales files alongside `.csv` files, including category mapping and new category creation during import (by MoshuWazuya).

### Changed
- Turned off automatic product creation during sales import by default so typos do not accidentally create RM 0.00 items.
- Updated Store & Forecast defaults in Settings so default forecast horizons and reorder levels now apply on the Dashboard, Forecast, and Inventory pages.
- Updated the workspace font to Outfit and IBM Plex Mono and refreshed styling across pages (including MoshuWazuya's UI updates).
- Refreshed demand forecasts automatically in the background after POS checkouts, sales imports, and inventory restocks.

### Fixed
- Fixed duplicate-date checks during sales import so large histories are checked in pages and error messages inside Inventory modals stay visible.
- Fixed stock updates on POS checkout and Inventory restocking to read fresh database stock first and prevent accidental overwrites.
- Fixed case-sensitive email lookups across the app and backend, cleared AI chat history on logout, restricted `/ask-ai` to Managers, and supported product names containing `/`.

---

## [v1.31] - 2026-12-24

### Changed (by MoshuWazuya)
- Changed the official StashCast logo
- Changed the hero preview image

## [v1.3] - 2026-12-23

### Added
- Managers can now add new Cashier or Manager accounts directly from the Settings page with a temporary password without needing to open the database dashboard.

### Changed
- Upgraded the demand forecasting engine to a faster, more accurate time-series model that better tracks weekly habits, payday surges, recent sales trends and slow-moving items.
- Moved database connection keys into environment settings and removed an unused frontend AI package so the app is cleaner and ready for cloud hosting.
- Updated the Forecast page description to match the upgraded forecasting engine and tightened staff email checks on the backend.

### Fixed
- Fixed an issue where StashCast AI could return blank replies by increasing the response token budget and adjusting how the AI handles reasoning.
- Fixed a forecasting bug where days with zero sales were skipped, stopping slow-moving products from being over-ordered.
- Fixed a storewide history bug so forecasts always look at the past 365 calendar days instead of stopping after 365 individual POS receipts.
- Removed the unused Sign Up button and placeholder links from the landing page navigation bar and footer.

---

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