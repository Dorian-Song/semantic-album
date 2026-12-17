// The "Album text" workflow: tidy a description, sort it by the rules in Baserow, keep the record in Baserow.
// setup.mjs fills in what differs per installation (credentials, table and field ids).
import fs from 'node:fs';

const code = (file) => fs.readFileSync(new URL(`./code/${file}`, import.meta.url), 'utf8');

export const WORKFLOW_NAME = 'Album text';
export const TEXT_PATH = 'album-text';
export const DELETE_PATH = `${TEXT_PATH}/delete`;

/**
 * @param {{
 *   webhook: { id: string, name: string }, baserow: { id: string, name: string },
 *   rules: { table: number }, photos: { table: number, fields: Record<'Description' | 'Tags' | 'Categories' | 'Photo ID', number> }
 * }} ids
 */
export function buildWorkflow({ webhook, baserow, rules, photos }) {
  let n = 0;
  const node = (name, type, typeVersion, position, parameters, extra = {}) => ({
    id: `album-text-${++n}`,
    name,
    type: `n8n-nodes-base.${type}`,
    typeVersion,
    position,
    parameters,
    ...extra,
  });
  const receive = (name, path, position) =>
    node(name, 'webhook', 2.1, position, { httpMethod: 'POST', path, authentication: 'headerAuth', responseMode: 'responseNode', options: {} }, {
      webhookId: path.replace('/', '-'),
      credentials: { httpHeaderAuth: webhook },
    });
  const yes = (name, position, leftValue) =>
    node(name, 'if', 2.2, position, {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [{ id: name, leftValue, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
        combinator: 'and',
      },
      options: {},
    });
  const answer = (name, position, body, status) =>
    node(name, 'respondToWebhook', 1.5, position, { respondWith: 'json', responseBody: `={{ JSON.stringify(${body}) }}`, options: status ? { responseCode: status } : {} });
  // A short outage or rate limit of Baserow is ridden out here; a longer one is retried by Album.
  const table = (name, operation, tableId, position, parameters, extra = {}) =>
    node(name, 'baserow', 1.1, position, { authentication: 'databaseToken', resource: 'row', operation, tableId, ...parameters }, {
      credentials: { baserowTokenApi: baserow },
      retryOnFail: true,
      maxTries: 3,
      waitBetweenTries: 2000,
      ...extra,
    });
  const find = (name, position, photoId) =>
    table(name, 'getAll', photos.table, position, {
      returnAll: true,
      additionalOptions: { filters: { fields: [{ field: photos.fields['Photo ID'], operator: 'equal', value: photoId }] } },
    }, { alwaysOutputData: true });

  const sorted = "$('Apply category rules').first().json";
  const record = {
    dataToSend: 'defineBelow',
    fieldsUi: {
      fieldValues: [
        { fieldId: photos.fields.Description, fieldValue: `={{ ${sorted}.description }}` },
        { fieldId: photos.fields.Tags, fieldValue: `={{ ${sorted}.tags.join(', ') }}` },
        { fieldId: photos.fields.Categories, fieldValue: `={{ ${sorted}.ruleIds }}` },
        { fieldId: photos.fields['Photo ID'], fieldValue: `={{ ${sorted}.photoId }}` },
      ],
    },
  };

  const nodes = [
    receive('Receive description', TEXT_PATH, [0, 0]),
    node('Check request', 'code', 2, [220, 0], { mode: 'runOnceForEachItem', jsCode: code('check-request.js') }),
    yes('Valid?', [440, 0], '={{ $json.valid }}'),
    table('Read category rules', 'getAll', rules.table, [660, -100], { returnAll: true, additionalOptions: {} }, { alwaysOutputData: true }),
    node('Apply category rules', 'code', 2, [880, -100], { mode: 'runOnceForAllItems', jsCode: code('apply-rules.js') }),
    find('Find the photo record', [1100, -100], '={{ $json.photoId }}'),
    yes('Already there?', [1320, -100], '={{ $json.id !== undefined }}'),
    table('Update the record', 'update', photos.table, [1540, -200], { rowId: '={{ $json.id }}', ...record }),
    table('Add a record', 'create', photos.table, [1540, 0], record),
    answer('Return tidied text', [1760, -100], `{ photoId: ${sorted}.photoId, description: ${sorted}.description, tags: ${sorted}.tags, categories: ${sorted}.categories }`),
    answer('Reject invalid request', [660, 120], '{ message: $json.error }', 422),

    receive('Photo was deleted', DELETE_PATH, [0, 360]),
    find('Find its record', [220, 360], '={{ $json.body.photoId }}'),
    yes('Has a record?', [440, 360], '={{ $json.id !== undefined }}'),
    table('Delete the record', 'delete', photos.table, [660, 280], { rowId: '={{ $json.id }}' }),
    answer('Return deleted', [880, 280], '{ deleted: $input.all().length }'),
    answer('Return nothing to delete', [660, 440], '{ deleted: 0 }'),
  ];
  const to = (...names) => ({ main: names.map((name) => [{ node: name, type: 'main', index: 0 }]) });
  const connections = {
    'Receive description': to('Check request'),
    'Check request': to('Valid?'),
    'Valid?': to('Read category rules', 'Reject invalid request'),
    'Read category rules': to('Apply category rules'),
    'Apply category rules': to('Find the photo record'),
    'Find the photo record': to('Already there?'),
    'Already there?': to('Update the record', 'Add a record'),
    'Update the record': to('Return tidied text'),
    'Add a record': to('Return tidied text'),
    'Photo was deleted': to('Find its record'),
    'Find its record': to('Has a record?'),
    'Has a record?': to('Delete the record', 'Return nothing to delete'),
    'Delete the record': to('Return deleted'),
  };
  return { name: WORKFLOW_NAME, nodes, connections, settings: { executionOrder: 'v1' } };
}
