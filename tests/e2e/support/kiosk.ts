/**
 * The vocabulary the end-to-end suite addresses the kiosk with.
 *
 * ── There is not one `data-testid` in this application, and that is the point ──
 * Every control a patient can reach is a real `<button>` carrying an explicit ARIA role
 * (`radio`, `checkbox`, `switch`) inside a named group, a `<textarea aria-label>`, or an
 * `<input>` with a real `<label htmlFor>`. So the suite addresses the kiosk exactly the way
 * a screen reader does, and every helper below is a locator built from a role and an
 * accessible name. A test hook would let all of that rot silently; a role selector fails the
 * moment the accessible name disappears, which is the moment it matters.
 *
 * ── The copy is imported, not retyped ───────────────────────────────────────
 * `copy('common', 'en')` is the same dictionary the components render, and
 * `@/content/ui` is pure data with no React and no `@/lib/env` in its import graph, so it
 * loads in the Playwright process. Retyping forty English strings here would produce a
 * second dictionary that disagrees with the first one the day somebody fixes a typo.
 *
 * The exception is `PROMISES`. Those five sentences are the ones the project is
 * accountable for — "this machine does not decide what is wrong", "the doctor will see you
 * either way" — and they are written out verbatim precisely so that changing the wording
 * turns a test red and makes somebody argue for the new sentence. Everything else is
 * navigation furniture and is imported.
 *
 * ── Two input modes, one walk ───────────────────────────────────────────────
 * `driver(page, 'tap')` uses real touch events, which is what the 1080×1920 panel sends.
 * `driver(page, 'keyboard')` reaches every control with Tab from the top of the document
 * and activates it with Space or Enter. The second one is how the config's claim — "a
 * patient can complete an intake without a mouse" — gets proved rather than asserted, and
 * `tabTo` fails loudly with the control's accessible name when a control cannot be reached.
 */

import { expect, type Locator, type Page } from '@playwright/test'

import { copy } from '@/content/ui'
import { DEFAULT_LANGUAGE } from '@/lib/i18n/languages'

export const KIOSK_PATH = '/kiosk'

/** Every copy group the suite reads, in the one language the suite drives. */
export const EN = {
  common: copy('common', 'en'),
  welcome: copy('welcome', 'en'),
  language: copy('language', 'en'),
  resume: copy('resume', 'en'),
  consent: copy('consent', 'en'),
  identity: copy('identity', 'en'),
  interview: copy('interview', 'en'),
  documents: copy('documents', 'en'),
  review: copy('review', 'en'),
  done: copy('done', 'en'),
  idle: copy('idle', 'en'),
  errors: copy('errors', 'en'),
} as const

/**
 * The two strings the suite needs before a language has been chosen.
 *
 * The panel opens in `DEFAULT_LANGUAGE` — Hindi, for this deployment — because that is
 * what `store/kiosk.ts` initialises `locale` to and what the root layout puts in
 * `<html lang>`. So the first screen a patient sees, and the first screen this suite sees,
 * is not in English, and `openKiosk` has to press the English tile before any of `EN`
 * above is on the page.
 *
 * Read from the registry rather than written out, so that a deployment which changes its
 * house language gets a suite that follows rather than a wall of failures whose real cause
 * is one constant in `lib/i18n/languages.ts`. If `DEFAULT_LANGUAGE` were ever `'en'`,
 * these are the English strings and the tile press is a no-op — which is also correct.
 */
export const HOUSE = {
  welcome: copy('welcome', DEFAULT_LANGUAGE),
  language: copy('language', DEFAULT_LANGUAGE),
} as const

/**
 * The sentences that are commitments rather than labels, written out on purpose.
 *
 * If one of these ever fails, the fix is not to update the constant — it is to establish
 * that the replacement sentence still makes the same promise.
 */
export const PROMISES = {
  notDiagnosis:
    'This machine does not decide what is wrong. It only writes down what you say, for your doctor to read.',
  allOff: 'Everything below is off. Turn on only what you want to.',
  noPenalty:
    'The doctor will see you either way. Saying no to any of these changes nothing about your care.',
  neverAadhaar: 'We never ask for your Aadhaar number and never store one.',
  mustAnswer: 'The doctor needs this one. Please answer it before going on.',
  erasureRight:
    'You can ask the desk to delete everything you told this machine, at any time.',
} as const

