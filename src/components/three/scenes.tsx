'use client'

/**
 * The eight scenes, as geometry rather than as assets.
 *
 * ── Why nothing here loads a model ──────────────────────────────────────────
 * The obvious way to build this is eight `.glb` files and `useGLTF`. It was rejected, and
 * the reason is not file size.
 *
 * A `.glb` is a network request. On a kiosk that request happens while a patient is looking
 * at the screen, over a hospital network, possibly through a proxy that does not know the
 * MIME type, against a service worker that may or may not have precached it. Every one of
 * those is a way for a *decorative background* to become a visible failure on a clinical
 * tool — and the failure mode is the worst kind, because the page works and the panel looks
 * broken. `public/models/` exists with a README describing the drop-in path for a hospital
 * that wants to supply its own, and ships empty on purpose.
 *
 * Procedural geometry has none of that. It is in the JavaScript chunk the page already
 * needed, it cannot 404, it cannot be the wrong MIME type, it renders identically offline,
 * and it costs a few hundred bytes per scene instead of a few hundred kilobytes.
 *
 * ── The budget every scene is authored to ───────────────────────────────────
 * One draw call per distinct material, under 2000 triangles total, no shadow maps, no
 * post-processing, no textures. That is not a target — it is the ceiling, and it is stated
 * here rather than per scene so that adding a ninth scene means reading one number.
 *
 * Shadow maps are the specific exclusion worth naming: a single 1024² shadow map costs more
 * on an Intel iGPU than every scene in this file combined, and a decorative background does
 * not need to be lit correctly. `AdaptiveQuality` can scale resolution; it cannot scale a
 * shadow pass away, so the shadow pass never exists.
 *
 * ── Motion: slow, unsynchronised, never a signal ────────────────────────────
 * Every animation here is a slow drift on a period measured in seconds. Nothing pulses at a
 * rate that could read as urgency, nothing flashes, and no two scenes share a phase, so a
 * patient moving between screens never sees the background "respond" to what they did. A
 * background that appears to react to a clinical answer is making a claim, and §5 does not
 * let us make claims in decoration.
 *
 * `useFrame` runs only when `Stage` set `frameloop="always"` — see `frame-budget.ts`. Each
 * scene's animation is therefore already paused on an idle panel without any scene knowing
 * about it.
 *
 * ── Why `useRef` on the group and not state ─────────────────────────────────
 * Mutating `ref.current.rotation` inside `useFrame` is the fiber idiom and is not a lint
 * violation the way `setState` in a loop would be: it writes to the Three object graph,
 * which React does not own and does not need to reconcile. A `useState` per frame would put
 * sixty React renders a second behind a patient's touch handlers.
 */

import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Group, Mesh } from 'three'

import { SCENE_PALETTE } from './palette'

/**
 * The ceiling this file is authored to. Exported so the test suite can assert the scene
 * registry has not grown a member that ignores it.
 */
export const SCENE_BUDGET = {
  maxTriangles: 2_000,
  shadowMaps: 0,
  textures: 0,
} as const

/**
 * The shared material treatment.
 *
 * `flatShading` with a low-poly primitive is what lets these read as deliberate facets
 * rather than as a sphere that failed to tessellate — and it means the segment counts can
 * stay low enough to hit the triangle budget without looking like an error.
 *
 * `toneMapped={false}` because `Stage` renders with no tone mapping: the scenes sit behind
 * text at 7:1 contrast and ACES filmic would lift the background's luminance into that
 * ratio. The colours in `palette.ts` were measured as sRGB values, and tone mapping would
 * mean the thing on screen is not the thing that was measured.
 */
type FacetProps = {
  readonly color: string
  readonly opacity: number
}

const Facet = ({ color, opacity }: FacetProps) => (
  <meshStandardMaterial
    color={color}
    transparent
    opacity={opacity}
    flatShading
    toneMapped={false}
    roughness={0.85}
    metalness={0}
  />
)

/**
 * The light rig, shared by all eight.
 *
 * Two lights, no shadows. The ambient term is high because these are backgrounds: a
 * dramatically lit decorative object competes with the text in front of it, and the only
 * thing that must win a contrast comparison on this panel is the question.
 *
 * Both are neutral white. A tinted key light is the other place §5's warm colour creeps in —
 * "just a slightly warm fill" is marigold arriving through the back door, and it would tint
 * every scene at once.
 */
const Rig = () => (
  <>
    <ambientLight intensity={1.1} />
    <directionalLight position={[3, 5, 4]} intensity={0.55} castShadow={false} />
  </>
)

