// LD-22: explicit synonym groups for body parts and features, sure shots only (Knarfy: when in doubt, a name is a new
// feature; no fuzzy or typo matching). Each group lists names for one and the same part. A typed name is matched in its
// name form (case, underscores, hyphens and spaces ignored, last word singular), so plurals need no entry of their own.
// A synonym only ever maps onto a feature key the person already has; it never renames a new feature.
// Left out on purpose: chest / breasts / pecs (not the same part), crest, mane / hair, belly / stomach / abdomen,
// butt / buttocks / behind / rear, crotch / groin / privates, member / penis, fangs / teeth, claws / nails, paws / feet,
// snout / nose, locks / hair. A word in this file must be safe to add to the person's existing key in the same group.
export const FEATURE_SYNONYM_GROUPS = [
    // Bust and bosom name the breasts themselves.
    ['breasts', 'bust', 'bosom'],
    // A navel and a belly button are the same thing.
    ['navel', 'belly_button'],
    // An underarm is an armpit.
    ['armpit', 'underarm'],
];
