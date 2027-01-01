const assert = require('node:assert/strict')
const {test} = require('node:test')
const {readFileSync} = require('node:fs')
const vm = require('node:vm')

// Load the extension's browser script without invoking Speech or its engines.
const script = new vm.Script(readFileSync(require.resolve('../js/document.js'), 'utf8'))
const context = vm.createContext({})
script.runInContext(context)
const clean = context.cleanTextForSpeech

test('soft hyphens, word joiners and BOMs are removed from words', () => {
  assert.equal(clean('pre­req­ui­sites'), 'prerequisites')
  assert.equal(clean('Beau­tiful Racket'), 'Beautiful Racket')
  assert.equal(clean('﻿word⁠joined'), 'wordjoined')
})

test('zero-width space, ZWNJ and ZWJ are kept', () => {
  const thai = 'ภาษาไทย​ง่าย'
  const persian = 'می‌خواهم'
  const family = '👨‍👩‍👧'
  assert.equal(clean(thai), thai)
  assert.equal(clean(persian), persian)
  assert.equal(clean(family), family)
})

test('styled letters read as plain letters', () => {
  assert.equal(clean('𝒂𝒓𝒆 𝒏𝒐𝒕 𝒄𝒂𝒖𝒔𝒊𝒏𝒈 𝒕𝒉𝒆 𝒔𝒍𝒊𝒈𝒉𝒕𝒆𝒔𝒕 𝒉𝒂𝒓𝒎'), 'are not causing the slightest harm')
  assert.equal(clean('𝐁𝐨𝐥𝐝 𝟏𝟐𝟑 𝔉𝔯𝔞𝔨𝔱𝔲𝔯 𝕯𝖔𝖚𝖇𝖑𝖊 𝚖𝚘𝚗𝚘'), 'Bold 123 Fraktur Double mono')
  assert.equal(clean('𝛼 + 𝜷'), 'α + β')
})

test('letters filling the gaps of the styled alphabets are included', () => {
  // Italic text uses the Planck constant sign for h, script and double-struck text use Letterlike Symbols
  assert.equal(clean('𝑇ℎ𝑒 𝑜𝑡ℎ𝑒𝑟'), 'The other')
  assert.equal(clean('ℬℯ𝓁𝓁ℴ'), 'Bello')
  assert.equal(clean('ℂ ℍ ℕ ℙ ℚ ℝ ℤ'), 'C H N P Q R Z')
})

test('other compatibility characters are left alone', () => {
  const text = '你好！真的？ x² … ﬁne № 5 ™ ½ ℓ'
  assert.equal(clean(text), text)
})

const defaults = readFileSync(require.resolve('../js/defaults.js'), 'utf8')
vm.runInContext(defaults.slice(defaults.indexOf('function normalizeWordReplacements('), defaults.indexOf('function escapeHtml(')), context)

function makeDoc(pages, spoken, wordReplacements = '', detectLanguage) {
  const sandbox = vm.createContext({
    rxjs: require('../js/rxjs.umd.min.js'),
    wait: async () => {},
    truncateRepeatedChars: text => text,
    parseWordReplacements: context.parseWordReplacements,
    brapi: {i18n: {detectLanguage}, storage: {local: {set: async () => {}}}},
    getSettings: async () => ({wordReplacements}),
    getSetting: async () => 1,
    defaults: {pitch: 1, volume: 1},
    config: {langMap: {}},
    getSpeechVoice: async () => ({}),
    Speech: function(texts) {
      this.play = () => spoken.push(...texts)
    },
  })
  script.runInContext(sandbox)
  return new sandbox.Doc({
    getUri: async () => 'https://example.com/',
    ready: Promise.resolve(detectLanguage ? {} : {detectedLang: 'en'}),
    getCurrentIndex: async () => 0,
    getTexts: async index => pages[index] || null,
  })
}

test('playback skips pages and paragraphs emptied by cleanup', async () => {
  const spoken = []
  const doc = makeDoc([['\u00ad', ' \u2060 '], ['\ufeff', 'pre\u00adview']], spoken)
  await doc.play()
  assert.deepEqual(spoken, ['preview'])
})

test('a document emptied by cleanup reports no text', async () => {
  await assert.rejects(makeDoc([['\u00ad']], []).play(), /error_no_text/)
})

test('custom rules match original symbols once before cleanup', async () => {
  const spoken = []
  const rules = 'ℝ = real numbers\nR = letter\nhello = hi\n/x/ = 𝐁'
  await makeDoc([['ℝ R 𝐡𝐞𝐥𝐥𝐨 x']], spoken, rules).play()
  assert.deepEqual(spoken, ['real numbers letter hello B'])
})

test('skip pages emptied by replacements and subsequent cleanup', async () => {
  const spoken = []
  await makeDoc([['skip\u00ad'], ['next']], spoken, '/skip/ =').play()
  assert.deepEqual(spoken, ['next'])
})

test('language detection preprocesses source text without custom replacements', async () => {
  const spoken = []
  const paragraph = 'ℝ pre\u00adview https://example.org'
  const page = Array(20).fill(paragraph)
  let sample
  const doc = makeDoc([page], spoken, 'ℝ = real numbers', (text, done) => {
    sample = text
    done({languages: [{language: 'en', percentage: 100}]})
  })
  await doc.play()
  assert.match(sample, /^(R preview HTTP URL\. )+$/)
  assert.deepEqual(spoken, Array(20).fill('real numbers preview HTTP URL.'))
})

test('text that follows a URL without a space is still read', async () => {
  const spoken = []
  await makeDoc([[
    '请访问https://example.com/download，然后点击下载。安装后重启。',
    '白描（https://example.com/）从长图中识别出文字',
    '把http://api.example.com更换为你的域名',
    '詳細はhttps://example.jp/?q=1をご覧ください。',
    'ดูที่https://example.comได้เลย',
  ]], spoken).play()
  assert.deepEqual(spoken, [
    '请访问HTTP URL.，然后点击下载。安装后重启。',
    '白描（HTTP URL.）从长图中识别出文字',
    '把HTTP URL.更换为你的域名',
    '詳細はHTTP URL.をご覧ください。',
    'ดูที่HTTP URL.ได้เลย',
  ])
})

test('a URL is replaced up to the next space in other scripts', async () => {
  const spoken = []
  await makeDoc([[
    'See https://example.com/a-b_c/?x=1&y=%20#top now, or http://example.org.',
    'Смотрите https://ru.wikipedia.org/wiki/Москва здесь',
  ]], spoken).play()
  assert.deepEqual(spoken, [
    'See HTTP URL. now, or HTTP URL.',
    'Смотрите HTTP URL. здесь',
  ])
})
