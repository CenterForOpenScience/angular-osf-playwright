# UI library migration: impact on the Playwright suite

The OSF Angular app is moving off **PrimeNG**. Many of our locators and waits depend on
PrimeNG markup (`p-*` element tags, `.p-*` classes, `data-p-*` / `data-pc-*` attributes),
so this file records what will break, what we're assuming, and how we plan to migrate.
Keep it current while the migration runs; delete it once no PrimeNG references are left.

| | |
|---|---|
| Current library | PrimeNG |
| Target library | **TBD - waiting for the UI team** |
| Rollout | **TBD** (one release, or component by component?) |
| Review date | 2026-12-01 |

## Regenerating the inventory

Line numbers below go out of date as the code changes. Run this again to get a current list:

```bash
grep -rnE "(['\"\`\s(>,]|^)p-[a-z]|\.p-[a-z]|data-pc?-|pv_id|PrimeNG" src tests
```

At review time there were about 175 matches across 27 files (comments included).

## Assumptions

1. **ARIA semantics survive the swap.** Locators that use `getByRole` / `getByLabel` /
   `getByText`, or the app's own `osf-*` elements, will keep working only if the new
   library renders the same roles and accessible names (`dialog`, `alertdialog`,
   `combobox` + `option`, `progressbar`, `checkbox`, `radio`, `button`, `row`). **Check this
   with the UI team** - it decides whether we can switch to role-based locators now.
2. **The `osf-*` component elements don't change.** They are app components, not PrimeNG,
   so they should stay. We use them for scoping (`osf-contributors p-select`,
   `osf-tags-list p-tag`, ...).
3. **PrimeNG workarounds may stop being needed, or need to change.** The datepicker
   mask, carousel clones, select virtual scroller and disabled Save buttons all come from
   PrimeNG. The new library may behave differently (see "Behavioral workarounds" below).
4. **During a gradual rollout, both libraries will be live at once.** Some pages will be
   migrated and others not, and staging (`test.osf.io`) and uat1 may run different
   versions. Shared helpers may need to accept both kinds of markup for a while.
5. **The accessibility baseline will change.** `tests/accessibility.spec.ts` results come
   from the component markup, so expect new and resolved axe violations that aren't
   regressions in the app's own code.

## Risk 1 - silent failures (fix first)

These waits or negative assertions **pass when the element doesn't exist**. Without
PrimeNG they stop protecting anything: they cause flakiness, or let a test pass that
should fail.

| Where | Locator | Effect once PrimeNG is gone |
|---|---|---|
| `src/pages/SearchPage.ts` `waitForResults` (~l.41) | `p-progress-spinner` -> `toHaveCount(0)` | The check that the spinner is gone always passes, so tests read the old result count. Used by almost every search test. |
| `src/utils/index.ts` `waitUntilToastMessageGone` | `p-toastitem` detached + `.catch` | Returns immediately |
| `src/utils/index.ts` `waitForOverlayToDisappear`; `tests/user.spec.ts` (~l.551, 583, 599) | `.p-dialog-mask` hidden + `.catch` | Returns immediately, so the next click can be intercepted by a backdrop that is still there |
| `src/utils/searchCards.ts` (~l.326); `tests/search.spec.ts` (~l.402) | `p-skeleton` detached + `.catch` | The license-loading race comes back (`innerText()` returns `""`) |
| `src/pages/PreprintPage.ts` (~l.774) | rows `hasNot: p-skeleton` | Loading placeholder rows get counted as real rows |
| **`tests/registrationUserPermissions.spec.ts` (~l.327)** | `.p-chip-remove-icon` -> `toHaveCount(0)` | **The test's main assertion** (read-only users can't remove tags) always passes |
| `tests/user.spec.ts` (~l.613) | `getAttribute('data-p-checked') === 'false'` | The value is `null`, so the branch is skipped without any error |
| `src/pages/SearchPage.ts` (~l.112) | `p-accordion-content[data-p-active="true"]` | Times out, but the filter logic is built around this attribute |

