const assert = require('node:assert/strict')
const {test} = require('node:test')
const {readFileSync} = require('node:fs')
const vm = require('node:vm')

// Premium voices are no longer sold: they're listed only for signed-in users,
// who may still have credits. ReadAloud Generic Voice is always listed.
const engines = readFileSync(require.resolve('../js/tts-engines.js'), 'utf8')
const premiumEngine = engines.slice(engines.indexOf('function PremiumTtsEngine('), engines.indexOf('function GoogleTranslateTtsEngine('))
const amazon = {voiceName: 'Amazon US English (Salli)', lang: 'en-US'}

async function voiceNames(authToken) {
  const context = vm.createContext({
    getSetting: async () => ({items: [amazon], expire: Date.now() + 1e6}),
    brapi: {identity: {launchWebAuthFlow() {}}},
  })
  vm.runInContext(premiumEngine, context)
  const voices = await new context.PremiumTtsEngine('https://service.example').getVoices(authToken)
  return Array.from(voices, v => v.voiceName)
}

test('signed-out users see only ReadAloud Generic Voice', async () => {
  assert.deepEqual(await voiceNames(undefined), ['ReadAloud Generic Voice'])
})

test('signed-in users see premium voices plus Generic Voice', async () => {
  assert.deepEqual(await voiceNames('token'), [amazon.voiceName, 'ReadAloud Generic Voice'])
})
