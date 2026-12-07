const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const rxjs = require('../js/rxjs.umd.min.js')
const options = fs.readFileSync('js/options.js', 'utf8')
const player = fs.readFileSync('js/player.js', 'utf8')

function fixture(state) {
  const settingsChange$ = new rxjs.Subject()
  const settings = {voiceName: 'OpenAI alloy', 'rateOpenAI alloy': 1}
  const calls = []
  const speech = {setRate(rate) {this.rate = rate; return true}}
  const context = vm.createContext({
    settingsChange$, showConfirmation() {},
    $: () => ({val: () => settings.voiceName}),
    getSetting: async key => settings[key],
    getSettings: async () => settings,
    updateSetting: async (key, value) => {
      const oldValue = settings[key]
      settings[key] = value
      calls.push('save')
      settingsChange$.next({[key]: {oldValue, newValue: value}})
    },
    bgPageInvoke: async method => {
      calls.push(method)
      if (method === 'stop') state = 'STOPPED'
    },
    activeDoc: {getActiveSpeech: async () => speech},
  })
  // Model two open Settings pages observing the same storage events.
  const listener = options.slice(options.indexOf('  settingsChange$\n'), options.indexOf('  function populateVoices('))
  vm.runInContext(listener, context)
  vm.runInContext(listener, context)
  vm.runInContext(options.slice(options.indexOf('  async function savePlaybackRate('), options.indexOf('  const rateObservable')), context)
  vm.runInContext(player.slice(player.indexOf('async function setRate('), player.indexOf('\nfunction getPlaybackState(')), context)
  return {context, calls, settings, speech, state: () => state}
}

for (const state of ['PLAYING', 'PAUSED']) {
  test(`persisting a live rate with Settings open preserves ${state}`, async () => {
    const f = fixture(state)
    assert.equal(await f.context.setRate(1.5), true)
    assert.equal(f.speech.rate, 1.5)
    assert.equal(f.settings['rateOpenAI alloy'], 1.5)
    assert.equal(f.state(), state)
    assert.deepEqual(f.calls, ['save'])
  })
}

test('a direct Settings rate edit stops playback before saving, once across tabs', async () => {
  const f = fixture('PLAYING')
  await f.context.savePlaybackRate(2)
  assert.deepEqual(f.calls, ['stop', 'save'])
  assert.equal(f.settings['rateOpenAI alloy'], 2)
  assert.equal(f.state(), 'STOPPED')
})

test('an unchanged Settings rate does not stop playback', async () => {
  const f = fixture('PLAYING')
  await f.context.savePlaybackRate(1)
  assert.deepEqual(f.calls, [])
})

test('other speech setting changes still interrupt playback', () => {
  for (const key of ['voiceName', 'pitch', 'volume', 'wordReplacements', 'preferredVoices']) {
    const f = fixture('PLAYING')
    f.context.settingsChange$.next({[key]: {oldValue: 'old', newValue: 'new'}})
    assert.equal(f.state(), 'STOPPED', key)
  }
})

test('Reset explicitly stops playback even when only a rate preference was saved', async () => {
  const f = fixture('PAUSED')
  const handlers = {}
  f.context.domReadyPromise = Promise.resolve()
  f.context.voiceTestSubject = {next() {}}
  f.context.$ = selector => ({click: handler => {handlers[selector] = handler}})
  f.context.clearSettings = () => {
    f.context.settingsChange$.next({'rateOpenAI alloy': {oldValue: 1}})
    f.calls.push('clear')
  }
  vm.runInContext(options.slice(options.indexOf('  //buttons'), options.indexOf('  //status')), f.context)
  await Promise.resolve()
  handlers['#reset']()
  assert.deepEqual(f.calls, ['stop', 'clear'])
  assert.equal(f.state(), 'STOPPED')
})
