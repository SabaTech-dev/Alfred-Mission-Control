/**
 * Ambient module declarations for the 3D ecosystem packages that ship no
 * TypeScript type declarations in this install:
 *
 * - `three` (0.183.x): no "types" field and no .d.ts output in the package.
 * - `troika-three-text` (0.52.x): ships no "types" field either.
 * - `three-stdlib`: not a direct dependency; it is resolved transitively
 *   through @react-three/drei and imported here only as types.
 *
 * Each name is declared as both a value (`const X: any`) and a type
 * (`type X = { [k: string]: any }`) so that existing code keeps compiling in
 * value position (`new THREE.MeshStandardMaterial(...)`) and type position
 * (`useRef<Mesh>(null)`, `import type { Line2 }`), mirroring the effective
 * typing before TypeScript 6.0.3. If real type packages are installed later
 * (e.g. @types/three), this file can be deleted.
 */
declare module "three" {
  export type Mesh = { [k: string]: any };
  export type MeshBasicMaterial = { [k: string]: any };
  export type MeshStandardMaterial = { [k: string]: any };
  export type MeshStandardMaterialParameters = { [k: string]: any };
  export type Vector3 = { [k: string]: any };
  export type Group = { [k: string]: any };
  export type Timer = { [k: string]: any };
  export type Clock = { [k: string]: any };
  export type CanvasTexture = { [k: string]: any };
  export type QuadraticBezierCurve3 = { [k: string]: any };

  export const Mesh: any;
  export const MeshBasicMaterial: any;
  export const MeshStandardMaterial: any;
  export const Vector3: any;
  export const Group: any;
  export const Timer: any;
  export const Clock: any;
  export const CanvasTexture: any;
  export const QuadraticBezierCurve3: any;
  export const RepeatWrapping: any;
  export const MathUtils: any;
}

declare module "three-stdlib" {
  export type Line2 = { [k: string]: any };
}

declare module "troika-three-text" {
  export const configureTextBuilder: any;
}
