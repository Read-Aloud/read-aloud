const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

// Run the actual numbering code with a minimal stand-in for jQuery and the DOM.
const source = readFileSync(require.resolve('../js/content/html-doc.js'), 'utf8');
const numbering = source.slice(source.indexOf('  function addNumbering()'), source.indexOf('  function dontRead()'));
const addNumbering = vm.runInNewContext(`${numbering} addNumbering`, {
  getInnerText: elem => elem.innerText,
  $: arg => arg == '<span>' ? {
    addClass() { return this; },
    text(value) { this.value = value; return this; },
    prependTo(item) { item.numbering = this.value; },
  } : {
    children: () => ({
      length: arg.items.length,
      get: index => index == null ? arg.items : arg.items[index],
      each: callback => arg.items.forEach((item, index) => callback.call(item, index)),
    }),
  },
});

function element(tagName, attrs) {
  return {
    tagName,
    innerText: 'Some text',
    reversed: tagName == 'OL' && 'reversed' in attrs,
    getAttribute: name => name in attrs ? attrs[name] : null,
  };
}

function numbers(tagName, attrs, itemAttrs) {
  const list = element(tagName, attrs);
  list.items = itemAttrs.map(attrs => element('LI', attrs));
  addNumbering.call(list);
  return list.items.map(item => item.numbering).join('');
}

test('list items are counted from 1', () => {
  assert.equal(numbers('OL', {}, [{}, {}, {}]), '1. 2. 3. ');
  assert.equal(numbers('UL', {}, [{}, {}, {}]), '1. 2. 3. ');
});

test('a numbered list that continues an earlier one starts at its own number', () => {
  assert.equal(numbers('OL', {start: '4'}, [{}, {}]), '4. 5. ');
  assert.equal(numbers('OL', {start: '0'}, [{}, {}]), '0. 1. ');
});

test('a reversed list counts down', () => {
  assert.equal(numbers('OL', {reversed: ''}, [{}, {}, {}]), '3. 2. 1. ');
  assert.equal(numbers('OL', {reversed: '', start: '10'}, [{}, {}]), '10. 9. ');
});

test('an item can set its own number, and the next ones go on from there', () => {
  assert.equal(numbers('OL', {}, [{}, {value: '7'}, {}]), '1. 7. 8. ');
});

test('attributes that the browser does not use for the numbers are ignored', () => {
  assert.equal(numbers('OL', {start: 'abc'}, [{value: ''}, {value: 'x'}]), '1. 2. ');
  assert.equal(numbers('UL', {start: '4'}, [{value: '20'}, {value: '30'}]), '1. 2. ');
});