/**
 * The code as the last screen prints it: `4F7-K2M`.
 *
 * Two groups of three, not six unbroken characters, because `formatAccessCode` in
 * `src/features/intake/access-code.ts` inserts the hyphen on purpose — "a human copying
 * six unbroken characters loses their place, and the validator strips spaces and dashes
 * before checking, so the printed form and the typed form do not have to match".
 *
 * An earlier version of this pattern was `{6}` with no separator, and it failed against a
 * perfectly good `Y6B-Z77`. The app was right and the test was reading the code as though
 * it were the raw value. Asserting the PRINTED shape here is the stronger of the two
 * available fixes: stripping the hyphen before matching would also have passed, but it
 * would have passed just as happily on the day the grouping disappeared, and the grouping
 * is the part a patient depends on. The alphabet is still checked, per group.
 */
export const ACCESS_CODE_PATTERN =
  /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}$/

/**
 * The printed code reduced to the six characters the server actually holds.
 *
 * The same `[\s-]` strip the `accessCode` validator in `src/lib/validation/primitives.ts`
 * performs, so this reproduces what a patient's typed code normalises to. Needed by the
 * privacy scan: a leak would store the raw `Y6BZ77`, and searching for the hyphenated
 * `Y6B-Z77` would sail straight past it.
 */
export const bareAccessCode = (printed: string): string => printed.replaceAll(/[\s-]/g, '')

/** The heading every screen owns, and the element `useFocusOnChange` moves focus to. */
export const heading = (page: Page): Locator => page.getByRole('heading', { level: 1 })

/** The current screen's title, which for an interview screen is the question prompt. */
export const currentPrompt = async (page: Page): Promise<string> => {
  const text = await heading(page).textContent()
  return (text ?? '').trim()
}

/**
 * How far Tab may travel before a control counts as unreachable.
 *
 * The longest screen is the consent screen: five switches, a notice toggle, a continue
 * button and the language grid's single tab stop. Sixty is generous enough that a genuine
 * regression is the only thing that trips it.
 */
const MAX_TABS = 60

const focused = (target: Locator): Promise<boolean> =>
  target.evaluate((element) => element === document.activeElement)

/**
 * Walk Tab from the top of the document until `target` has focus, and report the distance.
 *
 * Focus is reset to the document first. That is not tidiness: it makes the count a property
 * of the screen rather than of whatever the previous step happened to leave focused, and it
 * turns the helper into a proof that the control is reachable from a cold start — which is
 * the position a patient handed a keyboard is actually in.
 *
 * `useFocusOnChange` deliberately does not fire on a screen's first mount (see
 * `lib/a11y/focus.ts`), so on a phase change focus is at the body anyway.
 *
 * ── Why `blur()` is not enough, measured ─────────────────────────────────────
 * This used to call `document.activeElement.blur()` and it did not do what it says. A
 * browser tracks TWO things: the focused element, and the **sequential focus navigation
 * starting point** — where the next Tab resumes from. `blur()` clears the first and leaves
 * the second exactly where it was, so Tab carries on from the element that was just blurred
 * rather than from the top of the document.
 *
 * Measured on `/kiosk` after `openKiosk` pressed the English tile: `blur()` then one Tab
 * landed on the Bengali tile — the tile after English — and the skip link came 8 presses
 * later, once the walk had passed the four remaining tiles, Begin, "I already have a code"
 * and the body. That is what failed `keyboard.kiosk.spec.ts`'s first assertion with
 * `Expected: 1, Received: 8`. The app was right: the skip link IS the first focusable
 * element in the document, and on a fresh load one Tab reaches it.
 *
 * Those tile counts are history: the grid became a roving-tabindex radiogroup and is one tab
 * stop now, so the same `blur()` bug would show a smaller number. The mechanism it proves is
 * unchanged and this helper still needs the body-focus reset.
 *
 * Focusing the body moves the starting point, and the body needs a `tabindex` to accept
 * focus at all. The attribute is put back the way it was found — the reset survives it,
 * because the starting point is now an element that is still in the document.
 */
