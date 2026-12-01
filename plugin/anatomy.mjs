// The body-zone data (plugin/catalog/anatomy.json), read once. Server only: the helpers over it are in shared/zones.mjs.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkAnatomy } from './shared/zones.mjs';

export const ANATOMY_FILE = fileURLToPath(new URL('./catalog/anatomy.json', import.meta.url));

/** Read and check an anatomy file. Throws a message naming the file and the first problems. */
export function loadAnatomy(file = ANATOMY_FILE) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const bad = checkAnatomy(data);
    if (bad.length) throw new Error(`${file}: ${bad.slice(0, 3).join('; ')}`);
    return data;
}

export const ANATOMY = loadAnatomy();