How to fix: use a role-based locator (`getByRole('progressbar')`, `getByRole('alert')`,
`getByRole('dialog')`, `getByRole('button', { name: /remove/i })`). Or first assert that
the element **does** appear, so an absence check can't pass on a locator that never
matches.

## Risk 2 - loud failures (will time out)

These fail visibly. They are grouped by component so they can follow the UI team's
migration order. Fill in the **Replacement** column once the target library is known.

| Component | PrimeNG hooks used | Main locations | Replacement |
|---|---|---|---|
| Buttons (class chains) | `button.p-button-success/danger/info/secondary/primary`, `p-ripple`, `p-button-label`, `data-pc-name` | `FilesPage.ts` (l.37-41), `LoginPage.ts` signUpButton, `ProjectDetailsPage.ts`, `RegistrationPage.ts`, `UserPages.ts` (~6), `UserModals.ts` (~8), `projectFiles.spec.ts` (3), `user.spec.ts` (3), `ProjectContributorsPage.ts`, `utils/index.ts` `getUserNameFromHeader` | `getByRole('button', { name })` - no library dependency |
| Dropdown / select | `p-select`, `.p-select-dropdown/-label/-option/-list-container`, `p-selectitem`, `p-multiselect`, `.p-multiselect-filter`, `.p-virtualscroller` | `RegistrationPage.ts` (~12), `RegistriesPage.ts`, `FilesPage.ts`, `UserPages.ts`, `AddonsPage.ts`, `SearchPage.ts`, `user.spec.ts` | TBD (`getByRole('combobox')` + `getByRole('option')` if ARIA is kept) |
| Confirm / dynamic dialogs | `.p-confirmdialog-accept/reject-button`, `.p-dialog-title`, `.p-dialog-content`, `.p-dialog-close-button`, `p-dynamicdialog`, `.p-dialog-mask` | `UserModals.ts` (most of the file), `RegistrationModals.ts`, `UserPages.ts`, `user.spec.ts` | TBD (`getByRole('alertdialog' / 'dialog')` + button names) |
| Chips / tags | `p-chip`, `p-tag`, `.p-chip-label`, `.p-chip-remove-icon`, `.p-tag-label` | `RegistrationPage.ts`, `RegistriesPage.ts`, `FileDetailPage.ts`, `PreprintPage.ts`, `ProjectDetailsPage.ts`, `CollectionsPage.ts`, `SearchPage.ts`, `searchCards.ts`, `search.spec.ts`, `institutions.spec.ts`, `registrationUserPermissions.spec.ts` | TBD |
| Accordion | `p-accordion-header/-panel/-content`, `data-pc-section="toggleicon"`, `data-p-active` | `SearchPage.ts` (~8), `InstitutionsPage.ts`, `CollectionsPage.ts` | TBD (`getByRole('button', { expanded })` + `aria-controls`) |
| Data table | `.p-datatable-tbody`, `.p-datatable-reorderable-row-handle` | `RegistrationPage.ts`, `RegistrationModals.ts`, `PreprintPage.ts`, `registrationSidebar.spec.ts` (drag & drop) | TBD - drag & drop may also need a new technique, not just new selectors |
| Datepicker | `p-datepicker[formcontrolname] input`, `data-p-maskable` | `UserPages.ts` (education/employment) | TBD - recheck `fillDatePickerField` |
| Text / password inputs | `input.p-inputtext.p-component`, `.p-password-input`, `.p-filled`, `p-inputicon` | `SearchPage.ts`, `UserPages.ts`, `UserModals.ts`, `user.spec.ts` | `getByLabel` / `getByPlaceholder` - no library dependency |
| Radio / toggle / tree | `p-radio-button`, `p-togglebutton`, `.p-tree-node-toggle-button` | `UserPages.ts`, `RegistriesPage.ts` | TBD |
| Toast | `p-toastitem`, `.p-toast-message(-success)`, `.p-toast-close-button` | `UserPages.ts`, `utils/index.ts` | TBD (`getByRole('alert' / 'status')`) |
| Card | `p-card`, `.p-card-content`, `data-pc-section="content"` | `UserPages.ts`, `PreprintPage.ts` | Scope by `osf-*` element or heading instead |
| Spinner / skeleton | `p-progress-spinner`, `p-skeleton` | `SearchPage.ts`, `UserPages.ts` (~6), `PreprintPage.ts`, `searchCards.ts`, `search.spec.ts` | TBD (`getByRole('progressbar')`, `aria-busy`) |
| Carousel | `div.p-carousel-item`, cloned edge slide, `aria-hidden` | `LandingPage.ts` | TBD |
| Chart | `p-chart` (Chart.js `<canvas>`) | `src/utils/chartProbe.ts` | Should survive if Chart.js is still used - check |