export const tabTo = async (page: Page, target: Locator): Promise<number> => {
  await expect(target).toBeVisible()
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()

    const body = document.body
    const had = body.getAttribute('tabindex')
    body.setAttribute('tabindex', '-1')
    body.focus()
    if (had === null) body.removeAttribute('tabindex')
    else body.setAttribute('tabindex', had)
  })

  for (let pressed = 1; pressed <= MAX_TABS; pressed += 1) {
    await page.keyboard.press('Tab')
    if (await focused(target)) return pressed
  }

  const name = await target.textContent()
  throw new Error(
    `Not reachable by Tab within ${MAX_TABS} presses: ${JSON.stringify(name ?? '(no text)')}`,
  )
}

export type InputMode = 'tap' | 'keyboard'

export type Driver = {
  readonly mode: InputMode
  /** Press a button, a radio, a checkbox or a switch. */
  readonly activate: (target: Locator) => Promise<void>
  /** Put text in a `<textarea>` or an `<input>`, leaving it focused. */
  readonly write: (target: Locator, value: string) => Promise<void>
  /** Select the option at this index inside a roving-tabindex group. */
  readonly forward: (group: Locator, index: number) => Promise<void>
  /** Pick the option with this accessible name out of a roving-tabindex group. */
  readonly choose: (group: Locator, name: string) => Promise<void>
}

/**
 * Where an option sits among its siblings, counted the way the browser counts.
 *
 * Needed because a roving-tabindex group is ONE tab stop: every option except the current
 * one carries `tabindex="-1"` and cannot be reached by Tab at all. So a keyboard driver has
 * to arrive at the group's stop and arrow the rest of the way, and arrowing needs a distance.
 *
 * Identity comparison inside the page rather than name matching outside it. Matching on
 * `textContent` would have been shorter and wrong for the language grid, whose tiles print
 * an endonym and an English name as two elements; the accessible name is the pair joined by
 * whatever the accname algorithm decides, which is exactly the browser detail this file
 * refuses to pin. `indexOf` on the group's own radios cannot disagree with the element the
 * locator resolved.
 */
const optionIndex = async (target: Locator): Promise<number> =>
  target.evaluate((element) => {
    const group = element.closest('[role="radiogroup"]')
    if (group === null) return -1
    const options = [...group.querySelectorAll('[role="radio"], input[type="radio"]')]
    return options.indexOf(element)
  })

/**
 * Enter a roving-tabindex group from a cold start and arrow to the option at `index`.
 *
 * Tab to the group's actual stop — the one option carrying `tabindex="0"` — then arrow the
 * distance from there. ArrowDown/ArrowUp move the selection and not merely the focus, per
 * the WAI-ARIA radio pattern that `option-list.tsx` implements, so arriving IS choosing.
 * A zero distance needs the activation key instead: landing on an option does not choose it.
 *
 * The stop is found rather than assumed to be `first()`. It only is the first while nothing
 * is selected, and the language grid always has a selection — the current language. That it
 * still happened to be index 0 was a coincidence of `SHIPPED_LANGUAGES` starting with the
 * default, and changing `DEFAULT_LANGUAGE` would have silently made every keyboard walk
 * arrow from the wrong tile. Measuring the stop also makes a second call on the same group
 * correct, which `first()` never was.
 */
const forwardFrom = async (page: Page, group: Locator, index: number): Promise<void> => {
  const stop = group.locator('[role="radio"][tabindex="0"]')
  await tabTo(page, stop)

  const from = await optionIndex(stop)
  if (from < 0) throw new Error('The option Tab reached has no radiogroup around it')

  const delta = index - from
  if (delta === 0) {
    await page.keyboard.press(ACTIVATE_KEY)
    return
  }

  const key = delta > 0 ? 'ArrowDown' : 'ArrowUp'
  for (let step = 0; step < Math.abs(delta); step += 1) await page.keyboard.press(key)
}

/**
 * `Space` rather than `Enter` for activation.
 *
 * Both work on a `<button>`, and Space is the one WAI-ARIA specifies for a switch, a
 * checkbox and a radio. Using it everywhere means the suite exercises the key a screen
 * reader user is told to press, not the one that happens to be easier to send.
 */
const ACTIVATE_KEY = ' '

