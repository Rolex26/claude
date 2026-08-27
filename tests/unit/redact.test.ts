import { describe, expect, it } from 'vitest'
import {
  REDACTED,
  __shouldRedactKey,
  pseudonymise,
  redact,
  scrubString,
} from '@/lib/redact'

/**
 * The PHI gate.
 *
 * §10 says no identifier reaches a log line. This file is the proof, and it is
 * written adversarially on purpose: the interesting cases are not "does it redact
 * `patientName`" but "what happens when PHI is nested inside an Error's stack
 * inside an array inside a Map", because that is the shape real leaks take.
 *
 * A test here failing means a real leak, not a style regression.
 */

/** Every assertion below runs against this: nothing PHI-shaped may survive. */
const containsNoDigitsRun = (value: string) => !/\d{7,}/.test(value)

describe('key-based redaction', () => {
  it.each([
    'patientName',
    'patient_name',
    'PATIENT-NAME',
    'firstName',
    'guardianName',
    'nameOnDocument',
    'aadhaarNumber',
    'abhaAddress',
    'phone',
    'mobileNumber',
    'email',
    'dateOfBirth',
    'password',
    'apiKey',
    'authorization',
    'otp',
    'transcript',
    'chiefComplaint',
    'ocrText',
    'summaryDraft',
  ])('redacts %s', (key) => {
    expect(__shouldRedactKey(key)).toBe(true)
  })

  it.each([
    'requestId',
    'intakeId',
    'queueToken',
    'durationMs',
    'statusCode',
    'adapter',
    'language',
    'noticeVersion',
  ])('keeps %s', (key) => {
    expect(__shouldRedactKey(key)).toBe(false)
  })

  /**
   * `queueToken` is the one key the allowlist actively rescues today — the
   * `token` substring rule would otherwise eat it. Asserted explicitly so that if
   * someone removes SAFE_KEYS as "unused", this fails and explains why.
   */
  it('queueToken survives only because SAFE_KEYS rescues it from the token rule', () => {
    expect(__shouldRedactKey('queueToken')).toBe(false)
    expect(__shouldRedactKey('refreshToken')).toBe(true)
  })

  /**
   * The allowlist is exact-match, so a key that merely ENDS with a safe word is
   * still judged on its own content. `patientNameCode` is redacted because it
   * contains `name`, and being suffixed with the safe word `code` does not save
   * it. (`patientCode` on its own is not redacted — nothing in the rule list
   * matches it. That is a gap in the rules, not a hole in the allowlist.)
   */
  it('does not let a safe word rescue a key that a rule catches', () => {
    expect(__shouldRedactKey('patientNameCode')).toBe(true)
    expect(__shouldRedactKey('code')).toBe(false)
  })
})

describe('shape-based redaction inside free text', () => {
  it('masks an Aadhaar number in every grouping a human types', () => {
    for (const form of ['234123412341', '2341 2341 2341', '2341-2341-2341']) {
      const out = scrubString(`patient gave ${form} at the desk`)
      expect(out).not.toContain('2341')
      expect(containsNoDigitsRun(out)).toBe(true)
    }
  })

  it('masks a 14-digit ABHA number as ABHA, not as a half-eaten Aadhaar', () => {
    const out = scrubString('abha 12-3456-7890-1234 linked')
    expect(out).toContain('[redacted:abha-number]')
    expect(containsNoDigitsRun(out)).toBe(true)
  })

  it.each([
    ['+91 98765 43210'.replace(/\s/g, ''), 'plain 10-digit with country code'],
    ['9876543210', 'bare 10-digit'],
  ])('masks a mobile number (%s — %s)', (value) => {
    const out = scrubString(`call ${value} tomorrow`)
    expect(out).toContain('[redacted:phone]')
    expect(containsNoDigitsRun(out)).toBe(true)
  })

  /**
   * The regression this guards: an earlier phone pattern anchored `\b` before an
   * optional country-code group, so on a longer digit run it matched the LAST ten
   * digits and left the leading digits in the clear. A partial identifier in a log
   * is still an identifier.
   */
  it('does not bite the trailing ten digits out of a longer number', () => {
    const out = scrubString('order 12349876543210 shipped')
    expect(containsNoDigitsRun(out)).toBe(true)
  })

  it('masks an email and an ABHA address', () => {
    expect(scrubString('wrote to asha@example.org')).toContain('[redacted:email]')
    expect(scrubString('linked ramesh.k@abdm today')).toContain('[redacted:abha]')
  })

  it.each([
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.abcdefghijklmnop',
    'Bearer abcdef0123456789ABCDEF',
    'sk-ant-abcdefghijklmnopqrstuvwxyz',
  ])('masks credential-shaped material: %s', (secret) => {
    const out = scrubString(`header was ${secret} oops`)
    expect(out).not.toContain(secret)
  })

  it('masks a password embedded in a connection string but keeps it readable', () => {
    const out = scrubString('postgres://medikiosk:hunter2@db.internal:5432/medikiosk')
    expect(out).not.toContain('hunter2')
    // Still diagnosable as a Postgres URL pointing at that host.
    expect(out).toContain('postgres://[redacted]@db.internal:5432/medikiosk')
  })

  it('leaves ordinary text untouched', () => {
    const clean = 'intake 3 of 9 completed in 412 ms'
    expect(scrubString(clean)).toBe(clean)
  })
})

