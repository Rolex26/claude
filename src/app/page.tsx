import { SHIPPED_LANGUAGES } from '@/lib/i18n/languages'

/**
 * Phase 0 placeholder. Replaced by the pitch-site home in Phase 6.
 *
 * It exists to prove three things compile and render, not to look like anything:
 *   1. the kiosk (bone) surface, which is `:root`
 *   2. the pitch (slate) surface, which is `[data-surface="pitch"]` re-mapping
 *      the same semantic token names — one scale, two surfaces, no second sheet
 *   3. the kiosk type scale and the urgency triple
 *
 * The language list is rendered from SHIPPED_LANGUAGES rather than written out,
 * because §2 forbids printing a language count and the same discipline applies
 * to printing a hand-maintained list: if the registry and the screen can
 * disagree, eventually they will.
 *
 * Both sections are full-bleed with a capped inner column, so the surface colours
 * still reach the window edge while the text stops at a readable measure. It is also
 * the fourth thing this page now proves: that the compact type and gutter columns in
 * globals.css apply to the pitch surface as well as the kiosk one.
 */
export default function Page() {
  return (
    <main id="main" className="min-h-dvh">
      {/* ── Kiosk surface: light on bone. This is :root, the default. ───── */}
      <section className="bg-background px-gutter py-gutter-lg text-foreground">
        <div className="mx-auto w-full max-w-6xl">
          <p className="text-kiosk-meta text-muted-foreground">
            Phase 0 · tokens and toolchain only
          </p>

          <h1 className="mt-4 text-kiosk-title text-foreground">MediKiosk</h1>

          <p className="mt-2 max-w-[48ch] text-kiosk-lead text-muted-foreground">
            The machine collects. The doctor decides.
          </p>

          <h2 className="mt-10 text-kiosk-question text-foreground md:mt-12">
            Where does it hurt?
          </h2>

          <p className="mt-6 max-w-[52ch] text-kiosk-body">
            A sample of body copy at 24px, which is the smallest size a patient is
            shown for anything they have to read and act on.
          </p>

          {/* The urgency triple: marigold fill, ink label, marigold-ink hairline.
              The label is ink because marigold-ink on marigold is 3.61:1. */}
          <p className="mt-8 inline-block rounded-lg border-2 border-urgency-border bg-urgency px-6 py-3 text-kiosk-meta text-urgency-foreground">
            Needs a doctor sooner
          </p>

          <div className="mt-10 flex flex-wrap gap-4">
            <button
              type="button"
              className="min-h-touch-min rounded-lg bg-primary px-8 text-kiosk-option text-primary-foreground md:min-h-touch md:px-10"
            >
              Continue
            </button>
            <button
              type="button"
              className="min-h-touch-min rounded-lg border-2 border-border bg-secondary px-8 text-kiosk-option text-secondary-foreground md:min-h-touch md:px-10"
            >
              Read to me
            </button>
          </div>

          <p className="mt-10 text-kiosk-body text-destructive">
            Validation errors are this colour, and urgency is never this colour.
          </p>

          <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-3 md:mt-12 md:gap-x-8">
            {SHIPPED_LANGUAGES.map((language) => (
              <li
                key={language.code}
                lang={language.code}
                dir={language.dir}
                className="text-kiosk-option"
              >
                {language.nativeName}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Pitch surface: dark on wet slate. Same token names, re-mapped. ── */}
      <section
        data-surface="pitch"
        className="dark bg-background px-gutter py-gutter-lg text-foreground"
      >
        <div className="mx-auto w-full max-w-6xl">
          <p className="text-pitch-caption text-muted-foreground">
            Same semantic tokens, different surface
          </p>

          <h2 className="mt-3 text-pitch-h2">Six A.M. Monsoon OPD</h2>

          <p className="mt-4 max-w-[60ch] text-pitch-body text-foreground">
            Nothing below is a second stylesheet. Every colour on this section is
            the same token name used above.
          </p>

          <div className="mt-8 rounded-lg border border-border bg-card p-5 md:p-8">
            <p className="text-pitch-lead text-card-foreground">
              A raised card on the pitch surface.
            </p>
            <p className="mt-2 text-pitch-body text-card-foreground">
              Its body text is card-foreground, not muted-foreground — muted on
              this surface measures 4.03:1 and fails, so it is not offered here.
            </p>
          </div>

          <p className="mt-8 inline-block rounded-lg bg-urgency px-5 py-2 text-pitch-caption text-urgency-foreground">
            Urgency, restyled by the surface
          </p>
        </div>
      </section>
    </main>
  )
}