export const driver = (page: Page, mode: InputMode): Driver => {
  if (mode === 'tap') {
    return {
      mode,
      activate: async (target) => {
        await target.tap()
      },
      write: async (target, value) => {
        await target.fill(value)
      },
      /**
       * A finger goes straight to the option it wants. No arrow keys here on purpose: a
       * `tap` does not reliably move focus in Chromium's touch emulation, so arrowing from
       * the first option would be testing the emulator rather than the kiosk.
       */
      forward: async (group, index) => {
        await group.getByRole('radio').nth(index).tap()
      },
      /** A finger reads the label and presses it. There is no distance to walk. */
      choose: async (group, name) => {
        await group.getByRole('radio', { name, exact: true }).tap()
      },
    }
  }

  return {
    mode,
    activate: async (target) => {
      await tabTo(page, target)
      await page.keyboard.press(ACTIVATE_KEY)
    },
    write: async (target, value) => {
      await tabTo(page, target)
      await page.keyboard.type(value)
    },
    /**
     * Arrow keys move the SELECTION in these groups, not just the focus — see
     * `option-list.tsx`. So arrowing from the group's single tab stop to `index` both lands
     * on and chooses the option there, which is the WAI-ARIA radio behaviour.
     *
     * ArrowDown is the forward key everywhere because every group here now navigates on
     * BOTH axes. That includes `scale-input.tsx`, which renders a row: it declares
     * `aria-orientation="horizontal"` and takes Left/Right as well, so ArrowDown working
     * there is deliberate rather than the accident it used to be.
     */
    forward: async (group, index) => {
      await forwardFrom(page, group, index)
    },
    /**
     * Tab into the group, then arrow to the named option — because Tab cannot get there.
     *
     * A roving-tabindex group is deliberately ONE tab stop, so every option other than the
     * current one has `tabindex="-1"` and is unreachable by Tab by design. Asking `activate`
     * for a named option therefore could not work in keyboard mode, and did not: the
     * keyboard walk asked for `Male`, the second option in the sex group, and failed with
     * `Not reachable by Tab within 60 presses: "Male"`. That was the suite pressing Tab at a
     * control the WAI-ARIA pattern says Tab must never reach — a test bug, and one that read
     * exactly like a broken kiosk.
     *
     * The distance is measured rather than assumed, and the selection is asserted at the
     * end, because ArrowDown here CHANGES the answer at every step. On the identity screen
     * each change fires `PATCH /api/intake/patient`, which used to disable the whole group
     * and blur the focused button, making an option two or more steps away unreachable
     * mid-save. `option-list.tsx` now marks the group `aria-disabled` instead, so focus
     * survives the save. This helper still measures and still asserts, so the day that
     * regresses it fails loudly and names the option rather than working around it.
     */
    choose: async (group, name) => {
      const target = group.getByRole('radio', { name, exact: true })
      await expect(target).toBeVisible()

      const index = await optionIndex(target)
      if (index < 0) throw new Error(`No radiogroup around the option ${JSON.stringify(name)}`)

      await forwardFrom(page, group, index)
      await expect(target).toHaveAttribute('aria-checked', 'true')
    },
  }
}

/* ── Phases ──────────────────────────────────────────────────────────────── */

const languageGrid = (page: Page): Locator =>
  page.getByRole('radiogroup', { name: HOUSE.language.title, exact: true })

/**
 * The English tile in the attract screen's language grid.
 *
 * The tile prints its endonym and its English name as two elements, so the accessible name
 * is the two joined — `English` twice for this one, `हिन्दी Hindi` for the house language.
 * The regex matches the pair without pinning how the accname algorithm joins them, which is
 * the one part of this locator that is a browser implementation detail rather than a
 * property of the kiosk. Scoped to the grid so it cannot accidentally match a language name
 * printed somewhere else on the screen.
 */
export const englishTile = (page: Page): Locator =>
  languageGrid(page).getByRole('radio', { name: /English/ })

