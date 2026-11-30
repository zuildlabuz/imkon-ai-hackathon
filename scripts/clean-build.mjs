import {rm} from 'node:fs/promises';
// Only generated deployment output, never source or user uploads.
await rm(new URL('../dist/',import.meta.url),{recursive:true,force:true});
