# Changelog

A simple record of updates and fixes made to StashCast.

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