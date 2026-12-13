// M3a: where the garment catalog and the anatomy come from at play time. scene.mjs points this at the world's cast pack
// (the server's /worlds answer: `catalog` from the packs world.json names, `anatomy` the shared anatomy file, `silhouette` the M3d silhouette table). Tests may
// point it at their own data. Empty ({}) until a world is known: nothing is laid out, every item is shown by name.
let source = () => null;
export function configureOutfit(fn) { source = typeof fn === 'function' ? fn : () => null; }
export function outfitData() {
    let d = null;
    try { d = source(); } catch { d = null; }
    return d && typeof d === 'object' ? d : {};
}
/** The garment names the model may use (the world's catalog, lowercase, deduped): Remember's wearing and the tracker's outfit action. */
export function garmentList() {
    const g = outfitData().catalog?.garments ?? {};
    const names = Object.values(g).map(x => String(x?.name ?? '').trim().toLowerCase()).filter(Boolean);
    return names.length ? [...new Set(names)].join(', ') : '(none in this world)';
}
