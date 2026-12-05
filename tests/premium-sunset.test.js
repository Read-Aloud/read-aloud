const assert = require('node:assert/strict')
const {test} = require('node:test')
const {readFileSync} = require('node:fs')
const vm = require('node:vm')

// Premium voices are sunset: they're listed only for users with purchased
// credits, never auto-selected, and ReadAloud Generic Voice stays for everyone.

const defaults = readFileSync(require.resolve('../js/defaults.js'), 'utf8')
const voiceHelpers = defaults.slice(defaults.indexOf('function groupVoicesByLang('), defaults.indexOf('/**\n * HELPERS', defaults.indexOf('function groupVoicesByLang(')))
const parseLang = defaults.slice(defaults.indexOf('function parseLocaleCode('), defaults.indexOf('\n}\n', defaults.indexOf('function parseLocaleCode(')) + 3)
const engines = readFileSync(require.resolve('../js/tts-engines.js'), 'utf8')
const premiumEngine = engines.slice(engines.indexOf('function PremiumTtsEngine('), engines.indexOf('function GoogleTranslateTtsEngine('))

const generic = {voiceName: 'ReadAloud Generic Voice', autoSelect: true}
const amazon = {voiceName: 'Amazon US English (Salli)', lang: 'en-US', gender: 'female'}

function makeContext({settings = {}, voices = []} = {}) {
  const context = vm.createContext({
    console,
    settings,
    refreshCalls: 0,
    config: {langMap: {}, iso639map: {}},
    voices$: null,
    rxjs: {firstValueFrom: async () => voices},
    getSetting: async name => settings[name],
    updateSetting: async (name, value) => { settings[name] = value },
    googleTranslateTtsEngine: {ready: async () => false},
    brapi: {identity: {launchWebAuthFlow() {}}},
  })
  vm.runInContext(parseLang + voiceHelpers + premiumEngine, context)
  context.refreshPremiumAccess = async () => { context.refreshCalls++ }
  return context
}

test('users without purchased credits see only ReadAloud Generic Voice', async () => {
  const context = makeContext({settings: {premiumVoiceList: {items: [amazon], expire: Date.now() + 1e6}}})
  const engine = new context.PremiumTtsEngine('https://service.example')
  const fresh = {hasCredits: false, checked: Date.now()}
  assert.deepEqual(Array.from(await engine.getVoices(fresh), v => v.voiceName), ['ReadAloud Generic Voice'])
  assert.equal(context.refreshCalls, 0)
})

test('users with purchased credits see premium voices plus Generic Voice', async () => {
  const context = makeContext({settings: {premiumVoiceList: {items: [amazon], expire: Date.now() + 1e6}}})
  const engine = new context.PremiumTtsEngine('https://service.example')
  const voices = await engine.getVoices({hasCredits: true, checked: Date.now()})
  assert.deepEqual(Array.from(voices, v => v.voiceName), [amazon.voiceName, generic.voiceName])
})

test('a missing or stale access check is refreshed in the background', async () => {
  const context = makeContext()
  const engine = new context.PremiumTtsEngine('https://service.example')
  assert.equal((await engine.getVoices(undefined)).length, 1)
  await engine.getVoices({hasCredits: false, checked: Date.now() - 2 * 24 * 3600 * 1000})
  assert.equal(context.refreshCalls, 2)
})

test('auto-select falls back to Generic Voice and never picks a premium voice', async () => {
  const context = makeContext({voices: [amazon, generic]})
  const voice = await context.getSpeechVoice(null, 'en-US')
  assert.equal(voice.voiceName, generic.voiceName)
})

test('an explicitly chosen premium voice is still used while it is listed', async () => {
  const context = makeContext({voices: [amazon, generic]})
  const voice = await context.getSpeechVoice(amazon.voiceName, 'en-US')
  assert.equal(voice.voiceName, amazon.voiceName)
  assert.equal(voice.autoSelect, undefined)
})

test('a saved premium voice that is no longer listed falls back to auto-select', async () => {
  const context = makeContext({voices: [generic]})
  const voice = await context.getSpeechVoice(amazon.voiceName, 'en-US')
  assert.equal(voice.voiceName, generic.voiceName)
})
