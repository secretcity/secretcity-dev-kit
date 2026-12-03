/// <reference types="vite/client" />

/** The release the site shows, written into the bundle by `vite.config.ts` from the root package.json and Git. */
declare const __KIT_RELEASE__: {
  readonly release: string;
  readonly tag: string;
  readonly commit: string;
};
