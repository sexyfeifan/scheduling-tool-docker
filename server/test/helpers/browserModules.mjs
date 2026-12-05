import fs from 'node:fs/promises';
const sources = new Map();
export async function browserModule(url) {
  if (sources.has(url.href)) return sources.get(url.href);
  let source = await fs.readFile(url, 'utf8');
  for (const match of [...source.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)]) {
    source = source.replace(match[0], `from '${await browserModule(new URL(match[1], url))}'`);
  }
  const result = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  sources.set(url.href, result); return result;
}

export class Element {
  constructor() {
    this.children = []; this.style = {}; this.dataset = {}; this.handlers = {};
    this.attributes = {}; this.value = ''; this.textContent = ''; this.innerHTML = '';
    const classes = new Set();
    this.classList = { add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)), contains: name => classes.has(name),
      toggle(name, force) { if (force ?? !classes.has(name)) classes.add(name); else classes.delete(name); } };
  }
  appendChild(child) { this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  replaceChildren(...children) { this.children = [...children]; }
  addEventListener(event, handler) { this.handlers[event] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  querySelectorAll(selector) { return selector === '.person-card-item' ? this.children.filter(child => child.className === 'person-card-item') : []; }
  close() {}
}

export async function mainFunction(name) {
  const source = await fs.readFile(new URL('../../../client/js/main.js', import.meta.url), 'utf8');
  const match = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(source);
  if (!match) throw new Error(`Missing main function: ${name}`);
  const end = source.indexOf('\n}', match.index);
  if (end < 0) throw new Error(`Unclosed main function: ${name}`);
  return source.slice(match.index, end + 2);
}