## Behavioral workarounds to re-check

These handle **how** PrimeNG behaves, not just what it is called. Don't just swap the
selector - check whether the workaround is still needed:

- **Masked datepicker** ignores `.fill()`, so tests type the value instead
  (`fillDatePickerField`, `tests/user.spec.ts`).
- **Disabled Save** on an unchanged form is detected via `data-p-disabled="true"`.
- **Carousel** has an always-present cloned edge slide and sets `aria-hidden` on hidden
  slides (`LandingPage.testimonialButton`).
- **Select virtual scroller**: options outside the scroll window aren't in the DOM
  (`RegistrationPage.ts` ~l.351-358).
- **Dialog mask** intercepts clicks until it is removed (`waitForOverlayToDisappear`).
- **Data table row reordering** uses a PrimeNG drag handle (`registrationSidebar.spec.ts`).

## Recommendations

1. **Confirm the details with the UI team:** the target library, the rollout order and
   timeline, and whether each component keeps its ARIA role / accessible name. Record
   the answers in the table at the top.
2. **Fix Risk 1 before the migration starts.** These need no knowledge of the new
   library, and they protect the suite during the transition.
3. **Move shared components into one helper file** (e.g. `src/pages/components/ui.ts`:
   `confirmDialog()`, `dialog(title)`, `toast()`, `selectOption(host, text)`,
   `chip(name)`, `spinner()`, `waitForOverlay()`). The dialog, dropdown and toast
   selectors are currently copied across ~15 files. With one helper, each component's
   migration is a one-place change, and it can support both libraries while a gradual
   rollout is in progress.
4. **Use library-independent locators whenever we touch a locator** - role / label /
   text / `osf-*` element (as CLAUDE.md already says). Don't swap a `.p-*` class for the
   new library's equivalent class unless there is no other hook.
5. **Check every replacement against the live DOM** using `tests/_debug_inspect.spec.ts`
   (see CLAUDE.md), on each environment, since staging and uat1 may be migrated at
   different times.
6. **Update documentation in the same change:** the PrimeNG notes in CLAUDE.md
   (confirm dialogs, masked datepicker, disabled Save, "stable framework hooks") and the
   README's "Notable differences" sections.
7. **Re-baseline `tests/accessibility.spec.ts`** after each component is migrated.

## Progress checklist

- [ ] Target library and rollout plan confirmed
- [ ] Risk 1 silent failures fixed
- [ ] Shared UI helper file (`src/pages/components/ui.ts`) introduced
- [ ] Buttons
- [ ] Dropdown / select
- [ ] Dialogs
- [ ] Chips / tags
- [ ] Accordion
- [ ] Data table + drag & drop
- [ ] Datepicker
- [ ] Inputs
- [ ] Radio / toggle / tree
- [ ] Toast
- [ ] Card
- [ ] Spinner / skeleton
- [ ] Carousel
- [ ] Chart
- [ ] CLAUDE.md / README updated
- [ ] Accessibility baseline re-checked
- [ ] Inventory grep returns no PrimeNG references
