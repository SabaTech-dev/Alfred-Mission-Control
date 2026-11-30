/**
 * Module augmentation (this file is a module, not an ambient script, so the
 * `declare module` below MERGES with the real `react` types).
 *
 * @react-three/fiber derives its JSX intrinsic elements from the shape of the
 * `three` module. Because src/types/three-shims.d.ts reduces `three` to a
 * small typed surface, the derived catalogue loses the standard R3F element
 * names. The index signature below restores permissive JSX intrinsics so the
 * existing R3F elements (`<mesh>`, `<sphereGeometry>`, `<pointLight>`, ...)
 * keep compiling with `any` props.
 */
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      [element: string]: any;
    }
  }
}

export {};