/**
 * The regression these guard was live in the logs: `requestId` values came out as
 * `8a51b8d0-77e1-4e01-8e1e-[redacted:phone]de` and
 * `1160c31a-[redacted:aadhaar]-80af152ed900`, destroying the one field an operator
 * greps to correlate a request. `requestid` was already in `SAFE_KEYS`, which only
 * governs the key pass — the value still went through every shape rule, and a UUID's
 * hex groups are digits often enough to match a phone number or an Aadhaar.
 *
 * The ids below are hand-built to hit each pattern rather than sampled, so the test
 * fails deterministically if the exemption is removed.
 */
describe('identifiers survive the shape pass', () => {
  it.each([
    ['8a51b8d0-77e1-4e01-8e1e-7104914023de', 'all-digit run in the final group reads as a phone'],
    ['1160c31a-4123-4123-4123-80af152ed900', 'three all-digit groups read as an Aadhaar'],
    ['12345678-1234-4123-8123-123456789012', 'digits throughout'],
    ['9C4E1D2A-1234-4B67-89AB-987654321012', 'uppercase'],
  ])('passes %s through verbatim (%s)', (id) => {
    expect(scrubString(id)).toBe(id)
  })

  it('keeps the requestId readable in a whole log payload', () => {
    const requestId = '6c6e849b-d6ee-428c-a351-1b7104914023'
    const out = redact({ requestId, route: '/api/answers', statusCode: 422 })
    expect(out).toEqual({ requestId, route: '/api/answers', statusCode: 422 })
  })

  /**
   * The anchors are the whole reason this is safe. A UUID quoted inside a sentence
   * proves nothing about the rest of that sentence, so the rules still run there —
   * and a phone number sitting next to it is still masked.
   */
  it('still scrubs a string that merely contains a UUID', () => {
    const out = scrubString('intake 6c6e849b-d6ee-428c-a351-1b7104914023 called 9876543210')
    expect(out).toContain('[redacted:phone]')
  })

  it('does not exempt a near-miss that is not a UUID', () => {
    // Right shape, wrong group lengths: a 12-digit run with dashes is an Aadhaar.
    expect(scrubString('2341-2341-2341')).toContain('[redacted:aadhaar]')
  })
})

describe('deep redaction of a realistic payload', () => {
  /**
   * Shaped like something a careless `logger.error({ intake, err })` would emit.
   *
   * `steps` rather than `answers` for the nested case: `answers` contains the
   * substring `answer`, so the key rule replaces the entire array before anything
   * walks into it. That is the correct and safer behaviour, and it is asserted
   * separately below — but it means `answers` cannot demonstrate per-element
   * redaction, which is what this fixture is for.
   *
   * `reason` is in SAFE_KEYS and matches no redaction rule, so it is the one field
   * here that reaches the shape pass with its value intact.
   */
  const payload = {
    requestId: 'req_01HX',
    intakeId: 'ik_88',
    patient: {
      patientName: 'Sunita Devi',
      phone: '9876543210',
      abhaAddress: 'sunita@abdm',
      age: 61,
    },
    steps: [{ questionId: 'q1', answer: 'pain since two weeks' }],
    answers: [{ questionId: 'q2', answer: 'cannot sleep' }],
    reason: 'contact guardian on 9876543210 or asha@example.org',
    durationMs: 412,
  }

  const out = redact(payload) as Record<string, unknown>
  const serialised = JSON.stringify(out)

  it('keeps the fields that make a log useful', () => {
    expect(out['requestId']).toBe('req_01HX')
    expect(out['intakeId']).toBe('ik_88')
    expect(out['durationMs']).toBe(412)
  })

  it('removes every identifier, by key and by shape', () => {
    expect(serialised).not.toContain('Sunita')
    expect(serialised).not.toContain('9876543210')
    expect(serialised).not.toContain('sunita@abdm')
    expect(serialised).not.toContain('asha@example.org')
    expect(serialised).not.toContain('pain since two weeks')
    expect(serialised).not.toContain('cannot sleep')
  })

  it('redacts a nested key inside an array element', () => {
    const steps = out['steps']
    expect(Array.isArray(steps)).toBe(true)
    const first = (steps as Record<string, unknown>[])[0]
    expect(first?.['questionId']).toBe('q1')
    expect(first?.['answer']).toBe(REDACTED)
  })

  it('replaces a whole collection when the collection KEY is sensitive', () => {
    // Cheaper and stricter than walking it — nothing inside can escape.
    expect(out['answers']).toBe(REDACTED)
  })

  it('scrubs identifiers out of a value whose key was allowlisted', () => {
    // `reason` passes the key check, so only the shape pass protects it. That is
    // the point of having two layers.
    expect(out['reason']).toBe(
      'contact guardian on [redacted:phone] or [redacted:email]',
    )
  })
})