/**
 * Welcome — a slow horizon.
 *
 * A single large sphere sitting mostly below frame, turning slowly enough that the movement
 * is felt rather than watched. 32×16 segments is 960 triangles, the largest single object
 * in the file, and it is the one scene where that is worth spending: it is on screen while
 * the patient reads "this is not a diagnosis", which is the sentence they need to be calm
 * enough to absorb.
 */
export const WelcomeScene = () => {
  const group = useRef<Group>(null)

  useFrame((_, delta) => {
    if (group.current !== null) group.current.rotation.y += delta * 0.05
  })

  return (
    <group ref={group} position={[0, -2.6, 0]}>
      <Rig />
      <mesh>
        <sphereGeometry args={[2.4, 32, 16]} />
        <Facet color={SCENE_PALETTE.drapeGreen} opacity={0.22} />
      </mesh>
      <mesh scale={0.72}>
        <sphereGeometry args={[2.4, 16, 12]} />
        <Facet color={SCENE_PALETTE.drapeDeep} opacity={0.3} />
      </mesh>
    </group>
  )
}

/**
 * Resume — a torus, closing.
 *
 * The one shape in the set with no beginning. This screen is reached only by a patient who
 * walked away and came back, and the geometry says "continuous" rather than "restarting",
 * because their answers were in fact kept.
 */
export const ResumeScene = () => {
  const group = useRef<Group>(null)

  useFrame((_, delta) => {
    if (group.current !== null) {
      group.current.rotation.z += delta * 0.06
      group.current.rotation.x = -0.42
    }
  })

  return (
    <group ref={group}>
      <Rig />
      <mesh>
        <torusGeometry args={[1.9, 0.34, 10, 40]} />
        <Facet color={SCENE_PALETTE.drapeGreen} opacity={0.2} />
      </mesh>
    </group>
  )
}

/**
 * Consent — two forms that never meet.
 *
 * They drift on opposite phases and the gap between them never closes. The screen behind
 * this asks the patient to decide what may cross a boundary; a background whose halves
 * merged while they read it would be arguing with the question.
 */
export const ConsentScene = () => {
  const left = useRef<Mesh>(null)
  const right = useRef<Mesh>(null)

  useFrame((state) => {
    const t = state.clock.elapsedTime
    if (left.current !== null) left.current.position.y = Math.sin(t * 0.28) * 0.22
    if (right.current !== null) right.current.position.y = Math.sin(t * 0.28 + Math.PI) * 0.22
  })

  return (
    <group>
      <Rig />
      <mesh ref={left} position={[-1.6, 0, 0]} rotation={[0, 0.4, 0]}>
        <boxGeometry args={[1.5, 2.6, 0.18]} />
        <Facet color={SCENE_PALETTE.drapeGreen} opacity={0.18} />
      </mesh>
      <mesh ref={right} position={[1.6, 0, 0]} rotation={[0, -0.4, 0]}>
        <boxGeometry args={[1.5, 2.6, 0.18]} />
        <Facet color={SCENE_PALETTE.drapeDeep} opacity={0.22} />
      </mesh>
    </group>
  )
}

/**
 * Identity — one form, centred and held.
 *
 * An icosahedron at detail 1: 80 triangles, and the facets are large enough to read as a
 * cut stone rather than a low-poly sphere. It barely moves. This is the screen where a
 * patient types their name, and the least helpful thing a background can do while somebody
 * is entering text is move.
 */
export const IdentityScene = () => {
  const mesh = useRef<Mesh>(null)

  useFrame((state) => {
    if (mesh.current === null) return
    const t = state.clock.elapsedTime
    mesh.current.rotation.y = t * 0.07
    mesh.current.rotation.x = Math.sin(t * 0.16) * 0.12
  })

  return (
    <group>
      <Rig />
      <mesh ref={mesh}>
        <icosahedronGeometry args={[1.8, 1]} />
        <Facet color={SCENE_PALETTE.drapeGreen} opacity={0.2} />
      </mesh>
    </group>
  )
}

/**
 * Interview — a row that rises, and does not indicate progress.
 *
 * Five columns at fixed heights that breathe on staggered phases. It is deliberately NOT
 * wired to the question index: a background that filled up as the patient advanced would be
 * a second progress indicator disagreeing with `ProgressRail`, and the rail is the one that
 * is honest about how many questions remain.
 *
 * `useMemo` on the layout so the array is not rebuilt per frame; the heights are constants,
 * and only the scale is animated.
 */
