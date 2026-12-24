# angular-osf-playwright
Playwright testing for angular-osf

# COD Playwright

Playwright/TypeScript migration of the OSF Selenium (pytest) test suite. This is
**stage 1** of the migration: project scaffolding, multi-environment/multi-browser
execution, and a full port of `test_login.py` plus the fixtures and API calls it
(and the wider `conftest.py`) depend on.

## Setup

```bash
npm install
npx playwright install
cp .env.example .env   # then fill in credentials
```

Set `RL_BYPASS_TOKEN` (in `.env` locally, as a repo secret in CI) to send it as an
`X-Bypass-RL` header on every request to OSF hosts (browser traffic and API setup
calls), so the WAF exempts test traffic from rate limiting (429s). Without it, no
header is sent. Never commit the token value.

## Running tests

Environment is selected via `TEST_ENV` (mirrors the old `settings.DOMAIN`), browser
via Playwright's `--project` flag.

| Old (pytest/Selenium)                  | New (Playwright)                              |
|-----------------------------------------|------------------------------------------------|
| `DOMAIN=test4 pytest tests/test_login.py` | `npm run test:test4` / `TEST_ENV=test4 npx playwright test` |
| `DRIVER=Firefox pytest ...`             | `npm run test:firefox` / `npx playwright test --project=firefox` |

```bash
# Environment shortcuts
npm run test:test        # TEST_ENV=test (default when TEST_ENV is unset)
npm run test:test2       # TEST_ENV=test2
npm run test:test3       # TEST_ENV=test3
npm run test:test4       # TEST_ENV=test4
npm run test:uat1        # TEST_ENV=uat1 (uat1.osf.io)
npm run test:prod

# Browser shortcuts
npm run test:chromium
npm run test:firefox
npm run test:edge
npm run test:webkit    # Safari engine (WebKit) - real Safari automation only exists on macOS
npm run test:all-browsers

# Combine env + browser directly
TEST_ENV=test4 npx playwright test --project=firefox

# Just the login suite
npm run test:login

# View the HTML report after a run
npm run report

# Force trace recording for this run, regardless of the config's trace setting (view after with `npm run report` or `npx playwright show-trace`)
npx playwright test --project=chromium --trace on  

# Interactive UI mode (watch/run tests with timeline, DOM, network, console)
npx playwright test --ui

```

Tests are tagged the same way the old suite used pytest markers:
`@smoke` (was `smoke_test`), `@core` (was `core_functionality`),
`@two_minute_drill` (was `two_minute_drill` - the set `two_minute_drill.yml` runs
against prod). Filter with:

```bash
npx playwright test --grep @smoke
```

`dont_run_on_prod` is ported as a conditional `test.skip(settings.PRODUCTION, ...)`
inside a `beforeEach`, so those tests show as *skipped* (not absent) when run
against `TEST_ENV=prod`.

## Accessibility tests

