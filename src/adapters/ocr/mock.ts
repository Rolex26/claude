/**
 * The offline OCR adapter.
 *
 * It does not look at the image. It returns one of a few fixed fixture
 * prescriptions, chosen deterministically from the file size so the same upload
 * always produces the same text, and every fixture opens with a line saying it is
 * a fixture. A demo that shows OCR output must never be able to pass off a canned
 * string as a reading of the paper in someone's hand.
 */

import type { ImageInput, OcrOutput, OcrPort, PortHealth } from '@/ports'
import { healthy } from '@/ports'

const NAME = 'mock'

const MARKER = 'SAMPLE TEXT FROM THE MOCK OCR ADAPTER — NOT READ FROM THIS IMAGE'

const FIXTURES: readonly string[] = [
  [
    MARKER,
    'CITY AYURVEDA HOSPITAL — OPD',
    'Date: 12/07/2026',
    'Rx',
    '1. Tab. Amlodipine 5 mg  — 1 at night — 30 days',
    '2. Tab. Metformin 500 mg — 1 after breakfast, 1 after dinner — 30 days',
    '3. Ashwagandha churna 3 g — with warm water at bedtime — 15 days',
    'Advice: reduce salt, walk 30 minutes daily. Review after one month.',
  ].join('\n'),
  [
    MARKER,
    'DISTRICT LAB — BIOCHEMISTRY REPORT',
    'Haemoglobin      10.2 g/dL   (13.0 - 17.0)',
    'Fasting glucose  148 mg/dL   (70 - 100)',
    'HbA1c            8.1 %       (< 5.7)',
    'Serum creatinine 0.9 mg/dL   (0.7 - 1.3)',
    'TSH              3.4 mIU/L   (0.4 - 4.0)',
  ].join('\n'),
  [
    MARKER,
    'DISCHARGE SUMMARY (extract)',
    'Admitted 02/03/2026, discharged 05/03/2026.',
    'Treated for acute gastroenteritis with intravenous fluids.',
    'Discharge medication: Tab. Ondansetron 4 mg SOS, ORS sachets.',
    'Advised to return if fever crosses 100 F or vomiting restarts.',
  ].join('\n'),
]

export const mockOcr: OcrPort = {
  name: NAME,
  leftPremises: false,

  async extract(input: ImageInput): Promise<OcrOutput> {
    const index = input.bytes.length % FIXTURES.length
    return {
      text: FIXTURES[index] ?? MARKER,
      confidence: null,
      provenance: { adapter: NAME, modelId: null, leftPremises: false },
    }
  },

  async health(): Promise<PortHealth> {
    return healthy(NAME, 0, 'fixture text; the image is never read')
  },
}
