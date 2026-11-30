// Minimal ambient declarations for 3D helpers that ship without their own
// types. @types/three covers `three` itself; three-stdlib and
// troika-three-text do not. Declare only the surface actually used — extend
// these when new members are imported, never re-export all of `three`.
declare module "three-stdlib" {
  export class Line2 {}
}

declare module "troika-three-text" {
  export function configureTextBuilder(options: { unicodeFontsURL: string }): void;
}
