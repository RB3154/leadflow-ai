// Runs a Code node exactly as stored in a workflow JSON file, inside a Node.js
// `vm` sandbox that mimics the n8n globals the node uses ($input, $env, $, ...).
// This means the unit tests exercise the real shipped code, not a copy.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadWorkflow(file) {
  return JSON.parse(readFileSync(join(ROOT, 'workflows', file), 'utf8'));
}

export function getCode(file, nodeName) {
  const wf = loadWorkflow(file);
  const node = wf.nodes.find((n) => n.name === nodeName);
  if (!node) throw new Error(`Node "${nodeName}" not found in ${file}`);
  return node.parameters.jsCode;
}

export function readJson(rel) {
  return JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
}

const wrapItems = (items) => items.map((json) => ({ json }));

/**
 * @param {string} file       workflow file name
 * @param {string} nodeName   Code node name
 * @param {object} opts
 *   input:  array of json objects for $input
 *   nodes:  { 'Node Name': [json, ...] } for $('Node Name')
 *   env:    $env values
 *   executionId
 */
export async function runCode(file, nodeName, { input = [{}], nodes = {}, env = {}, executionId = '42' } = {}) {
  const source = getCode(file, nodeName);
  const inputItems = wrapItems(input);
  const $ = (name) => {
    if (!(name in nodes)) throw new Error(`Test did not provide data for node "${name}"`);
    const items = wrapItems(nodes[name]);
    return { first: () => items[0], all: () => items, item: items[0], isExecuted: items.length > 0 };
  };
  const context = vm.createContext({
    $input: { first: () => inputItems[0], all: () => inputItems, item: inputItems[0] },
    $env: env,
    $execution: { id: executionId },
    $,
    console,
    Date, JSON, Math, Number, String, Object, Array, RegExp, Set, Map, Intl, isNaN,
  });
  const script = new vm.Script(`(async () => {\n${source}\n})()`, { filename: `${nodeName}.js` });
  const result = await script.runInContext(context);
  // Return plain objects (vm objects have a different prototype chain).
  return JSON.parse(JSON.stringify(result));
}
