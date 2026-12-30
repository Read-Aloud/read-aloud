const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const rxjs = require('../js/rxjs.umd.min.js')
const source = name => fs.readFileSync(`js/${name}.js`, 'utf8')
const slice = (code, from, to) => code.slice(code.indexOf(from), code.indexOf(to, code.indexOf(from)))
const tick = () => new Promise(resolve => setImmediate(resolve))

function mediaContext({supported = true, unknownAction, ...globals} = {}) {
  const handlers = {}
  const mediaSession = {metadata: null, playbackState: 'none', setActionHandler(action, handler) {
    if (action == unknownAction) throw new TypeError('unknown action')
    handlers[action] = handler
  }}
  const audio = {volume: 1, pause() {}, play: async () => {}}
  const context = vm.createContext({rxjs, console, setTimeout, clearTimeout,
    navigator: supported ? {mediaSession} : {},
    MediaMetadata: function(init) {Object.assign(this, init)},
    brapi: {runtime: {getURL: path => 'extension://' + path}},
    getSingletonAudio: () => audio, getSilenceTrack: () => ({start() {}, stop() {}}),
    ...globals
  })
  vm.runInContext(slice(source('defaults'), 'const MEDIA_SESSION_ACTIONS', 'function canUseEmbeddedPlayer('), context)
  return {context, mediaSession, handlers, audio}
}

test('system controls call the matching player methods', async () => {
  const f = mediaContext(), calls = []
  f.context.openMediaSession('Some article', method => calls.push(method))
  assert.equal(f.mediaSession.metadata.title, 'Some article')
  for (const action of ['play', 'pause', 'stop', 'previoustrack', 'nexttrack']) f.handlers[action]()
  await tick()
  assert.deepEqual(calls, ['resume', 'pause', 'stop', 'rewind', 'forward'])
  for (const method of calls) assert.match(source('player'), new RegExp(`^  ${method}: ${method},`, 'm'))
})

test('a failing player call is reported, not left as an unhandled rejection', async () => {
  const errors = []
  const f = mediaContext({console: {error: err => errors.push(err.message)}})
  f.context.openMediaSession('', () => {throw new Error('not active')})
  f.handlers.nexttrack()
  await tick()
  assert.deepEqual(errors, ['not active'])
})

test('metadata is kept between sentences, replaced for another document and cleared at the end', () => {
  const f = mediaContext(), open = title => f.context.openMediaSession(title, () => {})
  open('One')
  const metadata = f.mediaSession.metadata
  open('One')
  assert.equal(f.mediaSession.metadata, metadata)
  open(null)
  assert.equal(f.mediaSession.metadata.title, 'Read Aloud')
  f.context.closeMediaSession()
  assert.equal(f.mediaSession.metadata, null)
  assert.equal(f.mediaSession.playbackState, 'none')
  assert.ok(Object.values(f.handlers).every(handler => handler === null))
})

test('playback state follows the player and stays "playing" between sentences', async () => {
  const f = mediaContext(), state$ = new rxjs.BehaviorSubject('resumed')
  const sub = f.context.playAudioHere(Promise.resolve('url'), {}, state$).subscribe()
  await tick()
  f.audio.oncanplay()
  assert.equal(f.mediaSession.playbackState, 'playing')
  state$.next('paused')
  assert.equal(f.mediaSession.playbackState, 'paused')
  state$.next('resumed')
  f.audio.onended()
  assert.equal(f.mediaSession.playbackState, 'playing')
  sub.unsubscribe()
})

test('audio plays without Media Session support, and without support for an action', async () => {
  for (const options of [{supported: false}, {unknownAction: 'stop'}]) {
    const f = mediaContext(options), events = []
    f.context.openMediaSession('One', () => {})
    const sub = f.context.playAudioHere(Promise.resolve('url'), {}, new rxjs.BehaviorSubject('resumed'))
      .subscribe(event => events.push(event.type))
    await tick()
    f.audio.oncanplay()
    assert.deepEqual(events, ['start'])
    sub.unsubscribe()
    f.context.closeMediaSession()
  }
})

test('offscreen document opens the session with the title and forwards controls to the player', async () => {
  const sent = []
  const f = mediaContext({
    errorToJson: err => err,
    brapi: {runtime: {getURL: path => path, sendMessage: async message => {sent.push(message)}}},
  })
  let offscreen
  f.context.registerMessageListener = (_, handlers) => offscreen = handlers
  vm.runInContext(source('offscreen'), f.context)
  offscreen.play('url', {title: 'Some article'}, 'one')
  assert.equal(f.mediaSession.metadata.title, 'Some article')
  f.handlers.pause()
  await tick()
  assert.equal(JSON.stringify(sent), JSON.stringify([{method: 'pause', dest: 'player'}]))
  offscreen.stop('one')
  assert.equal(f.mediaSession.metadata.title, 'Some article')
  offscreen.closeMediaSession()
  assert.equal(f.mediaSession.metadata, null)
})

test('player closes the session with the document, only if it has played audio', async () => {
  for (const offscreen of [true, false]) {
    const calls = []
    const context = vm.createContext({rxjs, idleSubject: {next() {}}, brapi: {offscreen},
      activeDoc: null, messageHandlers: {},
      queueOffscreenCommand: async command => command(),
      sendToOffscreen: async message => calls.push(message.method),
      openMediaSession: title => calls.push('open ' + title), closeMediaSession: () => calls.push('closeMediaSession'),
      playAudioHere: () => rxjs.of('started'), requestAudioPlaybackPermission: async () => {},
      playAudioOffscreen: (_, options) => {calls.push('open ' + options.title); return rxjs.of('started')},
    })
    const player = source('player')
    vm.runInContext(slice(player, 'function closeDoc(', 'function forward('), context)
    vm.runInContext(slice(player, 'function playAudio(', 'var requestAudioPlaybackPermission'), context)
    const doc = {close() {}, getActiveSpeech: async () => null, getTitle: () => 'Some article'}
    context.activeDoc = doc
    context.closeDoc()
    assert.deepEqual(calls, [])
    context.activeDoc = doc
    await rxjs.firstValueFrom(context.playAudio(Promise.resolve('url'), {}, rxjs.of('resumed')))
    context.closeDoc()
    assert.deepEqual(calls, ['open Some article', 'closeMediaSession'])
  }
})

test('the title of a private tab, or of one that is gone, is left out', async () => {
  for (const [tab, title] of [[{incognito: false}, 'Secret'], [{incognito: true}, null], [null, null]]) {
    const context = vm.createContext({brapi: {
      storage: {local: {get: async () => ({sourceUri: 'contentscript:7'})}},
      tabs: {
        get: async id => {assert.equal(id, 7); if (!tab) throw new Error('No tab'); return tab},
        sendMessage: async () => ({title: 'Secret', url: 'https://example.com', lang: 'en'}),
      },
    }})
    vm.runInContext(slice(source('document'), 'function TabSource(', '// Invisible characters'), context)
    const info = await new context.TabSource().ready
    assert.equal(info.title, title)
    assert.equal(info.lang, 'en')
  }
})
