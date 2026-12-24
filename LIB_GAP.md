# Library gaps

Verified against the published `@20baht/ui`, `@20baht/angular`, `@20baht/engine` and
`@20baht/strict` **0.3.47** (with `@20baht/dashboard` **0.2.8**), `@20baht/element` **0.1.1**, on
2026-11-28. None of those is open. The two found on 2026-11-30 against **0.3.52** while adding the
weekly usage pace (the first two Resolved below) were answered in **0.3.53** (`@20baht/dashboard` **0.2.9**), which
the app is on. The thirty-three after them were resolved before: one in 0.3.47
(`registered-element`'s `perComponent` no longer passes a component that imports a type of the
library), two in 0.3.46 (a form loads four field elements only when it has such a field; elements
checked page by page), one in 0.3.45 (a directive of the Angular adapter is a module of its own),
six in 0.3.44 (the per-element stylesheets, and five in the types the Angular adapter and the
engine give, found by taking every `$any($event)` out of the templates and reading each form's
data as `FormValues`).
Four were resolved in 0.3.43, all found while registering only the elements the app draws
(`<baht-form>` brings `schedule` and `cron`; `@20baht/strict` flags the whole library imported,
reads its field elements from the engine, and fails on a drawn element nothing registers), two in
0.3.42 (a theme switch that lands at once, a chart series' own colour for every series), six in
0.3.41 (a workflow step's own label, a new definition that keeps the run, hidden fields, an alert's
actions, an app's field type named and framed through `@20baht/ui`, segmented-nav items that keep
their width), four in 0.3.38 (a `schedule` field type, `baht-cron`, the app shell's fold button,
`clock` and `bot` icons).

Five are open, found on 2026-12-25 against `@20baht/ui` and `@20baht/angular` **0.9.17** and
`@20baht/live` **0.1.7** while fixing the web review's findings (the five below). Each is worked
around in the app; none blocks it.

## Open (`@20baht/ui`): `<baht-comments>` shows a comment as plain text and empties its box before the host has stored it

Affected: `<baht-comments>`; owner: `@20baht/ui`.

**Is.** A comment's `body` is drawn as text (`white-space: pre-wrap`). kammacron's agents write
their comments in markdown, with the screenshots they upload (`![…](/files/12)`), so a person read
the source. And `baht-submit` clears the box at once: when the server refuses the comment (it is
down, the session ran out), what was written is gone. The element has no `draft` / `value`
property to put it back with, and nothing says a draft is being written, so a host cannot ask
before closing the dialog either.

**Worked around with.** The card's discussion is the app's own list and box
(`apps/web/src/app/modules/board/card-dialog.component.html`): each comment through
`<baht-markdown-view>` with the same-origin image rule, and a one-field `<baht-form>` that is
reset only once the comment is stored.

**Asked for.** A `format: 'markdown'` (with `allowImage`, as `<baht-markdown-view>` has) or a
renderer for the body; and a box the host owns: a `draft` property with `baht-draft-change`, and
either a cancelable `baht-submit` or the box kept until the host says the comment is in
(`busy` going false after `entries` grew).

## Open (`@20baht/ui`): a new `value` on a form with unsaved edits makes it clean

Affected: `<baht-form>`; owner: `@20baht/ui`.

**Is.** Setting `value` keeps the edits to the keys the new value does not change (as documented),
then takes the form as it is, edits included, as the clean state: `dirty` goes false and
`baht-dirty-change { dirty: false }` fires while the edits are still in the boxes. A page that
reloads its record after another save (project settings: the playbook saved, the project resumed)
lost its save bar and its leave-page question with the edits unsaved.

**Worked around with.** `ProjectSettingsComponent` does not hand the form a reloaded project
while the form is dirty: it waits for Save or Discard
(`apps/web/src/app/modules/settings/project-settings.component.ts`).

**Asked for.** After a new `value`, the clean state is the new value; edits that were kept stay
edits, and `dirty` stays true.

## Open (`@20baht/ui`): `<baht-form>`'s `reset()` empties the form instead of going back to its `value`

Affected: `<baht-form>`; owner: `@20baht/ui`.

**Is.** `reset()` sets `value` to `{}`: every box is emptied, not put back to what the form was
given. A host that binds `[value]` to a signal sees no change on its side, so nothing is handed
over again: Cancel on a card and Discard in project settings left an empty form. `reset()` has no
doc line in the element's types to say which of the two it does.

**Worked around with.** After `reset()` the host hands the same data over again as a new object
(`cancel()` and `dropDraft()` in `card-dialog.component.ts`, `discard()` in
`project-settings.component.ts`).

**Asked for.** `reset()` goes back to the `value` given (or a `discard()` that does), and says so
in its doc.

## Open (`@20baht/ui`): a form modal and a workflow do not say when they hold something typed

Affected: `<baht-form-modal>`, `<baht-workflow>`; owner: `@20baht/ui`.

**Is.** Neither has a `dirty` property or a `baht-dirty-change` of its own, so a host that wants
to ask before Escape, × or the scrim throws the entry away has to work it out. The inner
`<baht-form>`'s `baht-dirty-change` does bubble out of `<baht-form-modal>`, but the Angular
directive relays only the element's own events, so the template listens to the DOM event by name.

**Worked around with.** `modalDraft` (`apps/web/src/app/shared/draft.ts`): the new-card modal
takes `(baht-dirty-change)` from inside the modal, the two wizards count any `bahtDataChange`
since they opened as something typed.

**Asked for.** `dirty` and `baht-dirty-change` on both, and on the Angular directives.

## Open (`@20baht/live`): a write refused with 401 does not reach `onUnauthorized`

Affected: `liveClient`'s `mutate`; owner: `@20baht/live`.

**Is.** The stream calls `onUnauthorized` when the server refuses its cookie; `mutate` sends its
own `fetch` and only throws `LiveMutationError(401)`. A write through the live client (a card
moved on the board) is also past the app's HTTP interceptor, so a session that ran out showed
"the write answered 401" and left the person on the page.

**Worked around with.** `LiveService` wraps the client's `mutate` and ends the session on a 401
(`apps/web/src/app/services/live.service.ts`); `describeError` reads the error's `body`.

**Asked for.** `mutate` calls `onUnauthorized` on a 401 as the stream does; and a
`LiveMutationError` whose `message` is the body's `message` when it has one.

## Resolved (`@20baht/engine`, `@20baht/ui`): a form cannot disable one field from another's value

Affected: `FormDefinition`, `<baht-form>`; owner: `@20baht/engine` / `@20baht/ui`.

**Was.** Rules (`enable`, `disable`, `show`…) live only on a `WorkflowDefinition`; a
`FormDefinition` has no `rules`. Settings → Worker → Usage pace wants "% of the week" disabled
until "Limit kammacron's pace" is ticked, in one plain form. The field elements cannot be placed by
hand instead: `bahtui/no-hand-placed-field` (rightly) refuses `<baht-checkbox>` and
`<baht-number>` outside a form. The 20baht MCP's `evaluate_rules`, given a form with `rules`,
answered `ok` with no warning and every field enabled: the key is dropped, not refused.

**Worked around with.** `UsagePaceComponent` (`apps/web/src/app/modules/settings/usage-pace.component.ts`)
works out the state itself and hands it to the form's `fieldStates` input
(`{ claude_percent: { enabled: false, … } }`), from the rows it keeps of the form's `bahtChange`.

**Asked for.** `rules` on a `FormDefinition`, with field refs of that form (`claude_enabled`, or
`<form_name>.claude_enabled` as a workflow writes them), run by `<baht-form>` as a workflow step's
are. Until then, a form's unknown `rules` key a warning from `parseSchema` and `evaluate_rules`.
When it ships: the rule goes in `paceForm`, and `fieldStates` / `state()` go.

**Answer (0.3.53, 20baht-ecosystem#196).** Not taken: a form that needs rules is a one-form
workflow by decision (20baht NOTES, FORM-1..5). Make `paceForm` a workflow (`{ workflow_id,
forms: [{ ...paceForm, order: 1 }], rules }`, refs `Pace.claude_enabled`), draw it with
`<baht-workflow chrome="none">`, call its `validate()` from the page's own button, and on the
server `validateSubmission(workflow, body, registry, locale, { form: 'Pace' })`. What was
missing is now said: `schemaWarnings` and the MCP's `evaluate_rules` warn on a form's `rules`
with that way out.

**Here now.** `paceWorkflow()` is that one-form workflow: a rule an agent enables or disables
`<agent>_percent` from `Pace.<agent>_enabled`, drawn with `<baht-workflow chrome="none">`; Save calls
its `validate()` first, Discard writes the saved rows back with `setValue()`. `fieldStates` and
`state()` are gone. The server keeps checking the quota with its own route schema
(`weekly_target` 0.05 to 1): what it is sent is `{ quota: { claude: … } }`, not the form's data, so
`validateSubmission` has no body of that form to read.

## Resolved (`@20baht/ui`): a meter has one marker

Affected: `<baht-meter>` (`expected`); owner: `@20baht/ui`.

**Was.** `expected` is one tick. The limits bar above Cron jobs uses it for where a usage window's
time is (spending at that pace lasts the window); with a weekly pace on, it also wants where the
pace allows by today. Both cannot show at once.

**Worked around with.** `UsageLimitsComponent` (`apps/web/src/app/modules/cron/limits.component.ts`,
`marker()`): on the weekly window, while that agent's pace is on, the tick is the pace's allowance
and the line under the meter says it in words ("Pace: 20% allowed by today · 60% used → cards
wait"); otherwise it is the window's time, as before.

**Asked for.** More than one marker, each with its own label for the tooltip and
`aria-valuetext`, e.g. `markers: { value: number; label: string; tone?: Tone }[]` beside
`expected`. When it ships: the weekly window shows both ticks, and `marker()` goes back to
`pace()`.

**Published (0.3.53, `@20baht/dashboard` 0.2.9, 20baht-ecosystem#197).** `markers: { value,
label, tone? }[]` (`MeterMarker`) beside `expected`, Angular `[markers]`: each a tick with its
words in the line under the meter and in `aria-valuetext`.

**Here now.** `expected` is the window's time again (`pace()`), and `markers()` adds the weekly
pace's allowance as "Pace allows", `warning` once cards wait, `info` before. `marker()` is gone.

## Resolved (`@20baht/strict`): `perComponent` passes a component that imports a type of the library

Affected: `bahtui/registered-element` with `perComponent` (0.3.46); owner: `@20baht/strict`.

**Was.** The rule read a component's `import type { BahtForm } from '@20baht/ui'` as importing the
whole library, which registers every element, and stopped looking: 14 of kammacron's 22
components that draw elements passed whatever they drew. Found the day `perComponent` was adopted
here, because the first lint named 28 missing imports where 112 were due.

**Published fix.** 0.3.47: type-only imports are skipped when a file's imports are read. Checked
here by taking the table's import out of `runs.component.ts`, which names the library's types:
lint reports `<baht-table>` and the line to add.

## Resolved (`@20baht/ui`): `<baht-form>` brings the element of every field type

Affected: `@20baht/ui/components/form` (and `workflow`, `form-modal`); owner: `@20baht/ui`.

**Was.** The form's module imported every built-in field's element. kammacron's forms use eleven
field types, none of them `reference`, `repeater`, `date` or `file`, and its first chunk carried
those elements and what they bring: about 60 KB.

**Published fix.** 0.3.46: the form asks for those four when it is first given a form that has
one (a repeater's own fields too); the rest still come with its module. Measured here: the
elements a first screen waited for went from 386 KB to 322 KB, with none of the seven modules
left in it. `css/components/index.json` still lists their sheets under `form`.

## Resolved (`@20baht/strict`): `registered-element` cannot check elements registered page by page

Affected: `bahtui/registered-element`; owner: `@20baht/strict`.

**Was.** The rule passed a tag any listed file registered, so an app could not have each lazy
page import its own elements and have that checked. kammacron registered everything on every
page, in two files loaded one after the other.

**Published fix.** 0.3.46: `perComponent` (`bahtui({ files, elements, perComponent: true })`): a
template also passes on what its own component file imports. `apps/web/src/elements.ts` now holds
the shell's six elements, every component imports the ones its template draws, and
`elements-later.ts` is gone. Beyond the first script (331 KB), the shell's elements are 150 KB,
and a page brings its own: the runs list 104 KB, the calendar 127 KB, stats 154 KB, the board
235 KB (it needs the form), where every page used to wait for 322 KB and then fetch 100 KB more.
`scripts/element-styles.ts` reads the imports of every file under `src/` for the one stylesheet.
Checked in Chromium: each of the thirteen pages loaded on its own, the card dialog, the new-card
modal and the cron wizard draw no element left undefined, and nothing is logged.

## Resolved (`@20baht/angular`): one directive imported brings all 98

Affected: `@20baht/angular` (`dist/elements.js`); owner: `@20baht/angular`.

**Was.** Every directive was in one module the bundler kept whole: kammacron's shell draws six
elements, and its first script carried all 98 directives (49 KB of 363 KB).

**Published fix.** 0.3.45: each directive is a module of its own, also at
`@20baht/angular/elements/<name>`. `app.ts` and `status-bar.component.ts` import their six from
there, and the first script is 331 KB (8 KB of the adapter). They import by module, not from the
package's index, for the bundler's reason and not the library's: a file the first script reaches
through the index is kept there when any lazy page uses it, so named imports from
`@20baht/angular` left 42 directives in the first script. The lazy pages keep `BAHT_UI`.

## Resolved (`@20baht/ui`): one stylesheet holds every element's styles

Affected: `@20baht/ui/tokens.css` (`css/tokens.css` + `css/components.css`); owner: `@20baht/ui`.

**Was.** The elements render in light DOM, so their styles come from a global sheet, and
`css/components.css` (252 KB raw) carried all 95 elements' rules, the ones an app never draws
included. kammacron's first load had 208 KB of it, render-blocking.

**Published fix.** 0.3.44: `css/components/<name>.css` per element, `css/components/base.css` for
what they share, and `css/components/index.json` saying which sheets each element needs and the
order to link them in. `scripts/element-styles.ts` writes `apps/web/src/elements.css` from
`src/elements.ts` and that index (`bun run styles`; `styles:check` in `check:fast` fails when it
is behind), and `angular.json` links it in place of `tokens.css`: 71 of the 114 sheets, and the
built stylesheet is 173 KB (22 KB compressed), from 208 KB. Not checked in a browser yet: the
build and tests pass, and the sheets are the same rules cut per element.

## Resolved (`@20baht/angular`): a form's data is typed in its events, not when it is read

Affected: `BahtFormDirective<F>` (`#f="bahtForm"`); owner: `@20baht/angular`.

**Was.** `(bahtChange)` and `(bahtSubmit)` carried `FormValues<F>`, but a page that saves from its
own button read `f.element.getData()`: `Record<string, unknown>`. `[value]` was untyped too.
kammacron kept one cast for it (`dataOf` in `shared/form-data.ts`).

**Published fix.** 0.3.44: the directive has `getData(): FormValues<F>`, `validate()` and
`submit()`, and `[value]` takes `Partial<FormValues<F>>`. Templates hand the directive over
(`save(f)`, typed `FormOf<typeof cardForm>`); `dataOf` is gone. The typed `[value]` found one
thing at once: the card form was given `status: 'review'`, which its radio does not offer
(`formValueOf` now gives `null` for it).

## Resolved (`@20baht/angular`): `<baht-form-modal>` is not typed by its form

Affected: `BahtFormModalDirective`; owner: `@20baht/angular`.

**Was.** No type parameter: `(bahtSubmit)` gave `Record<string, unknown>` whatever `[form]` was.

**Published fix.** 0.3.44: `BahtFormModalDirective<F>`, `bahtSubmit: { data: ValidValues<F> }`.
kammacron's one form modal (`NewCardComponent`) still names its data itself, for its own reason:
it builds the form at run time (the project field filled in or left out), so the form it binds is
a plain `FormDefinition`.

## Resolved (`@20baht/engine`): a dropdown whose options come later holds only `null`

Affected: `FormValues`, `defineForm`; owner: `@20baht/engine`.

**Was.** A dropdown declared with `options: []` had the value type `null`: reading
`data.project_id ?? fallback` was a lint error, and comparing it with a key did not compile.

**Published fix.** 0.3.44: an empty `options` reads as `string | null`. The cast on `newCardForm`'s
project field is gone, and `data.project_id ?? …` passes lint.

## Resolved (`@20baht/angular`, `@20baht/ui`): a table's row comes back untyped, and its `id` may be nothing

Affected: `BahtTableDirective` (`bahtRowClick`, `bahtRowActions`); owner: `@20baht/angular` /
`@20baht/ui`.

**Was.** `(bahtRowClick)` gave `row: Record<string, unknown>` and `id: unknown`, and `id` was
`undefined` unless the table had a `row-key`: a handler written against `id` compiled and did
nothing.

**Published fix.** 0.3.44: `BahtTableDirective<Row, K>` takes its row from `[items]`; `row` is
`Row` and `id` is `Row[K] | undefined`. The element's `id` is the `rowKey` field, else the row's
own `id`. The Runs, Calendar and Settings tables call `open($event.id)` with a typed handler;
`library-gaps.spec.ts` clicks a row of a table with no `row-key` and gets its id.

## Resolved (`@20baht/angular`): a picked option comes back as `string`, not one of the options

Affected: `BahtChoiceGroupDirective`, `BahtFilterDirective`, `BahtTabsDirective` (`bahtChange`);
owner: `@20baht/angular`.

**Was.** `(bahtChange)` answered `value: string` (`selected: string[]`) whatever keys `[options]`
had.

**Published fix.** 0.3.44: the directives are generic over the option key, taken from
`[options]`. With the options typed by key (`(ChoiceOption & { key: Decision })[]`), the template
sets the typed signal directly; `decide()` and `pickFilter()` are gone.

## Resolved (`@20baht/ui`): `<baht-form>` does not register the elements of two field types

Affected: `<baht-form>`, `<baht-workflow>`, `<baht-form-modal>` with a `schedule` or `cron` field;
owner: `@20baht/ui`.

**Was.** An app that registers only the elements it uses relies on the form to bring its fields'
elements, and the form brought every built-in type's but `schedule` (`baht-schedule`) and `cron`
(`baht-cron`): such a field drew as an empty unknown element, with no error. kammacron's cron
wizard (step 3, When) needed `@20baht/ui/components/schedule` in `elements.ts`, and a test
(`elements.spec.ts`) checked each form's field types against it.

**Published fix.** 0.3.43: `baht-form.js` imports `baht-schedule` and `baht-cron` with its other
field elements. The import and the test are gone; the wizard's step 3 draws (checked in the
browser).

## Resolved (`@20baht/strict`): nothing flags importing the whole `@20baht/ui`

Affected: `@20baht/strict/eslint`, the `bahtui` preset; owner: `@20baht/strict`.

**Was.** `import('@20baht/ui')`, `import '@20baht/ui'` or one value from it (`calendarRange`)
loaded all 95 elements and the dashboard's charts, and passed lint. kammacron did both, and moving
to `@20baht/ui/components/<name>` cut the elements' chunk from 449 KB to 270 KB.

**Published fix.** 0.3.43: `bahtui/no-whole-library` (on in the preset, every TS file) names the
way out: `calendarRange` from `@20baht/ui/components/calendar`, `import
'@20baht/ui/components/<name>'` for an element. `import type` and the other entry points pass.
Checked with a probe component: both imports are errors.

## Resolved (`@20baht/strict`): `no-hand-placed-field` misses three field elements

Affected: `bahtui/no-hand-placed-field`; owner: `@20baht/strict`.

**Was.** The rule's list was written by hand and had drifted from the engine: `<baht-tags>`,
`<baht-schedule>` and `<baht-cron>` passed it.

**Published fix.** 0.3.43: the list adds the installed engine's `BUILT_IN_TYPES[type].tag`, so a
new field type is covered when it ships. The probe's three are errors.

## Resolved (`@20baht/strict`): nothing checks that a drawn element is registered

Affected: the `bahtui` preset; owner: `@20baht/strict`.

**Was.** With elements registered one by one, a tag drawn but never imported was an empty unknown
element: the Angular build and lint both passed. kammacron checked it with a test of its own.

**Published fix.** 0.3.43: `bahtui/registered-element`, on when the preset is given the app's
registration file (`elements: ['apps/web/src/elements.ts']` in `eslint.config.ts`): every
`<baht-*>` a template draws is imported there, or comes with an element that is (the form's
fields). The probe's `<baht-tree>` is an error naming the line to add. Not covered: a sticker drawn
by a name nobody registered (`@20baht/stickers` is not in `@20baht/ui`'s manifest); its name is
typed, and kammacron registers its few in `shared/stickers.ts`.

## Resolved: a theme switch fades through both themes

Affected: `<baht-theme-toggle>`, every `--baht-*` colour with a transition; owner: `@20baht/ui`.

**Was.** Flipping `data-baht-theme` faded every coloured part at its own pace (`.baht-button`
120ms, an app's own hovers), so for a moment the page showed both themes: in kammacron 0.3.41,
150ms after a switch to light the Pause button was still near-black with near-white text, and the
board's columns were still dark under headings already dark. The app held transitions itself
(`core/theme-switch.ts`, a class on `<html>` for two frames).

**Published fix.** 0.3.42: the toggle sets `data-baht-theme-switching` on its target for the frame
the new theme is drawn in, and `tokens.css` holds transitions under it. It does so on a click, on
setting `theme`, and when another writer changes the attribute (its observer): every way the app's
theme changes. kammacron's workaround is gone.

## Resolved: a chart series' own colour reaches only the first series

Affected: `<baht-bar-chart>`, `<baht-line-chart>` (`ChartSeries.color`); owner: `@20baht/dashboard`
(re-exported by `@20baht/ui`).

**Was.** The charts passed a series' `color` through `chartColor(seriesIndex, s.color)`, which
returns the override only for index 0: every later series kept the categorical `--baht-chart-N`.
Stats' run outcomes could not wear the status colours, and "review" came out the success green.
The app set the chart's own `--baht-chart-1..3` on a class instead.

**Published fix.** `@20baht/dashboard` 0.2.8 (with `@20baht/ui` 0.3.42): the bar and line charts
use `s.color ?? chartColor(i)` for every series, legend included. Stats passes `color` on each
series (`OUTCOME` in `stats.component.ts`); the class and the token override are gone.

## Resolved: a workflow step's label is also the key its rules and data use

Affected: `WorkflowDefinition`, `<baht-workflow>`; owner: `@20baht/engine` / `@20baht/ui`.

**Was.** A step showed its `form_name`, and rules and the run's data were keyed by the same name:
a translated step label became the key, so the cron-job and project wizards built every rule and
read of the data from translated names.

**Published fix.** 0.3.41: `WorkflowForm.label`, what the steps strip shows; `form_name` stays the
key. kammacron's steps are now `what` / `task` / `when` and `folder` / `access` / `start`
(`CRON_STEPS`, `PROJECT_STEPS`), with their translated `label`.

## Resolved: a new workflow definition starts the run over

Affected: `<baht-workflow>` (`workflow`); owner: `@20baht/ui`.

**Was.** Setting `workflow` reset the run, so the cron-job wizard kept `getState()` before reading
another project's models and agents and called `restore()` after (`afterRenderEffect`), and compared
its definition by content so a live list's new arrays would not start the run over.

**Published fix.** 0.3.41: a new definition with the same `workflow_id` keeps the run (data, step,
Back history). Both workarounds are gone from `CronWizardComponent`.

## Resolved: a workflow drops starting data that no field has

Affected: `<baht-workflow>`, the form engine; owner: `@20baht/engine` / `@20baht/ui`.

**Was.** Starting data for a key no field has (the job's project, when it is not asked) was not in
the submitted data, and there was no hidden field to carry it: the wizard fell back to the project
it had read the options for.

**Published fix.** 0.3.41: a field with `hidden: true` is never shown and still sent. The cron-job
wizard carries `project_id` that way when it does not ask, and the fallback is gone.

## Resolved: an alert has no place for an action

Affected: `<baht-alert>`; owner: `@20baht/ui`.

**Was.** "Cron job added" wanted "See cron jobs" inside the alert; the board put the button beside
it in its `.banner` row.

**Published fix.** 0.3.41: a child with `data-slot="actions"` goes in a row at the end of the
alert. The button is inside it again.

## Resolved: a field type of the app's own cannot be named through `@20baht/ui`, and draws its own label

Affected: `CustomFieldTypes` / `CustomFieldValues`, `<baht-form>`; owner: `@20baht/ui`,
`@20baht/engine`.

**Was.** An app with only `@20baht/ui` could not augment `@20baht/engine`'s `CustomFieldTypes`
(TS2664), and `<baht-form>` drew no label around an app's control.

**Published fix.** 0.3.41: the global `BahtFieldTypes` / `BahtFieldValues` (which the engine's
interfaces extend) take an app's types with `declare global` (checked: a form with an app's type
compiles with only `@20baht/ui`), and a type that asks for `frame` gets its label, help and error
drawn by `<baht-form>`. kammacron has no field type of its own now; nothing to remove.

## Resolved: short segmented-nav items are squeezed to nothing by a long one

Affected: `baht-segmented-nav`; owner: `@20baht/ui`.

**Was.** Every item was `flex: 1 1 auto` with `min-width: 0`: beside a 120-character project name
at 360px, "All" and the other short names shrank to a letter or two.

**Published fix.** 0.3.41: items no longer grow and shrink in proportion. Checked on the board at
360px with that name: "All" and "Baan Kanom" keep their width and the long name ends in an
ellipsis.

## Resolved: a `schedule` field type — when something repeats, set like an alarm clock

Affected: the form engine and `<baht-form>`; owner: `@20baht/engine` / `@20baht/ui`.

**Was.** A form that asks "when does this repeat" had only `time`, `dropdown`, `radio` and `text`
to build it from: kammacron's first try was six radio cards that could not say "Tuesday and
Thursday at 07:30" without typing cron. kammacron built the control itself (`<kc-schedule>`, a
field type of its own) and specified it here: four cards (every few minutes, every hour, days and
time, cron), the days as chips, a sentence that reads the pick back, and a value that is a cron
string, `null` while the pick lacks something.

**Published fix.** 0.3.38: the built-in `type: 'schedule'` (`<baht-schedule>`), with
`modes`, `intervals` and `week_starts` on the field, the check and the read-only display. The
cron job form uses it with `week_starts: 'mon'` (`apps/web/src/app/shared/forms.ts`); the app's
element, its parsing and sentences, and its styles are gone. Checked in the browser: Tue and Thu
at 07:30 gives `30 7 * * 2,4`, the Cron card starts from it, and the API stores the string.

## Resolved: a `baht-cron` element — a cron expression in five boxes

Affected: a new element; owner: `@20baht/ui`. `baht-otp` stays a one-time code.

**Was.** No control for the five fields of a cron expression; kammacron's `<kc-cron>` typed them
as a one-time code is (a space moves on, Backspace steps back, a pasted expression fills all five,
a box its field does not take marked invalid).

**Published fix.** 0.3.38: `<baht-cron>`, the Cron card of `<baht-schedule>` (and the control of
a `cron` field type). `<kc-cron>` is gone; the demo video kit types `* * * * *` into the
library's boxes (`.claude/skills/demo-video/kit/scripts/record.py`).

## Resolved: the app shell cannot fold its navigator away

Affected component: `baht-app-shell`.

**Was.** From 900px up the navigator was a fixed 270px column, so a four-column board or two
windows side by side could not have the width. kammacron hid `.baht-shell-side` with a class of
its own and put a button in `data-slot="breadcrumb"`, leaning on the shell's internal class names.

**Published fix.** 0.3.38: `collapsible` (a button at the start of the header, labelled from the
catalog), `nav-collapsed`, `storage-key` and `baht-nav-collapse`. `app.html` sets `collapsible
storage-key="kammacron.nav-hidden"`, the same key and the same `"1"`/`"0"` the app kept, so a
reader's choice carries over; the class, the button, the signal and the CSS are gone. Checked in
the browser: folding drops the column, and a reload keeps it folded.

## Resolved: the curated icon set has no clock and no robot

Affected: `IconName`.

**Was.** No `clock` and no `bot`: Cron jobs used `refresh`, and the auto-pilot owner `sparkles`.

**Published fix.** 0.3.38: `clock`, `bot`, `timer` and `hourglass`. The navigator's Cron jobs
entry is `clock` and the auto-pilot owner `bot`; Claude keeps `sparkles` and Codex `code` on the
Runs cards, so the two stay told apart.

## Resolved: a modal that is open when it moves loses its layer

Affected component: `baht-modal` (and `baht-panel`).

**Was.** An open modal that was moved (disconnected and connected again) dropped off the layer
stack, so Escape and the Tab trap stopped working. kammacron hit it on a `/board?card=12` link,
where `baht-app-shell` moves the page after the card's modal opens; the board delayed opening the
modal until the shell had placed the page.

**Published fix.** 0.3.36: `connectedCallback()` pushes the layer again when the modal is open.
The board's delay is gone; Escape closes a deep-linked card's modal (checked in the browser).

## Resolved: a card cannot fill its grid cell

Affected component: `baht-card`.

**Was.** A card's border ended at its content, so the Stats tiles had different heights;
`app-illustrated-card` stretched the card's light-DOM class names itself.

**Published fix.** 0.3.36 adds the `fill` attribute. `app-illustrated-card` uses
`<baht-card fill>` and no library class names; the four Stats tiles are the same height.

## Resolved: an alert does not wrap a long unbreakable string

Affected component: `baht-alert`.

**Was.** A long URL in a review reason widened the alert (89px past a 360px screen in the card
modal).

**Published fix.** 0.3.36: `.baht-alert-main { min-width: 0; overflow-wrap: anywhere; }`. The
reason now wraps inside the alert at 360px.

## Resolved: a block of code has no height limit

Affected component: `baht-code` (`variant="block"`).

**Was.** A run step's output (up to about 400 lines) made a 7,700px-tall block.

**Published fix.** 0.3.36 adds `max-lines` and `follow`. The run page shows each step's output in
20 lines that scroll inside, kept at the end while the output grows.

## Resolved: the table toolbar says "1 results"

Affected component: `baht-table` (`total`).

**Published fix.** 0.3.36 picks the string by count; the Runs page reads "1 result".

## Resolved: Card content relocation and Angular control-flow anchors

**Original issue (0.3.34).** Switching playbooks threw `NG05106` because Card moved the comment
anchors of direct `@if` / `@for` blocks. Newly added schedules could appear below their form.
Affected component: `baht-card`; shared owner: `@20baht/ui` / `@20baht/element`.

**Previous workaround.** A plain wrapper div around all Card children in the playbook editor and
project schedules, keeping Angular anchors away from the relocated host children.

**Published fix.** `@20baht/ui` 0.3.35 requires `@20baht/element` >=0.1.1. The element's supported
child-projection behavior forwards insert/remove/replace operations to the relocated node's actual
parent. Angular can use its original anchors without an application workaround.

**Verification.** `apps/web/src/app/shared/library-gaps.spec.ts` uses the installed published
packages with direct `@if` / `@for` children. Switching branches, appending, reordering and removing
rows all preserve the expected order before the add control, without exceptions.

**Application cleanup.** Removed the workaround-only wrappers from
`playbook-editor.component.ts` and `project-settings.component.html`. The illustrated Card's wrapper
is retained for its application layout, not to work around framework projection.

**Long-term solution.** Use the upstream fix and retain the integration regression test. No local
fork, renderer patch or library-internal modification is needed.

## Resolved: AppShell brand artwork API

**Original issue (0.3.34).** `baht-app-shell` exposed a text brand and slots for actions, breadcrumb
and nav-start, but no brand artwork slot. A real application logo could not sit inside the existing
brand link through a public API; the other slots place content in different regions.

**Requested capability / owner.** A public `data-slot="brand-art"` region and size token in
`@20baht/ui`, retaining the shell's accessible brand link and responsive behavior. Artwork belongs
to the consuming application.

**Published fix.** 0.3.35 provides `data-slot="brand-art"` and
`--baht-shell-brand-art-size` (default 28px). An image or SVG sits before the wordmark. Decorative
images use `alt=""`; the `brand` text supplies the name. The fallback mark is hidden by the library
when custom artwork exists.

**Verification.** The Angular integration regression test confirms the image is inside the original
brand link, the wordmark remains, and the existing cancelable `baht-navigate` event carries the
original href.

**Application adoption.** The user has supplied `docs/screenshots/icon/app_icon.png`. A portrait
crop from that logo now occupies the production shell's public `brand-art` slot, sized using
`--baht-shell-brand-art-size`. The full logo appears in Welcome. The text wordmark and accessible
brand link remain intact; no internal selectors or library workaround are needed.

## Supported application compositions

PageHeader and EmptyState artwork slots, Card composition, library theme tokens and existing
application CSS grids cover the illustration requirements. Buffalo scenes, asset registration,
state-to-scene mappings and artwork layout remain kammacron concerns.

The earlier Kanban and dark-layer concerns were already settled in the application: `app-kanban`
provides keyboard moves and drag interactions; `apps/web/src/styles.css` uses library theme tokens.
