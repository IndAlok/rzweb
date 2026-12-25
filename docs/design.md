# the interface

everything on screen is a byte, an address, or the command that produced it. the page looks like what its users read all day: listings, data sheets, memory maps.

## the rules

1. **controls are grey, colour belongs to the binary.** each hue has one meaning in every view, and a word, a sign or a place says the same.
2. **the cursor is a block.** what is selected is drawn in inverse video. in a pane without the focus it is an outline.
3. **nothing moves under the hand.** rows have a fixed height, controls keep their place while something loads, menus open at once. with reduced motion nothing moves at all.
4. **the tool shows its work.** the status line names the rizin command behind the view, with its time and size.

## tokens

[themes.css](../src/styles/themes.css) has the nine themes, [tailwind.config.ts](../tailwind.config.ts) gives them names. a component never contains a colour of its own.

| token | is for |
| --- | --- |
| `sheet`, `chrome`, `raised` | content, the bars around it, menus and dialogs |
| `line`, `press` | the row under the pointer, a control that is held down |
| `rule`, `edge` | hairlines between areas, borders of fields. never behind text |
| `ink`, `ink-2`, `ink-3` | text, secondary text, labels and addresses |
| `func`, `lib`, `text`, `data`, `ext`, `flow` | code, library code, text, numbers and data, external symbols, jumps and calls |
| `danger` | changed bytes, errors, and what deletes something |
| `fill-*` | the same hues for areas that are drawn and not read |

`themeContrast.test.ts` holds every theme to a contrast of 4.5 for text, 7 in the two contrast themes, and 3 for the edges of fields. a new theme needs its block in `themes.css` and a line in [themes.ts](../src/lib/themes.ts).

`font-mono` is for code, addresses and values, the other font for everything else. controls take their height from `h-control` and `h-field`, so that the density and a finger change them everywhere.

## adding a view

1. its name in `ActivePanel` ([uiStore.ts](../src/stores/uiStore.ts)), its title and icon in [views.ts](../src/lib/views.ts), its group in `VIEW_GROUPS` ([menus.ts](../src/components/shell/menus.ts)). tabs, the View menu, the search field and the places of a small screen read them from there.
2. the component in `src/components/views/`, shown by [AnalysisPage.tsx](../src/pages/AnalysisPage.tsx).
3. its keys in [shortcuts.ts](../src/lib/shortcuts.ts), which is also what the dialog of the shortcuts shows.
4. take the parts that are there: `DataTable` for rows (it brings sorting, filter, export, details and the block cursor), `headLine` and `headWord` for the line above a view, `Button`, `Field`, `Select`, `MenuButton` and `DialogPanel` for the rest.
5. give it all its states: loading, empty (why, and what to do), failed (what failed, and "Retry"), and out of date with the old rows still readable.
6. look at it at 390 and 1440 px, with the keyboard alone, with names of 2,000 characters and with addresses of 64 bits. `python3 scripts/run-suites.py chromium views` takes the pictures.

## words

sentence case, plain and short: what it is, or what happened and what to do. a button is a verb, a number has a unit. no "please", no "successfully", no exclamation marks.

## what to leave out

cards in cards, gradients, glow, shadows except below menus and dialogs, pills and badges, an icon beside every word, uppercase labels, text in the middle of a tool, sentences that explain the obvious. a control that only a pointer can reach.