/**
 * Open the panel and put it in English.
 *
 * Both halves are assertions. The panel must come up in the deployment's house language —
 * if `<html lang>` and the copy disagreed, or the store came up in some third language, the
 * first `expect` catches it — and pressing one tile must switch the whole screen, which is
 * the only proof in the suite that the language grid does what the attract screen exists to
 * offer. Every English string the rest of the suite reads depends on that press having
 * worked, so it is worth asserting rather than assuming.
 *
 * `d` is optional and the default is a tap, because that is what the panel receives. The
 * keyboard spec passes its own driver so that its claim — a patient completes an intake
 * without touching the screen — includes the very first thing that patient has to do.
 *
 * The keyboard path cannot go through `d.activate`, and not because of a limitation in the
 * driver: the grid is a roving-tabindex radiogroup, so the only tile Tab can reach is the
 * one for the current language. It arrows from that stop instead, which is what a keyboard
 * patient actually does. The distance is measured BEFORE the first press, because both
 * `languageGrid` and `englishTile` are keyed on the house-language accessible name and stop
 * resolving the instant the switch lands. The heading assertion is the proof, and it is a
 * better one anyway.
 */
export const openKiosk = async (page: Page, d?: Driver): Promise<void> => {
  await page.goto(KIOSK_PATH)
  await expect(heading(page)).toHaveText(HOUSE.welcome.title)

  const tile = englishTile(page)
  if (d === undefined || d.mode === 'tap') {
    await tile.tap()
  } else {
    await expect(tile).toBeVisible()
    const index = await optionIndex(tile)
    if (index < 0) throw new Error('The English tile is not inside the language radiogroup')
    await forwardFrom(page, languageGrid(page), index)
  }

  await expect(heading(page)).toHaveText(EN.welcome.title)
}

/** Press Begin and arrive at the consent screen with an intake open on the server. */
export const beginIntake = async (page: Page, d: Driver): Promise<void> => {
  await d.activate(page.getByRole('button', { name: EN.welcome.begin, exact: true }))
  await expect(heading(page)).toHaveText(EN.consent.title)
}

export type ConsentChoice =
  | 'voiceInput'
  | 'audioRetention'
  | 'documentUpload'
  | 'abhaLinkage'
  | 'aiSummary'

export const consentSwitch = (page: Page, choice: ConsentChoice): Locator =>
  page.getByRole('switch', { name: EN.consent[choice], exact: true })

/**
 * Turn on the named scopes and continue.
 *
 * Order matters and is the caller's: `audioRetention` is disabled until `voiceInput` is on,
 * so a caller asking for both must list the parent first. The helper does not reorder,
 * because a test that quietly fixes its own argument order cannot catch the day the
 * dependency stops being enforced.
 */
export const grantConsent = async (
  page: Page,
  d: Driver,
  choices: readonly ConsentChoice[],
): Promise<void> => {
  const cont = page.getByRole('button', { name: EN.consent.continue, exact: true })
  /** The button is disabled until `GET /api/consent/notice` lands — that is the gate. */
  await expect(cont).toBeEnabled()

  for (const choice of choices) {
    const toggle = consentSwitch(page, choice)
    await d.activate(toggle)
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
  }

  await d.activate(cont)
  await expect(heading(page)).toHaveText(EN.identity.title)
}

export type Identity = {
  readonly name?: string
  readonly ageYears?: string
  readonly sex?: 'sexFemale' | 'sexMale' | 'sexOther' | 'sexUndisclosed'
}

/**
 * Fill what the patient chooses to give and continue.
 *
 * Every field here commits on blur (`text-field.tsx`), one `PATCH /api/intake/patient` per
 * field, so the helper writes a field and then waits for that field's own save to land.
 * Waiting on the response rather than on a timeout is what keeps this honest: `savePatient`
 * raises `busy`, which disables every field on the screen, and a disabled input is not a tab
 * stop — so writing the next field before the previous save returns is how this flakes.
 *
 * Nothing on this screen is required — see the screen's own header — which is why an empty
 * `Identity` is a valid call.
 */
export const fillIdentity = async (
  page: Page,
  d: Driver,
  who: Identity = {},
): Promise<void> => {
  const saved = (): Promise<unknown> =>
    page.waitForResponse(
      (response) =>
        response.url().includes('/api/intake/patient') &&
        response.request().method() === 'PATCH',
    )

  const field = async (label: string, value: string): Promise<void> => {
    const box = page.getByLabel(label, { exact: true })
    await expect(box).toBeEnabled()
    await d.write(box, value)
    const landed = saved()
    await box.blur()
    await landed
  }

  if (who.name !== undefined) await field(EN.identity.name, who.name)
  if (who.ageYears !== undefined) await field(EN.identity.ageYears, who.ageYears)

  if (who.sex !== undefined) {
    const group = page.getByRole('radiogroup', { name: EN.identity.sex, exact: true })
    const landed = saved()
    await d.choose(group, EN.identity[who.sex])
    await landed
  }

  await d.activate(page.getByRole('button', { name: EN.common.next, exact: true }))
  await expect(heading(page)).not.toHaveText(EN.identity.title)
  await interviewReady(page)
}

