// Checks and tidies one photo description sent by Semantic Album. Runs once for each item.
// Input: the webhook body {photoId, description, tags}. Output: {valid: false, error} or the tidied text.
// Only text arrives here; photos never leave the user's computer except for the AI description itself.
const body = $json.body ?? {};
const fail = (error) => ({ json: { valid: false, error } });

if (typeof body.photoId !== 'string' || !/^[\w-]{1,64}$/.test(body.photoId)) return fail('photoId must be an ID');
if (typeof body.description !== 'string' || body.description.trim() === '') return fail('description must be text');
if (body.description.length > 2000) return fail('description is longer than 2000 characters');
if (body.tags !== undefined && !Array.isArray(body.tags)) return fail('tags must be a list');

let description = body.description.replace(/\s+/g, ' ').trim();
description = description.charAt(0).toUpperCase() + description.slice(1);
if (!/[.!?"')]$/.test(description)) description += '.';

const tidy = (tag) => tag.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, ' ').trim();
const tags = [...new Set((body.tags ?? []).filter((t) => typeof t === 'string').map(tidy))].filter((t) => t && t.length <= 40).slice(0, 15);

return { json: { valid: true, photoId: body.photoId, description, tags } };