`tests/accessibility.spec.ts` runs automated accessibility scans with
[`@axe-core/playwright`](https://www.npmjs.com/package/@axe-core/playwright), the free,
open-source build of axe-core. axe-core is the engine behind Deque's **axe DevTools**
browser extension, so these scans report the same rule violations as the extension's
free "Full page scan". The scan setup lives in `src/utils/accessibility.ts`.

```bash
npm run test:a11y                                   # Chromium, env from TEST_ENV / .env
TEST_ENV=test npm run test:a11y
npx playwright test --project=accessibility -g "dashboard"
```

The scans run in their own Playwright project, `accessibility` (Chromium). The
`chromium`/`firefox`/`edge`/`webkit` projects ignore `accessibility.spec.ts`, so the
daily and nightly regression workflows (which run `--project=<browser>`) don't
include them yet. A plain `npx playwright test` with no `--project` runs every
project, including this one.

### How the checks work

- **Standard:** WCAG 2.2 level AA. That includes every WCAG 2.0 and 2.1 A/AA rule (axe tags
  `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`). axe's `best-practice`
  rules are not part of WCAG and aren't checked.
- **Pass/fail:** a test fails only on **critical** or **serious** violations.
  **Moderate** and **minor** violations don't fail the test. They are listed in the
  test's `a11y (non-blocking)` annotation in the HTML report.
- **Report:** every test attaches the full axe output (`axe-results.json`). When
  anything is found, it also attaches `axe-violations.txt`, which lists each rule, its
  impact, a Deque help link and the selectors of the offending elements. A failing
  test's error message has the same list.
- **Timing:** each test opens the page through its page object, waits for the page's
  identity element and for its OSF API requests to settle, then scans the whole page.
  Scanning on first paint would check a half-empty Angular page.
- **Browser:** Chromium only. axe checks the DOM, ARIA and computed styles, which
  don't differ meaningfully between engines.
- **Third-party content** (cookie banner, embedded widgets) is currently scanned
  along with the rest of the page. `ScanOptions.exclude` can leave it out later.

### Pages covered

| Logged out | Logged in (`mustBeLoggedIn`, USER_ONE) |
|------------|-----------------------------------------|
| Home (`/`) | Dashboard (`/dashboard`) |
| Login (CAS, `accounts.*.osf.io/login`) | My Projects (`/my-projects`) |
| Sign up (`/register`) | My Registrations (`/my-registrations`) |
| Forgot password (`/forgotpassword`) | My Preprints (`/my-preprints`) |
| Search (`/search`) | Settings: Profile (`/settings/profile`) |
| Preprints landing (`/preprints/discover`) | Settings: Account (`/settings/account`) |
| Registries landing (`/registries/discover`) | Settings: Notifications (`/settings/notifications`) |
| Institutions (`/institutions`) | Settings: Developer apps (`/settings/developer-apps`) |
| Meetings (`/meetings`) | Settings: Personal access tokens (`/settings/tokens`) |

### What these tests catch, and what they don't

They catch issues that can be detected from the rendered markup, for example:
- insufficient color contrast;
- missing accessible names on buttons, links, images and form fields;
- invalid or misused ARIA roles and attributes;
- nested interactive controls;
- broken list or table structure;
- duplicate IDs that are referenced by ARIA;
- a missing page language or title.

They **don't** cover (automated tools find roughly 30-50% of WCAG issues):
- keyboard-only navigation and focus order;
- whether focus is visible and trapped correctly in dialogs;
- screen-reader announcements;
- whether alt text and labels are actually *meaningful*;
- content behind interactions (open dialogs, expanded menus, validation errors), since only the page's initial loaded state is scanned;
- pages that need test data (project, registration and preprint detail pages, collections).

These still need manual testing, for example with the axe DevTools extension's guided
tests, a keyboard and a screen reader.

## Web monitor

`tests/webmonitor.spec.ts` checks that COS's public sites outside the OSF app are up:
[TOP Factor](https://topfactor.org/) (redirects to the TOP Guidelines page on cos.io),
[Lifecycle Journal](https://lifecyclejournal.org/) and
[Metascience](https://metascience.info/). Each site must answer 200, have the expected
page title and show its own content. To monitor another site, add it to `SITES` in the spec.

```bash
npm run test:webmonitor
```

- It runs only in its own Playwright project, `webmonitor`, so the workflows that run
  `--project=<browser>` don't include it. `TEST_ENV` makes no difference to it, and it
  doesn't use the OSF fixtures, so an OSF outage can't fail it.
- It uses Firefox: lifecyclejournal.org is behind Cloudflare, whose bot check blocks
  headless Chromium. If a run is blocked anyway, the test fails with a message saying the
  site could not be checked, which is not the same as the site being down.
- `.github/workflows/webmonitor.yml` runs it twice a day, at 13:15 and 21:15 UTC (or by
  hand from the Actions tab), and puts one line per site (🟢 UP, 🔴 DOWN, 🟡 could not be checked) in the run's summary.
  Every run also sends the same lines to Slack and by email to `REPORT_RECIPIENTS`. In Slack
  each line mentions the site's owner, set in `OWNERS` in `scripts/write-webmonitor-report.js`
  (by Slack member ID - without one the name is plain text and nobody is notified).
- Slack needs the `SLACK_WEBHOOK_URL` repo secret: an incoming webhook created for the channel
  to post to. To change the channel, create a new webhook and update the secret.

## Project layout

```
config/
  environments.ts   # domain map (test, test2, test3, test4, uat1, prod) - port of the `domains` dict in settings.py
  settings.ts        # env-var driven settings - port of settings.py
src/
  api/
    session.ts        # thin JSON:API wrapper around Playwright's APIRequestContext
    osfApi.ts          # port of the api/osf_api.py functions the fixtures below need
  pages/
    BasePage.ts        # port of pages/base.py (Playwright locators auto-wait, so
                        # base/locators.py's WebElementWrapper/Locator machinery isn't needed)
    LoginPage.ts        # LoginPage, Login2FAPage, LoginToSPage, InstitutionalLoginPage,
                        # generic institution login pages, ForgotPasswordPage,
                        # UnsupportedInstitutionLoginPage, GenericCASPage,
                        # CASAuthorizationPage, and the old_login/login/safe_login*/
                        # accept_cookies/logout helper functions
    LandingPage.ts
    RegisterPage.ts
  fixtures/
    index.ts           # port of tests/conftest.py fixtures via Playwright's test.extend
  utils/
    index.ts           # port of the utils.py helpers the above depend on
    searchCards.ts     # search-result card validators shared by profile/institutions specs
    accessibility.ts   # axe-core scan helpers (WCAG 2.2 AA, fail on critical/serious)
tests/
  login.spec.ts         # port of tests/test_login.py
  user.spec.ts          # port of tests/test_user.py
  profile.spec.ts       # port of tests/test_profile.py
  search.spec.ts        # port of tests/test_search.py
  navbar.spec.ts        # port of tests/test_navbar.py
  registrationSidebar.spec.ts  # port of tests/test_registration_sidebar.py
  registrationMetadata.spec.ts # port of tests/test_registration_metadata.py
  registrationUserPermissions.spec.ts # port of tests/test_registration_user_permissions.py
  institutions.spec.ts  # port of tests/test_institutions.py
  preprints.spec.ts     # port of tests/test_preprints.py
  myPreprints.spec.ts   # port of tests/test_my_preprints.py
  myRegistrations.spec.ts # port of tests/test_my_registrations.py
  collections.spec.ts   # port of tests/test_collections.py
  signUp.spec.ts        # port of tests/test_sign_up_user.py
  accessibility.spec.ts # axe-core accessibility scans of the main pages (Chromium only)
```

## Migration status

Sections mirror the checklist in the Selenium repo's `PLAYWRIGHT_MIGRATION_RULES.md`
(`C:\PyCharmProjects\OSF\osf-selenium-tests-develop`). When a section lands here,
tick it in **both** files.

| # | Section | Source (Selenium) | Spec here | Status |
|---|---------|-------------------|-----------|--------|
| 1 | Login | `tests/test_login.py` | `tests/login.spec.ts` | [x] Migrated |
| 2 | User settings | `tests/test_user.py` | `tests/user.spec.ts` | [x] Migrated |
| 3 | Profile | `tests/test_profile.py` | `tests/profile.spec.ts` | [x] Migrated |
| 4 | Search | `tests/test_search.py` | `tests/search.spec.ts` | [x] Migrated |
| 5 | Navbar | `tests/test_navbar.py` | `tests/navbar.spec.ts` | [x] Migrated |
| 6 | Dashboard | `tests/test_dashboard.py` | `tests/dashboard.spec.ts` | [x] Migrated |
| 7 | Collections | `tests/test_collections.py` | `tests/collections.spec.ts` | [x] Migrated |
| 8 | Registration sidebar | `tests/test_registration_sidebar.py` | `tests/registrationSidebar.spec.ts` | [x] Migrated |
| 9 | Preprints | `tests/test_preprints.py` | `tests/preprints.spec.ts` | [x] Migrated |
| 10 | Metadata | `tests/test_registration_metadata.py` | `tests/registrationMetadata.spec.ts` | [x] Migrated |
| 11 | Institutions | `tests/test_institutions.py` | `tests/institutions.spec.ts` | [x] Migrated |
| 12 | My projects | `tests/test_my_projects.py` | — | [ ] Not migrated |
| 13 | My registrations | `tests/test_my_registrations.py` | `tests/myRegistrations.spec.ts` | [x] Migrated |
| 14 | My preprints | `tests/test_my_preprints.py` | `tests/myPreprints.spec.ts` | [x] Migrated |
| 15 | Registration moderation | `tests/test_registration_moderation.py` | `tests/registrationModeration.spec.ts` | [x] Migrated |
| 16 | Registration user permissions | `tests/test_registration_user_permissions.py` | `tests/registrationUserPermissions.spec.ts` | [x] Migrated |
| 17 | Registries | `tests/test_registries.py` | `tests/registries.spec.ts` | [x] Migrated |
| 18 | Sign up | `tests/test_sign_up_user.py` | `tests/signUp.spec.ts` | [x] Migrated |

Progress: **17 / 18** sections migrated.

## Notable differences from the Python suite

- **Cross-browser** is a Playwright `project` (`chromium`/`firefox`/`edge`/`webkit`)
  instead of Selenium `DRIVER`/BrowserStack config. BrowserStack/Remote execution was
  not ported in this stage - only local chromium/firefox/msedge/webkit. `webkit` is
  Playwright's own WebKit engine (a Safari stand-in), not real Safari - real Safari
  automation only runs on macOS.
- **`driver` fixture** is replaced by Playwright's built-in `page` fixture; there's
  no `launch_driver()` equivalent to maintain.
- **Locator waiting**: Playwright locators auto-wait, so page objects expose plain
  `Locator` getters instead of the custom `Locator`/`WebElementWrapper` wait logic
  from `base/locators.py`.
- **`check_credentials`** used to call `pytest.exit()` to abort the whole run on bad
  credentials; here it throws inside a fixture, which fails the current test with a
  clear message instead of aborting the whole run.
- **`login()` / `safe_login()` / `safe_login_short()`** had converged on an
  identical implementation in the Python source (with `login()`'s extra initial
  `goto()` being a redundant double-navigation) - consolidated into one
  implementation, re-exported under all three names.
- **`defaultProjectPage`** fixture returns a minimal `{ page, guid }` stub rather
  than a full `ProjectPage` port - `pages/project.py` (~1600 lines) is a separate,
  much larger page object out of scope for this login-suite stage.
- **OAuth API tests** (`OauthAPI` class in the original) are ported but skipped:
  that class was never actually collected by pytest (its name didn't start with
  `Test`, so it fell outside pytest's default `python_classes` pattern) - it's been
  dormant in the existing suite. Ported for parity, left skipped since it exercises
  real token issuance/revocation.
- Only the fixtures and `api/osf_api.py` functions that `conftest.py`'s fixtures
  actually call have been ported; the rest of `osf_api.py` (~2600 lines total)
  covers pages/tests well outside this stage's scope.
- **Navbar**: the old app had a distinct navbar subclass per service
  (`HomeNavbar`/`EmberNavbar`/`PreprintsNavbar`/`RegistriesNavbar`/etc. in
  `components/navbars.py`), each a flat list of direct links. The current app
  renders one persistent left sidenav shared across every section instead, so
  `src/pages/components/Navbar.ts` is a single class rather than a hierarchy.
  Some items (Registries, Preprints, My OSF, Settings) are dropdown parents now -
  clicking them only expands a submenu, so reaching e.g. Preprints Discover is a
  two-step expand-then-select instead of one direct link click. `test_navbar.py`'s
  `NavbarTestLoggedOutMixin`/`NavbarTestLoggedInMixin` are ported as plain shared
  functions called from each `test.describe` block, since Playwright has no
  class-inheritance equivalent. See `CLAUDE.md`'s "Known-flaky backend endpoints"
  section for a residual click-timing flake on the dropdown items.
- **Profile**: `pages/profile.py`'s `ProfilePage` (tab/filter/sort checks reused from
  `search.spec.ts`'s port of `pages/search.py`) and `SearchPageHelpers` are two
  separate Python objects bound to the same `driver`; since `SearchPage.ts` already
  carries all the `checkFilteringBy*`/tab-link locators, `src/pages/ProfilePage.ts`
  just extends it instead of re-implementing or duplicating them, so one
  `ProfilePage` instance covers both roles. `tests/test_profile.py`'s own
  `_validate_project_card`/etc. module-local helpers (near-identical to
  `search.spec.ts`'s `verify*SearchCard` functions) now live in
  `src/utils/searchCards.ts`, shared with `tests/institutions.spec.ts` (see
  Institutions below); `search.spec.ts` keeps its own copies.
- **Registration sidebar**: `RegistrationPage.ts` (already used by `search.spec.ts` as
  a scoped port of the overview page) is extended in place with the rest of
  `pages/registries.py`/`components/registration.py` this section needs, rather than
  duplicated into a new type - `search.spec.ts`'s existing fields are untouched.
  Metadata/Files/Components/Links/Analytics page objects stay identity-only, since
  `test_registration_sidebar.py` only ever navigates to them and checks `identity` -
  their fuller Python page objects (metadata editing, file browsing, etc.) are out of
  scope here. Two Python dead-code bugs were fixed rather than carried over (matching
  the Section 3 precedent above): `get_authors_list`/`get_affiliations_list` `return`
  from inside their loop in Python, so they only ever yielded the first item -
  `getAuthorsList`/`getAffiliationsList` here return the full list; and
  `RegistrationContributorsPage`'s Python `identity` locator passes an XPath string to
  a CSS `By.CSS_SELECTOR` (never actually matches) - ported as `osf-contributors`
  instead. `test_delete_resource`'s Python assertion also checked for a *lowercased*
  `<h2>` that could never match real markup (an always-true assertion) - ported as a
  real check against the actual (capitalized) resource-type heading. Several
  since-fixed timing races surfaced only under real load and are documented inline
  where fixed: the contributors table, VOL table, and overview license/authors sections
  all render asynchronously after their page's `identity` mounts; the contributors
  search box filters with a debounce (up to ~2s) rather than instantly; and VOL/resource
  delete confirmations are PrimeNG's `p-confirmdialog` (`.p-confirmdialog-accept-button`),
  not the `p-dialog` the Add Contributor/Create VOL modals use.
- **Registration metadata**: ports `TestRegistrationMetadata` (14 tests) - the only
  live class in `test_registration_metadata.py`; `TestFilesMetadata`/`TestProjectMetadata`
  are fully commented out in the Python source and weren't ported. The metadata page's
  cards are each their own Angular component (`osf-metadata-title`,
  `osf-metadata-contributors`, ...) and every Edit opens a named `p-dialog`, so
  `RegistrationMetadataPage` scopes by those instead of the Python `//div[h2[...]]`
  XPaths. The add/remove pairs (contributors, affiliations, subjects, tags) still rely on
  file order against one shared fixture registration, like the Python class. Changes
  from the Python source, all verified live:
  - The Edit contributors dialog's search box doesn't filter the table, so Python's
    `user_permission`/`remove_button` silently acted on the *first* row (the admin
    owner). Rows are now located by contributor name.
  - `remove contributors` only checked the Contributors card, which lists bibliographic
    contributors only - and the previous test already made that user non-bibliographic,
    so the assertion was always true. It now also checks the API contributor list.
  - The API refuses to leave a registration with zero subjects (400, "Registration must
    have at least one subject to be registered"), so with `Business` as the fixture's
    only subject the add/remove subject pair was stuck. `add top level subject` now
    resets the subjects to `Engineering` via the API first
    (`osfApi.updateRegistrationSubjects`).
  - The Resource language select's filter box always shows "No results found"
    (`filterBy="label"` on options that only have `name`/`code`), which looks like an
    app bug. The test scrolls the virtual-scrolled list to the option instead
    (`selectFromVirtualScrollList`).
  - Removing the only funder entry closes the Funding dialog - Python's reopen step is
    kept, with an explicit wait for the dialog to close first.
  - `edit support funding information` no longer fetches its award title/URI/number
    from the SHARE funder index (`get_funder_information`). SHARE staging search can
    hang for minutes, and the values were only used as text to type in. The same values
    every run could also match what an earlier run already saved, so the test could pass
    even if Save did nothing. It now types unique values generated each run. The
    Funder Name dropdown itself searches ROR (`api.ror.org`), not SHARE.
  - Subjects/tags/affiliations save as you toggle them, so the tests wait for that save
    request before reloading instead of reloading straight away.
- **Registration user permissions**: ports all of `test_registration_user_permissions.py`
  - 63 tests, the same count pytest collects. Each Python class is a `describe`; classes
    whose tests log in as different users get a nested `describe` per user, so the login
    in its `beforeEach` runs before the page fixture opens the page. The per-user tests
    stay separate tests that call one shared check helper. The write-user metadata edit
    tests reuse the Registration metadata section's flows, including generated award
    values instead of `get_funder_information` (see that entry). `generateAwardInformation`
    and the save wait (`waitForApiWrite`) moved from `registrationMetadata.spec.ts` to
    `src/utils`, so both specs share them. Changes, verified live on uat1:
  - The contributors filter options' `aria-label`s are untranslated i18n keys
    (`project.contributors.permissions.read`), and the filter comboboxes' names follow
    the picked value. `RegistrationContributorsPage`'s filter helpers now use the two
    filter `p-select` hosts and match options by exact text. Before, they matched a
    substring: `'Read'` picked "Read + Write", which is listed first. This also affects
    `registrationSidebar.spec.ts`, which uses the same helpers.
  - The "non editable functions" tests checked each `p-checkbox`'s `data-p-disabled`
    for truthiness. That attribute is the string `"false"` on enabled checkboxes too, so
    the check always passed. The tests now check `toBeDisabled()` on all three
    Bibliographic Contributor checkboxes, and that no row has a permission combobox
    (Python's "exactly 2 `p-select-dropdown`s").
  - Zero-count checks (Edit buttons, Add Contributor, tag input, subject Remove) first
    wait for the page's data to render, so they can't pass on a half-loaded page.
  - Without edit rights, tags render as read-only `p-tag`s, not the removable
    `p-chip[aria-label]`s editors get, so `write user edit tags` waits for the tag's text.
  - `*_sort_name_z_to_a` asserted *ascending* order after picking Z-A. It only passed
    because Python read the list before the re-sort rendered. It now asserts descending.
    Each sort test picks the opposite option first: the list loads sorted A-Z, and
    re-picking the current option sends no request. It then waits for the files request
    with the matching `sort` param, and polls the rows. The swapped
    "descending"/"ascending" date test names are kept as in Python.
  - Downloads (file menu, detail page, Download As Zip) are checked through Playwright's
    download event and `suggestedFilename()` (the zip is
    `<guid>-osfstorage-Archive of OSF Storage-archive.zip`). Python checked
    `~/Downloads` / BrowserStack instead, same as the Preprints precedent.
  - The Resource language is picked by scrolling the list to `Achinese`, since the
    select's filter box is broken (see Registration metadata).
- **Institutions**: ports all of `test_institutions.py` - 210 tests, the same count
  pytest collects (121 plus one landing-page test per institution; 89 on `test`). An institution's page
  (`/institutions/<id>`) renders the same `osf-search-results-container` component as
  `/search`, so `InstitutionBrandedPage` (`src/pages/InstitutionsPage.ts`) extends
  `SearchPage` the same way `ProfilePage` does. The Python module imported
  `_validate_*_card` from `test_profile.py`; a spec can't import another spec here (its
  tests would register twice), so those helpers moved out of `tests/profile.spec.ts`
  into `src/utils/searchCards.ts`, and both specs import them from there. Other changes:
  - The Python identities (`div[data-test-insitutions-header]`,
    `img[data-test-institution-banner]`) are Ember-era and gone - replaced with the
    `osf-institutions-list` / `osf-institutions-search` components (verified live).
  - `select_institution()` (type the name, click the card) is kept as the
    `institutionPage` fixture, including the `Exoft` substitution on test4.
    `InstitutionsLandingPage.searchFor()` retries the fill until the list actually
    filters: a fill that lands before the list component is ready is silently
    ignored, and clicking "the first card" then opens the wrong institution (seen
    live). The list locator also skips the sub-header's "Read more" link.
  - `verifyUserCard` (shared helper) now waits for each profile tab's own
    `index-card-search` response before reading its count, and allows a tab with
    zero results (withdrawn/spam items count on the card but not on the profile).
    It previously could read the All tab's total instead, and failed on a user whose
    public preprints were all hidden from the profile.
  - Tabs are opened with `SearchPage.openTab()` so the helpers don't read the previous
    tab's results, and the resource-type tests use the named-option fix `search.spec.ts`
    already made (`StudyRegistration` on registrations, `Book` on files/projects).
    Python's projects-tab resource-type check used `==` on the count; it's `<=` here
    because of SHARE's off-by-one facet counts (see `CLAUDE.md`).
  - Users-tab sorting checks the sort request and re-render only, like `search.spec.ts`
    (user cards show no dates).
  - `test_institution_landing_page` is parametrized per institution, like pytest's
    `@pytest.mark.parametrize` from an API call at collection time. Playwright collects
    tests synchronously, so `osfApi.getAllInstitutionIdsSync()` fetches the public
    `/v2/institutions/` list in a short child process, and caches it in an env var so
    workers don't fetch it again.
  - `institution admin dashboard` could not be verified live: no account in `.env` is
    a COS admin on `test` (the dashboard redirects to `/forbidden`, the metrics API
    returns 403). It needs USER_ONE set up as a COS institution admin. Its locators are
    user-facing versions of the Angular XPaths in the Python test. The Python page
    object's Ember `data-test-*` / hashed-class locators were dropped, including
    `click_on_listbox_trigger`.

- **Preprints**: ports all of `test_preprints.py` - 74 tests, the same count pytest
  collects (33 plus `test_detail_page` once per preprint provider, 41 on `test`/`uat1`; the
  three custom-domain tests collect once each as a skipped `[NOTSET]`, as in pytest, since
  no test environment has a custom-domain provider). The provider list is fetched while the
  spec loads, through `osfApi.getPreprintProvidersSync()` (the institutions helper was
  generalized into `getPublicListSync` for this). The Ember-era page objects were replaced
  in `src/pages/PreprintPage.ts`, all verified live on uat1: adding, editing and creating a
  new version of a preprint are one stepper (`PreprintSubmitPage` and its `Edit`/`NewVersion`
  subclasses), withdrawing is a dialog on the detail page, and a moderator gets the same
  detail page with `?mode=moderator` and a "Submit your decision" dialog. The moderation
  queue opens each preprint in a new tab, and the test now checks that the opened tab is the
  preprint it just created. Other changes:
  - The edit form renders empty and then fills in the saved values. A title typed before
    that is overwritten and the old title saved (seen on a new version's edit page), so
    `PreprintEditPage.openLoaded()` waits for the form first.
  - Steps are matched by their headings: Supplements is "Supplements (optional)", the
    Review step starts with "Consent To Publish", and "Edit And Resubmit" has a File step
    that a plain Edit doesn't (Python's five Next clicks).
  - `get_preprint_downloads_count` read the primary file's `extra.downloads`, which doesn't
    change when the preprint is downloaded from its page (stayed 0 on uat1 while the page
    went from 1 to 2). The page shows `metrics[downloads]`, so the API helper reads that now.
  - `test_preprint_detail_page` searched for the environment's host, because all test
    environments share one SHARE server. The app now filters every search by environment
    itself (`cardSearchFilter[accessService]`), and the host text returns no results, so
    that search was dropped.
  - A rejected preprint opened logged out now goes to the app's "forbidden" page, not a
    404 page. The test checks for that page instead of `PreprintPageNotFoundPage`.
  - The API returns `is_published: null`, not `false`, for a withdrawn preprint. Python's
    `assert not` accepted that, so the published flag is compared by truthiness here too.
  - The decision dialog shows one text box whose label depends on the decision ("Reason
    for denial" when declining a withdrawal, not Python's `withdrawalJustification`).
  - `test_download_new_version_preprint` checked that `~/Downloads/osf selenium test file
    for preprints.txt` was modified today - a file the test never downloads (it uploads
    `selenium_preprint_test.txt`), so any earlier download that day passed it. It now
    checks the downloaded file's name through Playwright's download event.
  - Python's contributor checks were vacuous: `get_authors_list` returned after the first
    author, `test_add_contributors` only asserted inside `if name == new_user`, the
    review-page checks just `break`, and `test_reorder_contributors` compared against a
    table that isn't on the detail page (always `None`). They now check the contributor is
    on the Review step and the detail page, and that the moved contributor is listed first.
    `test_verify_preprint_details` now opens every author's profile, not only the last.
  - Dates are compared as "Month D, YYYY" in the local timezone, which is how the app
    shows them, rather than as the API's UTC date.
  - The API setup helpers wait until their own writes are visible (`waitUntilVisible` in
    `osfApi.ts`): on uat1 an `accept` right after `submit` was refused once with "Cannot
    trigger accept from state initial", and WaterButler answered 404 "Guid not resolved"
    for a just-created preprint.
  - `project_with_file_reg` is only used by `create new preprint cancel upload from
    computer` now - the other tests that requested it had its use commented out in Python.
    `test_create_preprint_from_landing`'s `finally` only looked up a supplemental-project
    guid and did nothing with it, so it wasn't ported; the test now waits for the
    Supplements step after its last Next click. `wait_until_page_ready`, the footer
    `scrollIntoView` calls and the `time.sleep`s were dropped per the migration rules.
  - The workflow, moderation and overview tests get a 180s budget
    (`LONG_FLOW_TIMEOUT_MS`): each walks several multi-step forms with several API calls.
  - Branded-provider tests still run on production only, so they were checked against
    uat1's discover pages (results, the detail tab, "No results found.") but not run.
    See `CLAUDE.md` for an intermittent moderator-page failure in the withdrawal-request
    tests.

- **My preprints**: ports all of `test_my_preprints.py` - 6 tests, the same count pytest
  collects. `MyPreprintsPage` lives in `src/pages/PreprintPage.ts` (Python kept it in
  `pages/preprints.py` too); the create test reuses the `PreprintSubmitPage` stepper from
  the Preprints section. All locators were checked live on `test`. Changes:
  - Filtering, sorting and paging reload the table from `/v2/users/me/preprints/`, and
    the old rows stay up until the new ones render. Python waited for skeleton rows and
    spinners and slept. `MyPreprintsPage.filterBy()`/`sortBy()` instead capture that
    request's response through `page.route` and wait until the table shows its titles.
    Reading the body afterwards with `waitForResponse` failed once on Chromium ("No data
    found for resource").
  - The sort checks asserted that `th[psortablecolumn] svg` was displayed - an icon that
    is there in every sort state, so it proved nothing. The tests now check the column
    header's `aria-sort` (`ascending`/`descending`), then the order of the rows as before.
  - `create preprint on my preprints` checked `PreprintLandingPage` right after opening
    My Preprints and clicked an "Add a Preprint" button it located by hand. The test now
    clicks My Preprints' own "Add a Preprint" button and goes on from the provider page.
    Unlike `create preprint from landing`, it submits the preprint and checks the detail
    page's title, as Python did. The `finally` that deletes a supplemental project is
    kept, with the logged-not-raised cleanup pattern; the test doesn't add one, so it
    normally finds nothing. Python's `test1` provider (`Selenium Pre-moderation`) isn't
    ported because this project has no `test1` environment.
  - The unused `create_single_preprint` fixture wasn't ported. The preprints the tests
    create are left in place, as in Python: a submitted preprint can't be deleted
    through the API.
  - `get_modified_dates_from_table` is ported into `BasePage` as
    `getModifiedDatesFromTable()`, ready for the My Projects/My Registrations sections.
- **Registries**: ports all of `test_registries.py` - 44 tests, the same count pytest
  collects on uat1 (12 plus one Discover page test per registration provider, 32 on
  uat1). The provider list comes from `osfApi.getRegistrationProvidersSync()` at
  collection time, like the Preprints providers. New page objects are in
  `src/pages/RegistriesPage.ts`. The Files page checks (download, zip, the four sorts)
  moved from `registrationUserPermissions.spec.ts` to `src/utils/registrationFiles.ts`,
  so both specs share them. Changes, verified live on uat1:
  - Every Python `identity` here was an Ember-era hook that's gone from the app. They
    were replaced with the Angular components (`osf-registries-provider-search`,
    `osf-new-registration`, `osf-registries-metadata-step`, `osf-review`) and the
    Summary step's labelled textbox.
  - Branded Discover pages now live at `/registries/<id>/discover`. Python's test passed
    without checking anything for a provider whose `branded_discovery_page` is false. It
    is now skipped for those providers (`characterlabregistry`, `osf` on uat1), so the
    report shows that nothing was checked.
  - `search results exist`: the test already starts on the registries landing page, so
    Registries > Discover in the sidenav doesn't change the URL. It clicks the two items
    directly; `Navbar.clickRegistriesLink()` waits for a URL change.
  - `detail page`: Python's "skip withdrawn registrations" selector matched every card's
    title link, so it never skipped anything. The test opens the first result, as Python
    did. It now waits for the search and sort responses instead of sleeping.
  - `subjects sort order`: the subject tree items are scoped to the Subjects card. The
    Python `li[role="treeitem"]` also matched the sidenav's tree items. The test now also
    requires at least two subjects, so an empty list can't pass as "sorted". The draft is
    deleted after the test; Python's fixture never cleaned it up (its docstring assumed
    the draft went away with a project, but the draft has none). The unused
    `default_project` dependency was dropped.
  - `submit no project registration` stays skipped, as in Python. The Add New page now
    has a required "I understand and confirm..." checkbox before Create draft, and the
    Summary step's URL is `/1` (was `/1-summary`). Its locators were checked live up to
    the Register dialog, without submitting, because a submitted registration can't be
    deleted.
  - `file detail page` stays skipped (ENG-9640). The MD5/SHA-2 copy buttons are only
    checked for visibility now. Python compared the OS clipboard (tkinter) with a
    `data-clipboard-text` attribute that the Angular buttons no longer have. A
    registration's Keywords tab shows no tag input on uat1, so the tag step would fail
    if the test were re-enabled.
  - Python's `sort_name_z_to_a` asserted ascending order, the same bug as in Registration
    user permissions. The shared helper asserts descending. The swapped
    "descending"/"ascending" date test names are kept as in Python. Downloads are
    checked through Playwright's download event, not `~/Downloads`.
  - The unused `files_list_page` fixture (My Registrations > View > Files) wasn't ported.

- **Dashboard** (`tests/dashboard.spec.ts`) ports `test_dashboard.py` in full: 4 tests, the
  same as pytest collects (the 3 Home Landing Page tests and `popular pages load`). The
  `TestDashboardPage` and `TestProjectList` classes are fully commented out in Python, so
  they weren't ported. Changes, verified live on uat1:
  - The home page has two PrimeNG carousels (testimonials and OSF integrations) with the
    same indicator labels and slide `aria-label`s. Python's unscoped selectors happened to
    hit the testimonials one first, and `div.p-carousel-item[aria-label="0"]` also matched
    PrimeNG's always-present cloned edge slide. `LandingPage.testimonialButton(i)` /
    `testimonialSlide(i)` are scoped to the "What Others Are Saying" section and match a
    slide only while it is current (role `group`, not `aria-hidden`), so "slide N is gone"
    is a real check. `scroll_into_view` was dropped (Playwright scrolls on click).
  - `learn more`: the cos.io tab is checked with Playwright's popup event. It doesn't wait
    for cos.io's `load` event, which can take longer than the navigation timeout, so it
    doesn't use `clickExpectingPopup`. `COSProductsPage`'s identity is the "Take me to OSF"
    link by role.
  - `popular pages load` is production only, as in Python, so it's skipped elsewhere and
    hasn't been run. Python reused the previous page object (or crashed on the first item)
    for an entry with an unknown type. Such an entry is now recorded as a failure and
    skipped.

- **Collections** (`tests/collections.spec.ts`) ports `test_collections.py` in full: 38 tests,
  the same as pytest collects on uat1 (12 `TestCollectionSearch` tests +
  `TestCollectionDiscoverPages.test_discover_page` per collection provider that allows
  submissions, 26 on uat1, fetched at collection time with
  `osfApi.getCollectionProvidersSync()`). `TestCollectionSubmission` (its only test is
  commented out) and `TestCollectionModeration` (fully commented out) aren't collected and
  weren't ported. Page objects are in `src/pages/CollectionsPage.ts`; the discover page
  renders the same search component as `/search`, so `CollectionDiscoverPage` extends
  `SearchPage` and reuses its filter/sort helpers. Changes, verified live on uat1:
  - The discover page's identity is `osf-collections-discover`. Python's
    `div[data-test-provider-branding]` and navbar-title branding are gone; the provider's
    name is now checked in the page's `h1`. The `loading_indicator.here_then_gone()` wait
    was dropped, per the migration rules.
  - Collection metadata filters (Status, Program Area, and on uat1 "Collected Type",
    "School Type", ...) are now generic accordion filters titled with the field name,
    with the shared `any-of` multiselect. Python's `#status` / `#programArea` ids are gone.
    Cards don't show those fields, so the status/program area filter tests check the
    applied-filter chip ("Status: <option>") where Python looked for a `<span>` with that
    text. uat1's `iafns` has neither filter (nor Funder), so those 5 tests skip there, as
    in Python. The 4 Status/Program Area checks were verified on uat1's `ibdgcb` (Status)
    and `uremethods` (Program Area). Those options have no "(N)" count, so
    `CollectionDiscoverPage` overrides `getRecordName` to make the count optional, as
    Python's `get_record_name` did. `SearchPage`'s version waits for a count and would
    time out. test.osf.io (`ibdgc`) wasn't reachable during the port, so they haven't run
    there.
  - `skip_test_if_filter_not_present` waited 25s for the filter. The port waits for the
    filter panel to render first and then for the filter, so a missing filter isn't
    confused with one that hasn't rendered yet.
  - The search test's `settings.DOMAIN in ('test4')` was a substring check on a string,
    so `test` searched for "Test" too; kept as-is.

- **Registration moderation** (`tests/registrationModeration.spec.ts`) ports
  `test_registration_moderation.py` in full: 38 tests, the same as pytest collects (3
  moderator tests, 12 Pending and 16 Submitted sorting tests, 7 notification settings
  tests), all on the `egap` registry as in Python. Page objects (`ModeratorDashboardPage`,
  `ModeratorSettingsPage`) are in `src/pages/RegistriesPage.ts`. Changes, verified live on
  uat1:
  - The add -> edit -> remove moderator tests and the Daily -> Never -> Instant
    notification tests depend on each other's state, so those two `describe`s use
    `mode: 'default'` (in order on one worker, without skipping the rest after a failure,
    as pytest did).
  - The sort select, permission select and notification selects have untranslated i18n
    keys as accessible names (`moderation.sortOption.newest`, ...), so options are
    matched by visible text. The notification selects' `aria-label` hides their
    `<label for>`, so `getByLabel` can't find them; they're located by id, as in Python.
  - Lists are read after their own API response (`/providers/registrations/egap/...`
    with `sort=`, `/moderators/`), and permission/notification changes wait for the
    save request, instead of `wait_until_page_ready`. Each card's date line comes from a
    separate `/registrations/<id>/actions/` request fired after the list renders, so
    `waitForSubmissions` also waits for those before dates are read. Re-picking the
    default "Date: newest to oldest" sends no request, so that case doesn't wait for one.
  - The dashboard redirects to `/moderation/pending` and loads the Pending list on its
    own, so `open()` waits for that load, and list waits match the request the click
    sent (a response-based wait used to pick up the still-in-flight Pending list after
    switching to Submitted). uat1 sometimes fails a card's `/actions/` request
    (`net::ERR_FAILED`); that counts as settled, and the card shows no date.
  - Date checks fail if no card showed a readable date, rather than passing on an empty
    list as Python did.
  - Clicking the toggle that's already pressed (Public, Pending) unpresses it and empties
    the list, so the tab's default toggle is never clicked, as in Python.
  - Sorting tests with no submissions are now `test.skip`ped (Python printed "No ...
    found" and passed). On uat1 that's Pending Withdrawal and Rejected (8 tests).
    Registrations without review actions show no date; their cards are left out of the
    date check, as in Python.
  - Title order is checked with an ICU collator that ignores case, spaces and punctuation,
    which is how the API sorts ("[Test] EGAP Test 3" sorts as "testegaptest3"). Python's
    lower-cased code-point comparison disagrees with the API on uat1's data, but never
    failed because of the title-reader bug below.
  - Python bugs fixed rather than carried over: `get_titles_from_page` used an absolute
    XPath inside the card loop, so it returned the first card's title for every card
    (every title sort check passed vacuously); `get_all_dates` "paginated" by clicking the
    first page-number button; four "oldest to newest" tests (pending, pending updates,
    submitted, withdrawn) asserted the same order as "newest to oldest"; and
    `test_user_settings_link` re-opened `/settings/notifications` itself before asserting
    the URL, so it passed whatever the link did.
  - The settings page heading is "Configure reviews notification preferences" in the DOM
    (CSS capitalizes it on screen).
- **Sign up** (`tests/signUp.spec.ts`) ports `test_sign_up_user.py` in full: 1 test, the
  same count pytest collects (`TestRegisterPage::test_create_user`, inherited from
  `tests/generic.py`'s `CreateUserMixin`).
  - It skips on production and on `test` (real reCAPTCHA there), as in Python, and on
    `uat1`, which has a real reCAPTCHA too.
  - The `SignUpForm` component is folded into `RegisterPage` (`src/pages/RegisterPage.ts`).
    Every field's `<label>` is `for=`-linked to its input, so the fields (including Given
    Name/Family Name, which Python found with an inline XPath in the test) use `getByLabel`.
    The Terms of Use checkbox, Sign Up button and success heading use `getByRole`.
  - The reCAPTCHA checkbox is reached through `frameLocator('iframe[title="reCAPTCHA"]')`
    and clicked only if `aria-checked` is "false", as in Python. Python's `sleep(2)` after
    it isn't ported: the Sign Up button stays disabled until the form (including the
    reCAPTCHA control) is valid, and Playwright's click waits for it to be enabled.
  - `fake.password(length=8, special_chars=..., digits=..., upper_case=..., lower_case=...)`
    is `generatePassword()` in the spec: 8 characters with at least one of each class.
  - The form locators were checked live on uat1. The reCAPTCHA click and the actual sign-up
    weren't run during the port (it creates a real account), so the full flow is unverified.
- **My registrations** (`tests/myRegistrations.spec.ts`) ports `test_my_registrations.py`
  in full: 8 tests, the same count pytest collects (2 `TestMyRegistrationsPageEmpty`, 2
  `TestMyRegistrationsUserTwo`, 2 `TestMyRegistrationsDraftTab`, 2
  `TestRegistrationsVersioning`). Each Python class is a `describe`; the versioning tests
  update the same registration, so that `describe` uses `mode: 'default'` and skips on
  production, as in Python.
  - `MyRegistrationsPage` (`src/pages/BrowsePages.ts`) locates the Drafts/Submitted tabs
    and their panels by role (each `tabpanel` is named after its tab). The Drafts panel
    loads its cards only when its tab is clicked (`?tab=draft` lands on Submitted), so
    `openDraftsTab()`/`openSubmittedTab()` click the tab and wait for a card or the empty
    message.
  - The update flow's pages are `RegistrationJustificationPage`/`JustificationReviewPage`
    in `src/pages/RegistriesPage.ts`. Their old identities (`data-test-link-back-to-registration`,
    `#JustificationPageLabel`) are gone; `osf-justification-step`/`osf-justification-review`
    are used. The Delete Draft Update confirmation is an `alertdialog`.
    `RegistrationPage` gained `narrativeSummary`, `updatesDropdown`, `updateButton` and
    `waitForOverview()`; `DraftRegistrationReviewPage` gained `summary` and `requiredError()`.
  - Python bugs fixed rather than carried over: `test_drafts_tab`'s `draft_registration_title`
    was the Drafts tab itself, so it never opened a draft (now the first draft's Edit
    button, which opens its metadata step); `public_registration_title`
    (`button.p-button-primary`) first matched the header's "Add a Registration" button
    (now the first card's View button); and both Draft Tab tests clicked the first Review
    button on the tab, whatever draft that was. They now pick the newest card with the
    draft's title and check the Review URL has the draft's id.
  - `test_draft_registration_without_project_review_button` checks the draft shows its
    project's description. Python asserted 'QA Selenium Testing', the description of the
    existing "Default OSF Test Project" its fixture reused; the Playwright fixture creates
    its own project ('AQA test description').
  - Drafts are now deleted after each Draft Tab test (Python left `create_single_draft_registration`'s
    draft behind). A versioning test that stops before submitting or deleting its update
    deletes the in-progress update through the API (Python had unused helpers for this),
    since a leftover update blocks the next "Update".
  - Verified on uat1 (6 of 8 pass). `My Registrations Page Empty` (2 tests) couldn't be
    run: USER_TWO's login in the local `.env` is rejected. The versioning workflow test
    submits a real update to "Angular Selenium Test Registration [PUBLIC] (Versioning)"
    every run, as Python did.

## Next steps