/**
 * Wait out the interview's loading screen.
 *
 * `InterviewScreen` renders `title={common.loading}` while `GET /api/interview` is in
 * flight, so the first heading after the identity screen is "Please wait" rather than a
 * question. Every caller that reads a prompt has to get past it, and reading the heading
 * one tick too early is the difference between a walk and a test that answers "Please wait".
 */
export const interviewReady = async (page: Page): Promise<void> => {
  await expect(heading(page)).not.toHaveText(EN.common.loading)
}

/* ── The interview ───────────────────────────────────────────────────────── */

export const CONTROL = {
  single: 'single',
  multi: 'multi',
  scale: 'scale',
  number: 'number',
  text: 'text',
  none: 'none',
} as const

export type Control = (typeof CONTROL)[keyof typeof CONTROL]

/**
 * Which control this question rendered, read off the accessible tree.
 *
 * Deliberately derived from the DOM rather than from the ontology. The ontology says what
 * type a question is; this says what the patient was actually given, and the gap between
 * those two is precisely the thing an end-to-end test exists to find.
 */
export const controlOf = async (page: Page, prompt: string): Promise<Control> => {
  const single = page.getByRole('radiogroup', { name: EN.interview.chooseOne, exact: true })
  if ((await single.count()) > 0) return CONTROL.single

  const multi = page.getByRole('group', { name: EN.interview.chooseAny, exact: true })
  if ((await multi.count()) > 0) return CONTROL.multi

  const scale = page.getByRole('radiogroup', { name: prompt, exact: true })
  if ((await scale.count()) > 0) return CONTROL.scale

  const text = page.getByRole('textbox', { name: prompt, exact: true })
  if ((await text.count()) > 0) return CONTROL.text

  if ((await page.locator('input[inputmode="numeric"]').count()) > 0) return CONTROL.number

  return CONTROL.none
}

/** The primary footer button, whichever of its two labels it is wearing. */
export const advanceButton = (page: Page): Locator =>
  page.getByRole('button', { name: new RegExp(`^(${EN.common.next}|${EN.common.skip})$`) })

/**
 * Press the primary button and do not return until the question has actually changed.
 *
 * Pressing next does NOT advance the screen on its own. `saveAnswer` raises the question's
 * saving flag, which renders the answer control and both footer buttons `disabled`, and the
 * question only changes when `PUT /api/answers` comes back. So for the width of that request
 * the OLD prompt is still the `h1` and the OLD control is still in the DOM, disabled.
 *
 * A caller that presses and immediately answers again therefore reads the previous prompt,
 * resolves the previous control, waits for it to become enabled — and then the response
 * lands, the next question mounts, and the element it was holding is detached. Playwright
 * re-resolves by accessible name, the name belongs to a question that is no longer on
 * screen, and the test hangs until the timeout with an error that points at a disabled
 * textarea rather than at the missing wait. That is a real 240-second failure this suite
 * had, in `csp.kiosk.spec.ts`, and diagnosing it from the artefact is genuinely hard: the
 * idle timer fires first and the saved snapshot shows the kiosk reset to the welcome screen.
 *
 * Waiting on the heading rather than on the response is deliberate. The response is the
 * cause, but the render is what the next step depends on, and there is no ordering guarantee
 * between `waitForResponse` resolving and React having committed. Every loop in this file
 * goes through here so the wait cannot be forgotten by the next test that walks the
 * interview.
 */
export const advanceQuestion = async (page: Page, d: Driver): Promise<void> => {
  const prompt = await currentPrompt(page)
  await d.activate(advanceButton(page))
  await expect(heading(page)).not.toHaveText(prompt)
}

/**
 * The `min–max` hint under a numeric field, as a value inside the range.
 *
 * The bounds are read from the screen rather than from the ontology because the screen is
 * the only place the patient can learn them, and a walk that submitted an out-of-range
 * number would be testing the server's validator instead of the interview.
 */