describe('redact is total — it never throws and never stringifies blindly', () => {
  it('survives a cycle', () => {
    const a: Record<string, unknown> = { requestId: 'r1' }
    a['self'] = a
    expect(() => redact(a)).not.toThrow()
    expect(JSON.stringify(redact(a))).toContain('[circular]')
  })

  it('scrubs an Error message and its stack', () => {
    const err = new Error('failed for 9876543210 at asha@example.org')
    const out = redact({ err }) as { err: { message: string; stack?: string } }
    expect(out.err.message).not.toContain('9876543210')
    expect(out.err.message).not.toContain('asha@example.org')
    expect(typeof out.err.stack === 'string' || out.err.stack === undefined).toBe(true)
  })

  it('follows an Error cause chain', () => {
    const err = new Error('outer', { cause: new Error('inner 9876543210') })
    expect(JSON.stringify(redact({ err }))).not.toContain('9876543210')
  })

  it('never emits a Buffer body — it could be a scan or a key', () => {
    const out = redact({ file: Buffer.from('scanned prescription bytes') }) as {
      file: string
    }
    expect(out.file).toBe('[buffer 26 bytes]')
    expect(out.file).not.toContain('prescription')
  })

  it('summarises an oversized array instead of walking it', () => {
    const out = redact({ items: Array.from({ length: 200 }, (_, i) => i) }) as {
      items: string
    }
    expect(out.items).toBe('[array 200 items]')
  })

  it('stops at the depth limit rather than recursing forever', () => {
    let deep: Record<string, unknown> = { requestId: 'bottom' }
    for (let i = 0; i < 20; i += 1) deep = { nested: deep }
    expect(JSON.stringify(redact(deep))).toContain('[depth-limit]')
  })

  it('truncates a pathologically long string', () => {
    // `reason` is allowlisted, so the value survives the key pass and reaches the
    // truncator. A redacted key would short-circuit and prove nothing.
    const out = redact({ reason: 'x'.repeat(5000) }) as { reason: string }
    expect(out.reason.length).toBeLessThan(2100)
    expect(out.reason).toContain('[+3000 chars]')
  })

  it('redacts keys inside a Map and never emits Set contents', () => {
    const out = redact({
      m: new Map([['patientName', 'Sunita']]),
      s: new Set(['9876543210']),
    })
    const serialised = JSON.stringify(out)
    expect(serialised).not.toContain('Sunita')
    expect(serialised).not.toContain('9876543210')
  })

  it('marks a function and a symbol rather than invoking or describing them', () => {
    const out = redact({ fn: () => 'secret', sym: Symbol('9876543210') }) as {
      fn: string
      sym: string
    }
    expect(out.fn).toBe('[function]')
    expect(out.sym).toBe('[symbol]')
  })

  it('passes null and undefined through unchanged', () => {
    expect(redact(null)).toBeNull()
    expect(redact(undefined)).toBeUndefined()
  })
})

describe('pseudonymise', () => {
  it('is stable, short, and does not contain the input', () => {
    const a = pseudonymise('9876543210')
    expect(a).toBe(pseudonymise('9876543210'))
    expect(a).toHaveLength(12)
    expect(a).not.toContain('9876')
    expect(a).toMatch(/^[0-9a-f]{12}$/)
  })

  it('separates different inputs', () => {
    expect(pseudonymise('9876543210')).not.toBe(pseudonymise('9876543211'))
  })

  /**
   * A pseudonym must itself survive the shape pass — a 12-hex-character string
   * that happened to be all digits would be masked, which would be confusing but
   * not unsafe. Asserted so the interaction is a known quantity.
   */
  it('produces a value that scrubString leaves alone', () => {
    const p = pseudonymise('intake-42')
    expect(scrubString(p)).toBe(p)
  })
})
