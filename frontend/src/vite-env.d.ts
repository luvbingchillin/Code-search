/// <reference types="vite/client" />

declare module '*.nemo?nemo-ir' {
  import type { HostProvenance } from '@nemoir/web-runtime';

  export const ir: unknown;
  export const provenance: HostProvenance;
  export const compilerVersion: string;
  export const irVersion: string;
  export const source: string;

  const bundle: {
    ir: unknown;
    provenance: HostProvenance;
    compilerVersion: string;
    irVersion: string;
    source: string;
  };
  export default bundle;
}