const midpointOf = async (page: Page): Promise<string> => {
  const hint = await page.getByText(/^\d+–\d+$/).first().textContent()
  const [low, high] = (hint ?? '').split('–').map((part) => Number.parseInt(part, 10))
  if (low === undefined || high === undefined || Number.isNaN(low) || Number.isNaN(high)) {
    throw new Error(`Numeric question with no readable range: ${JSON.stringify(hint)}`)
  }
  return String(Math.floor((low + high) / 2))
}

export type AnswerChoice = {
  /** Accessible name of the option to choose, for a single- or multi-select question. */
  readonly option?: string
  /** Text to type into a `text` question. */
  readonly text?: string
  /** Offset from the first step for a scale, in ArrowDown presses. */
  readonly scaleSteps?: number
}

/**
 * Answer whatever question is on screen, without pressing next.
 *
 * The default answers are the first option, the sixth step of a scale, the middle of a
 * numeric range and one fixed sentence — chosen for determinism, not realism. A test that
 * needs a particular answer (a screening `Yes` that fires a red flag, say) passes it in.
 */
export const answerQuestion = async (
  page: Page,
  d: Driver,
  choice: AnswerChoice = {},
): Promise<Control> => {
  const prompt = await currentPrompt(page)
  const control = await controlOf(page, prompt)

  switch (control) {
    case CONTROL.single: {
      const group = page.getByRole('radiogroup', {
        name: EN.interview.chooseOne,
        exact: true,
      })
      if (choice.option === undefined) await d.forward(group, 0)
      else await d.choose(group, choice.option)
      break
    }
    case CONTROL.multi: {
      const group = page.getByRole('group', { name: EN.interview.chooseAny, exact: true })
      const box =
        choice.option === undefined
          ? group.getByRole('checkbox').first()
          : group.getByRole('checkbox', { name: choice.option, exact: true })
      await d.activate(box)
      break
    }
    case CONTROL.scale: {
      const group = page.getByRole('radiogroup', { name: prompt, exact: true })
      await d.forward(group, choice.scaleSteps ?? 5)
      break
    }
    case CONTROL.number: {
      const field = page.locator('input[inputmode="numeric"]').first()
      await d.write(field, await midpointOf(page))
      /** Commits the value — `TextField` saves on blur and nowhere else. */
      await field.blur()
      break
    }
    case CONTROL.text: {
      const box = page.getByRole('textbox', { name: prompt, exact: true })
      await d.write(box, choice.text ?? 'A dull ache since the weekend, worse at night.')
      break
    }
    case CONTROL.none:
      throw new Error(`No answer control on screen for: ${JSON.stringify(prompt)}`)
  }

  return control
}

export type Step = {
  readonly prompt: string
  readonly control: Control
  readonly section: string
}

/**
 * Answer every question until there are none left, one `PUT /api/answers` per press.
 *
 * The loop terminates on the heading, not on a question count. There is no shortcut: the
 * six required questions run from section 1 to section 8, so `canFinish` stays false until
 * the screening block, and a walk that answered only the required ones would never be
 * offered the finish button. Forty-odd presses is the real length of this interview and the
 * suite should feel it.
 */
export const walkInterview = async (
  page: Page,
  d: Driver,
  limit = 80,
): Promise<readonly Step[]> => {
  const steps: Step[] = []

  for (let pressed = 0; pressed < limit; pressed += 1) {
    const prompt = await currentPrompt(page)
    if (prompt === EN.interview.allAnswered) return steps
    if (prompt === EN.common.loading) {
      await expect(heading(page)).not.toHaveText(EN.common.loading)
      continue
    }

    const section = (await page.locator('header p').first().textContent()) ?? ''
    const control = await answerQuestion(page, d)
    steps.push({ prompt, control, section: section.trim() })

    await d.activate(page.getByRole('button', { name: EN.common.next, exact: true }))
    await expect(heading(page)).not.toHaveText(prompt)
  }

  throw new Error(`Interview did not end within ${limit} questions`)
}

/**
 * Answer questions until a single-select one is on screen, and hand back its group.
 *
 * Walked to rather than named. Which question is the first `single` is the ontology's
 * business and it changes; a spec that hard-coded a question key would report a reordered
 * interview as a broken radio group.
 */
