/// <reference path="./node_modules/@nativescript/types-android/lib/android-35.d.ts" />

declare module "*.blp?shared-tree" {
  import type { build } from "@gjsify/adwaita-nativescript/builder";
  const tree: Parameters<typeof build>[0];
  export default tree;
}

/** The desktop's templates; see `app/src/frontends/desktop/blp.d.ts`. */
declare module "*.blp?template" {
  const template: string;
  export default template;
}

/** The address of a worker's bundle, from the root of the app. */
declare module "*?worker&url" {
  const url: string;
  export default url;
}

/** The desktop's tests that also run on a phone, collected by `vite.device-tests.config.ts`. */
declare module "virtual:core-tests" {
  import type { run } from "@gjsify/unit";
  const suites: Parameters<typeof run>[0];
  export default suites;
}
