const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

function load() {
  const calls = []
  const synth = {
    speaking: false, pending: false, paused: false, current: null,
    cancel() { calls.push('cancel'); this.speaking = this.pending = this.paused = false; this.current = null },
    speak(u) { calls.push('speak:' + u.text); this.speaking = true; this.current = u },
    pause() { this.paused = true },
    finish() { const u = this.current; this.speaking = false; this.current = null; if (u.onend) u.onend() },
  }
  const context = vm.createContext({
    speechSynthesis: synth,
    SpeechSynthesisUtterance: function() {},
  })
  const source = fs.readFileSync('js/tts-engines.js', 'utf8')
  const start = source.indexOf('function WebSpeechEngine()')
  const end = source.indexOf('\nfunction ', start + 1)
  vm.runInContext(source.slice(start, end), context)
  return {engine: new context.WebSpeechEngine(), synth, calls}
}

test('natural paragraph transitions never cancel an idle synthesizer', () => {
  const {engine, synth, calls} = load()
  for (const text of ['one', 'two', 'three']) {
    engine.speak(text, {}, () => {})
    synth.finish()
    engine.stop() // playback finalize() runs stop() after every natural end
  }
  assert.deepEqual(calls, ['speak:one', 'speak:two', 'speak:three'])
})

test('stop cancels speaking, pending, or paused speech', () => {
  for (const state of ['speaking', 'pending', 'paused']) {
    const {engine, synth, calls} = load()
    engine.speak('text', {}, () => {})
    synth.speaking = false
    synth[state] = true
    engine.stop()
    assert.deepEqual(calls, ['speak:text', 'cancel'], state)
  }
})

test('speak cancels speech that is still in progress', () => {
  const {engine, calls} = load()
  engine.speak('one', {}, () => {})
  engine.speak('two', {}, () => {})
  assert.deepEqual(calls, ['speak:one', 'cancel', 'speak:two'])
})

test('stop suppresses the end event of the stopped utterance', () => {
  const {engine, synth} = load()
  const events = []
  engine.speak('text', {}, e => events.push(e.type))
  engine.stop()
  assert.equal(synth.current, null)
  assert.deepEqual(events, [])
})
