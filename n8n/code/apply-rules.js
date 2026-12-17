// Sorts the photo into categories by the "Category rules" table in Baserow. Runs once for all items: each item is
// one rule, {Category, Words}, where Words is a comma-separated list. A rule applies when one of its words, or its
// plural, is in the description or the tags. Change the table and the next photo follows the new rules.
const photo = $('Check request').first().json;
const text = `${photo.description} ${photo.tags.join(' . ')}`.toLowerCase();
const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
const appears = (word) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(s|es)?(?![\\p{L}\\p{N}])`, 'u').test(text);

const matching = $input
  .all()
  .map((item) => item.json)
  .filter((rule) => rule.Category && (rule.Words ?? '').toLowerCase().split(',').map((w) => w.trim()).filter(Boolean).some(appears));

return [{ json: { ...photo, categories: [...new Set(matching.map((r) => r.Category.trim()))], ruleIds: matching.map((r) => r.id) } }];