export const InterviewScene = () => {
  const group = useRef<Group>(null)

  const columns = useMemo(
    () => [
      { x: -2.4, h: 1.4, phase: 0 },
      { x: -1.2, h: 2.1, phase: 0.9 },
      { x: 0, h: 2.8, phase: 1.8 },
      { x: 1.2, h: 2.0, phase: 2.7 },
      { x: 2.4, h: 1.3, phase: 3.6 },
    ],
    [],
  )

  useFrame((state) => {
    if (group.current === null) return
    const t = state.clock.elapsedTime
    group.current.children.forEach((child, index) => {
      const column = columns[index]
      if (column === undefined) return
      child.scale.y = 1 + Math.sin(t * 0.4 + column.phase) * 0.07
    })
  })

  return (
    <>
      <Rig />
      <group ref={group} position={[0, -1.4, 0]}>
        {columns.map((column) => (
          <mesh key={column.x} position={[column.x, column.h / 2, 0]}>
            <boxGeometry args={[0.7, column.h, 0.7]} />
            <Facet
              color={column.x === 0 ? SCENE_PALETTE.drapeDeep : SCENE_PALETTE.drapeGreen}
              opacity={0.18}
            />
          </mesh>
        ))}
      </group>
    </>
  )
}

/**
 * Documents — sheets, stacked and offset.
 *
 * Thin boxes at slight angles. The only scene where the objects overlap, because overlap is
 * the subject: this screen is where a patient photographs the prescriptions and reports they
 * brought with them.
 */
export const DocumentsScene = () => {
  const group = useRef<Group>(null)

  useFrame((state) => {
    if (group.current === null) return
    group.current.rotation.y = Math.sin(state.clock.elapsedTime * 0.2) * 0.18
  })

  return (
    <group ref={group} rotation={[0.2, 0, 0]}>
      <Rig />
      <mesh position={[-0.3, 0.24, -0.2]} rotation={[0, 0, -0.14]}>
        <boxGeometry args={[2.6, 3.4, 0.08]} />
        <Facet color={SCENE_PALETTE.drapeGreen} opacity={0.16} />
      </mesh>
      <mesh position={[0.34, -0.16, 0.2]} rotation={[0, 0, 0.1]}>
        <boxGeometry args={[2.6, 3.4, 0.08]} />
        <Facet color={SCENE_PALETTE.drapeDeep} opacity={0.2} />
      </mesh>
    </group>
  )
}

/**
 * Review — a settled grid, almost static.
 *
 * The slowest scene in the set by design. The patient is re-reading their own answers before
 * submitting them, which is the highest-stakes reading on the kiosk, and the background's
 * only job is to not pull the eye off it.
 */
export const ReviewScene = () => {
  const group = useRef<Group>(null)

  useFrame((state) => {
    if (group.current === null) return
    group.current.position.y = Math.sin(state.clock.elapsedTime * 0.12) * 0.1
  })

  const rows = useMemo(() => [1.5, 0.5, -0.5, -1.5], [])

  return (
    <>
      <Rig />
      <group ref={group}>
        {rows.map((y, index) => (
          <mesh key={y} position={[0, y, 0]}>
            <boxGeometry args={[4.2, 0.5, 0.12]} />
            <Facet
              color={index === rows.length - 1 ? SCENE_PALETTE.drapeDeep : SCENE_PALETTE.drapeGreen}
              opacity={0.14}
            />
          </mesh>
        ))}
      </group>
    </>
  )
}

/**
 * Done — an opening, above.
 *
 * The welcome horizon inverted: the mass that sat below frame at the start sits above it
 * here. It is not a tick and not a badge. The patient has finished answering questions,
 * which is emphatically not the same as having been told something about their health, and a
 * checkmark on this screen would be read as the second thing (§5).
 */
export const DoneScene = () => {
  const group = useRef<Group>(null)

  useFrame((_, delta) => {
    if (group.current !== null) group.current.rotation.y -= delta * 0.04
  })

  return (
    <group ref={group} position={[0, 3.1, 0]}>
      <Rig />
      <mesh>
        <sphereGeometry args={[2.6, 32, 16]} />
        <Facet color={SCENE_PALETTE.drapeGreen} opacity={0.2} />
      </mesh>
      <mesh scale={0.66}>
        <sphereGeometry args={[2.6, 16, 12]} />
        <Facet color={SCENE_PALETTE.drapeDeep} opacity={0.26} />
      </mesh>
    </group>
  )
}
