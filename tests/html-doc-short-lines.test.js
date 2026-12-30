const assert = require('node:assert/strict')
const {test} = require('node:test')
const {readFileSync} = require('node:fs')
const vm = require('node:vm')

// Exercise the actual functions with just enough of a page to need no browser DOM.
const source = readFileSync(require.resolve('../js/content/html-doc.js'), 'utf8')
const extract = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)))
const ignoreTags = /ignoreTags = "(.*)"/.exec(source)[1]
const {addShortLines} = vm.runInNewContext(`
  const self = {ignoreTags: ${JSON.stringify(ignoreTags)}}
  ${extract('  function isOnPage(elem)', '  function Gaussian()')}
  ${extract('  function dontRead()', '  function getText(elem)')}
  ${extract('  function someChildNodes(', '\n}')}
  ;({addShortLines})
`, {$: fakeJQuery, getInnerText})

// h('div.a', 'text', h('br'), ...)
function h(spec, ...children) {
  const [tag, ...classList] = spec.split('.')
  const elem = {nodeType: 1, tagName: tag.toUpperCase(), classList, css: {}, left: 0}
  const nodes = children.map(x => typeof x == 'string' ? {nodeType: 3, nodeValue: x} : x)
  const elems = nodes.filter(node => node.nodeType == 1)
  nodes.forEach((node, i) => {
    node.parentNode = node.parentElement = elem
    node.nextSibling = nodes[i+1]
  })
  elems.forEach((child, i) => {
    child.previousElementSibling = elems[i-1]
    child.nextElementSibling = elems[i+1]
  })
  elem.firstChild = nodes[0]
  return elem
}
const set = (elem, props) => Object.assign(elem, props)

function getInnerText(node) {
  if (node.nodeType == 3) return node.nodeValue
  if (node.hidden) return ''
  let text = node.tagName == 'BR' ? '\n' : ''
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (/^(DIV|P)$/.test(child.tagName) && text) text += '\n'
    text += getInnerText(child)
  }
  return text.trim() || (text && '\n')
}

function fakeJQuery(elem) {
  const tags = selector => selector.toUpperCase().split(', ').map(x => x.replace('[HREF]', ''))
  const display = /^(SPAN|A|EM)$/.test(elem.tagName) ? 'inline' : 'block'
  return {
    is: selector => selector == ':visible' ? !elem.hidden : tags(selector).includes(elem.tagName),
    css: name => ({display, float: 'none', position: 'static', ...elem.css})[name],
    offset: () => ({left: elem.left}),
  }
}

const long = n => `Paragraph ${n} is long enough to be found as a text block without any help.`
const read = blocks => Array.from(addShortLines(blocks), getInnerText)

test('short lines before, between and after <div> paragraphs are read in page order', () => {
  const [a, b] = [h('div', long(1)), h('div', long(2))]
  h('body', h('div.story',
    h('div', 'Chapter 1'), a, h('div', '"No," she said.'), h('div', h('em', 'Never.')), b, h('div', 'The end')))
  assert.deepEqual(read([a, b]), ['Chapter 1', long(1), '"No," she said.', 'Never.', long(2), 'The end'])
})

test('short lines are found when each paragraph is wrapped', () => {
  const [a, b] = [h('span', long(1)), h('p', long(2))]
  const wrap = elem => h('div.text', h('div', elem))
  h('body', h('div.story', wrap(a), wrap(h('span', 'He ran.')), wrap(b), wrap(h('p', 'She did not.'))))
  assert.deepEqual(read([a, b]), [long(1), 'He ran.', long(2), 'She did not.'])
})

test('two kinds of paragraphs side by side keep their order', () => {
  const blocks = ['quote', 'text', 'quote', 'text'].map((name, i) => h('div.' + name, long(i)))
  h('body', h('div', blocks[0], blocks[1], h('div.text', 'Text.'), h('div.quote', 'Quote.'), blocks[2], blocks[3]))
  assert.deepEqual(read(blocks), [long(0), long(1), 'Text.', 'Quote.', long(2), long(3)])
})

test('the order is kept around a frame or a shadow root that has text', () => {
  for (const tag of ['iframe', 'x-story']) {
    const [a, b, c] = [1, 2, 3].map(n => h('div', long(n)))
    const inner = h('body', b), outer = h(tag)
    inner.parentNode = tag == 'iframe' ? {defaultView: {frameElement: outer}} : {host: outer}
    h('body', h('div', a, outer, h('div', 'After.'), c))
    assert.deepEqual(read([a, b, c]), [long(1), long(2), 'After.', long(3)])
    h('body', h('div', h('div', 'Before.'), h('div', outer, a), h('div', c)))
    assert.deepEqual(read([b, a, c]), [long(2), long(1), long(3)])
  }
})

test('the class added when the page was read before and the order of the classes make no difference', () => {
  const [a, b] = [h('div.text.wide.read-aloud', long(1)), h('div.text.wide', long(2))]
  h('body', h('div', a, h('div.wide.text', 'He ran.'), b))
  assert.deepEqual(read([a, b]), [long(1), 'He ran.', long(2)])
})

test('everything that is not a short paragraph is still skipped', () => {
  const others = {
    'another class': h('div.caption', 'Photo: AP'),
    'another tag': h('section', 'Advertisement'),
    'links': h('div', h('a', 'Home'), ' | ', h('a', 'About')),
    'several lines': h('div', h('div', 'Sign in'), h('div', 'Help')),
    'ignored tag': h('div', h('nav', 'Next page')),
    'figure': h('div', h('figure', 'A caption')),
    'no text': h('div', ' '),
    'only a separator': h('div', '* * *'),
    'hidden': set(h('div', 'Hidden'), {hidden: true}),
    'hidden text': h('div', set(h('span', 'Hidden'), {hidden: true}), h('a', 'Link')),
    'off screen': set(h('div', 'Skip to content'), {left: -9999}),
    'float': set(h('div', 'Share'), {css: {float: 'right'}}),
    'fixed': set(h('div', 'Accept cookies'), {css: {position: 'fixed'}}),
    'inline': set(h('div', 'By Ann'), {css: {display: 'inline-block'}}),
  }
  for (const name in others) {
    const [a, b] = [h('div', long(1)), h('div', long(2))]
    h('body', h('div.story', a, others[name], b))
    assert.deepEqual(read([a, b]), [long(1), long(2)], name)
  }
})

test('one <div> with a long text, or two with several lines, are not taken for paragraphs', () => {
  const article = h('p', long(1))
  h('body', h('div', h('div', 'My blog'), h('div', article), h('div', 'Copyright')))
  assert.deepEqual(read([article]), [long(1)])

  const columns = [1, 2].map(n => h('div', long(n), h('br'), 'More.'))
  h('body', h('div', h('div', 'My blog'), ...columns, h('div', 'Copyright')))
  assert.deepEqual(read(columns), columns.map(getInnerText))
})

test('short lines are only added when enough text was found without them', () => {
  const parse = vm.runInNewContext(`(function(length) {
    const console = {log() {}}, $ = () => ({addClass() {}})
    const findTextBlocks = threshold => [{threshold, length}]
    const addShortLines = blocks => blocks.concat('short lines')
    const getInnerText = block => ({length: block.length}), findHeadingsFor = () => []
    const getTexts = block => [block.threshold || block], isNotEmpty = () => true
    ${extract('  function Gaussian()', '  function getTexts(elem)')}
    ${extract('  function parse()', '  function findTextBlocks(')}
    return parse()
  })`)
  assert.deepEqual(Array.from(parse(999)), [3])
  assert.deepEqual(Array.from(parse(1000)), [50, 'short lines'])
})