export const walkToSingleSelect = async (
  page: Page,
  d: Driver,
  limit = 20,
): Promise<Locator> => {
  for (let pressed = 0; pressed < limit; pressed += 1) {
    const prompt = await currentPrompt(page)
    if ((await controlOf(page, prompt)) === CONTROL.single) {
      return page.getByRole('radiogroup', { name: EN.interview.chooseOne, exact: true })
    }

    await answerQuestion(page, d)
    await d.activate(advanceButton(page))
    await expect(heading(page)).not.toHaveText(prompt)
  }

  throw new Error(`No single-select question within the first ${limit} questions`)
}

/** Press "I have finished answering" from the end-of-interview screen. */
export const finishInterview = async (page: Page, d: Driver): Promise<void> => {
  await expect(heading(page)).toHaveText(EN.interview.allAnswered)
  await d.activate(page.getByRole('button', { name: EN.interview.finish, exact: true }))
}

/**
 * Answer questions only until the interview offers to finish, then finish.
 *
 * The quiet "I have finished answering" button appears in a question screen's footer the
 * moment `interviewState.canFinish` turns true — every required question answered, optional
 * ones still ahead. That is a real path the kiosk offers and most patients will take it, so a
 * spec whose subject is a LATER screen can use it instead of paying for forty questions.
 *
 * `walkInterview` is still the right helper for anything asserting the shape of the
 * interview itself: this one deliberately stops early and therefore proves nothing about the
 * questions it never reached. Returns how many questions were answered on the way.
 */
export const finishEarly = async (page: Page, d: Driver, limit = 80): Promise<number> => {
  const finish = page.getByRole('button', { name: EN.interview.finish, exact: true })

  for (let answered = 0; answered < limit; answered += 1) {
    const prompt = await currentPrompt(page)
    if (prompt === EN.common.loading) {
      await interviewReady(page)
      continue
    }

    if (await finish.isVisible()) {
      await d.activate(finish)
      await expect(heading(page)).not.toHaveText(prompt)
      return answered
    }

    await answerQuestion(page, d)
    await d.activate(advanceButton(page))
    await expect(heading(page)).not.toHaveText(prompt)
  }

  throw new Error(`The interview never offered to finish within ${limit} questions`)
}

/** Send the answers and land on the thank-you screen. */
export const submitToDoctor = async (page: Page, d: Driver): Promise<void> => {
  await expect(heading(page)).toHaveText(EN.review.title)
  await d.activate(page.getByRole('button', { name: EN.review.submit, exact: true }))
  await expect(heading(page)).toHaveText(EN.done.title)
}

/**
 * The code printed on the last screen, exactly as the patient reads it.
 *
 * Raw text, separator included — `done-screen.tsx` renders `formatAccessCode`'s output, so
 * this returns `Y6B-Z77` and not `Y6BZ77`. Match it with `ACCESS_CODE_PATTERN`; pass it
 * through `bareAccessCode` when you need the value the server stores.
 */
export const accessCodeOnScreen = async (page: Page): Promise<string> => {
  const code = await page.locator('p.font-mono').first().textContent()
  return (code ?? '').trim()
}

/* ── Reading the server directly ─────────────────────────────────────────── */

/** The fields of `RenderedNotice` the suite reads. */
export type ServerNotice = {
  readonly version: string
  readonly locale: string
  readonly sha256: string
  readonly translationReviewed: boolean
  readonly fullyOnPremise: boolean
  readonly scopes: readonly { readonly scope: string }[]
}

/**
 * The notice as the server rendered it for THIS page's session.
 *
 * Two things here are easy to get wrong and both fail in a way that looks like a bug in the
 * kiosk. `page.request` rather than the bare `request` fixture, because the fixture keeps its
 * own cookie jar and `GET /api/consent/notice` calls `requireKiosk` — a fixture request
 * arrives without the kiosk session cookie and is refused. And the payload is unwrapped from
 * `data`, because `lib/api.ts`'s `ok()` nests every success under `{ data, meta }`; reading
 * `fullyOnPremise` off the top level yields `undefined`, which is falsy, which would silently
 * assert the "leaves the premises" sentence on a fully on-premise deployment.
 */
export const noticeFromServer = async (page: Page): Promise<ServerNotice> => {
  const response = await page.request.get('/api/consent/notice')
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as { readonly data: ServerNotice }
  return body.data
}
