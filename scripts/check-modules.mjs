import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'

const root = process.cwd()

async function importSource(relativePath) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8')
  const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
  return (await import(url)).default
}

const runtime = await importSource('src/common/workout-runtime.js')
const protocol = await importSource('src/common/workout-protocol.js')
const storeFactory = await importSource('src/common/workout-store.js')
const transportFactory = await importSource('src/common/workout-transport.js')
const hapticsFactory = await importSource('src/common/workout-haptics.js')

const demo = runtime.demoWorkout()
assert.equal(runtime.countSets(demo), 8)
assert.equal(runtime.numeric('12.5'), 12.5)
assert.equal(runtime.numeric(''), null)
assert.equal(runtime.formatWeight(12.5), '12.5')
assert.equal(runtime.formatPrescription(null, 8), '8 次')
assert.equal(runtime.formatPrescription(20, 8), '20 kg × 8')
assert.equal(runtime.validSetIndex(demo, 0, 0), true)
assert.equal(runtime.validSetIndex(demo, 99, 0), false)
assert.deepEqual(runtime.getNextIndices(demo, 0, 2), { exerciseIndex: 1, setIndex: 0 })
assert.equal(runtime.getNextIndices(demo, 2, 1), null)

const normalized = runtime.normalizeCompletedRecords(demo, [
  { exerciseIndex: 0, setIndex: 0 },
  { exerciseIndex: 0, setIndex: 0 },
  { exerciseIndex: 99, setIndex: 0 },
  { exerciseIndex: 1, setIndex: 0 }
])
assert.equal(normalized.records.length, 2)
assert.deepEqual(runtime.firstIncompleteIndices(demo, normalized.completed), { exerciseIndex: 0, setIndex: 1 })

const workingPlan = {
  id: 'workout-1',
  revision: 'r1',
  planId: 'plan-1',
  name: '测试训练',
  exercises: [{
    exerciseId: 'bench',
    name: '卧推',
    warmup: false,
    restSeconds: 60,
    sets: [{ weight: 60, reps: 8 }]
  }]
}
const record = runtime.createCompletionRecord(workingPlan, {
  exerciseIndex: 0,
  setIndex: 0,
  currentWeight: 62.5,
  currentReps: 8
}, 2)
assert.equal(record.actualWeight, 62.5)
assert.equal(record.actualRir, 2)
assert.equal(runtime.createCompletionRecord(workingPlan, {
  exerciseIndex: 0,
  setIndex: 0,
  currentWeight: 62.5,
  currentReps: 8
}, 6), null)

const snapshot = runtime.stateSnapshot(workingPlan, {
  screen: 'workout',
  exerciseIndex: 0,
  setIndex: 0,
  pendingExerciseIndex: 0,
  pendingSetIndex: 0,
  currentWeight: 62.5,
  currentReps: 8,
  completedRecords: [],
  restEndAt: 0,
  completionConfirmed: false,
  completionSynced: false,
  progressUpdatedAt: 123,
  syncPending: true,
  lastAckUpdatedAt: 0
}, 3)
assert.equal(snapshot.stateVersion, 3)
assert.equal(snapshot.workoutId, 'workout-1')
assert.equal(snapshot.progressUpdatedAt, 123)
assert.equal(snapshot.syncPending, true)

const storageData = new Map()
const fakeStorage = {
  get(options) {
    options.success(storageData.has(options.key) ? storageData.get(options.key) : options.default)
  },
  set(options) {
    storageData.set(options.key, options.value)
    options.success()
  }
}
const store = storeFactory.create(fakeStorage, { planKey: 'plan', stateKey: 'state' })
let saved = false
store.saveState({ screen: 'workout' }, ok => { saved = ok })
assert.equal(saved, true)
assert.equal(JSON.parse(storageData.get('state')).screen, 'workout')

storageData.set('plan', JSON.stringify(workingPlan))
let loadedPlan = null
store.loadPlan(runtime.demoWorkout(), value => value, plan => { loadedPlan = plan })
assert.equal(loadedPlan.id, 'workout-1')

let loadedState = null
store.loadState(state => { loadedState = state })
assert.equal(loadedState.screen, 'workout')

let sent = null
let rawMessage = null
let readyEvents = 0
const fakeConn = {
  send(options) {
    sent = options.data
  },
  getReadyState(options) {
    options.success({ status: 1 })
  }
}
const fakeInterconnect = {
  instance() {
    return fakeConn
  }
}
const fakeProtocol = {
  envelope(type, payload) {
    return { type, payload }
  }
}
const transport = transportFactory.create(fakeInterconnect, fakeProtocol, {
  onMessage(value) { rawMessage = value },
  onReady() { readyEvents += 1 }
})
transport.start()
assert.equal(transport.isReady(), true)
assert.equal(readyEvents, 1)
assert.equal(transport.send('hello', { appVersion: 'test' }), true)
assert.deepEqual(sent, { type: 'hello', payload: { appVersion: 'test' } })
fakeConn.onmessage({ data: 'payload' })
assert.equal(rawMessage, 'payload')
fakeConn.onclose()
assert.equal(transport.isReady(), false)
assert.equal(transport.send('hello', {}), false)

const restPlan = {
  ...workingPlan,
  exercises: [
    { ...workingPlan.exercises[0], restSeconds: 90 },
    { exerciseId: 'row', name: '单臂划船', sets: [{ weight: 20, reps: 10 }, { weight: 20, reps: 10 }] }
  ]
}
storageData.set('lianleme.workout.plan.v1', JSON.stringify(restPlan))
const restStateKey = 'lianleme.workout.state.v3'
const pageScript = fs.readFileSync(path.join(root, 'src/pages/index/index.ux'), 'utf8')
  .match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*$/gm, '')
  .replace('export default', 'page =')
let now = 1000000
const bandProfile = { model: 'M2401B1', screenWidth: 336, screenHeight: 480 }
let restVibrations = 0
let tickRest
function openPage(connection, messages, overrides = {}) {
  const globals = {
    runtime: { ...runtime, nowMs: () => now },
    storage: overrides.storage || fakeStorage,
    app: overrides.app,
    storeFactory,
    transportFactory,
    hapticsFactory,
    protocol,
    interconnect: { instance: () => connection },
    device: overrides.device || { getInfo: ({ success }) => success(bandProfile) },
    vibrator: overrides.vibrator || { vibrate: ({ mode }) => { if (mode === 'long') restVibrations++ } },
    setInterval: callback => { tickRest = callback; return 1 },
    clearInterval: () => { tickRest = null },
    setTimeout: overrides.timeout || (() => 1),
    clearTimeout: () => {}
  }
  connection.getReadyState = ({ success }) => success({ status: 0 })
  connection.send = ({ data }) => messages.push(protocol.decode(data))
  runInNewContext(pageScript, globals)
  const page = Object.assign(globals.page, globals.page.private)
  page.onShow()
  page.onInit()
  return page
}

const messages = []
const connection = {}
let page = openPage(connection, messages)
page.finishCurrentSet(2)
assert.equal(page.restRemaining, 90)
assert.equal(page.nextExerciseName, '单臂划船')
page.decreaseRest()
assert.equal(page.restRemaining, 60)
now += 60000
tickRest()
assert.equal(page.restRemaining, 0)
assert.equal(page.screen, 'rest')
assert.equal(page.exerciseIndex, 0)
assert.equal(tickRest, null)
assert.equal(restVibrations, 1)
assert.equal(JSON.parse(storageData.get(restStateKey)).restEndNotified, true)

page.onHide()
page.onShow()
page.onDestroy()
now += 45000
page = openPage(connection, messages)
assert.equal(restVibrations, 1)
assert.equal(page.restRemaining, 0)
page.increaseRest()
assert.equal(page.restEndAt, now + 30000)
assert.equal(page.restRemaining, 30)

page.onHide()
now += 10000
page.onShow()
assert.equal(page.restRemaining, 20)
page.increaseRestByMinute()
assert.equal(page.restRemaining, 80)
page.onDestroy()

const legacyRest = JSON.parse(storageData.get(restStateKey))
delete legacyRest.restEndNotified
storageData.set(restStateKey, JSON.stringify(legacyRest))
now = legacyRest.restEndAt + 5000
page = openPage(connection, messages)
assert.equal(page.screen, 'rest')
assert.equal(page.restRemaining, 0)
assert.equal(restVibrations, 2)
page.increaseRestByMinute()
assert.equal(page.restEndAt, now + 60000)

connection.onopen()
const progress = messages.find(message => message.type === 'progress').payload
assert.equal(Object.hasOwn(progress, 'restEndNotified'), false)
page.applyProgressAck(progress)
page.applyIncomingProgress({
  ...progress,
  screen: 'workout',
  restEndAt: 0,
  completedRecords: progress.completedRecords.map(record => ({ ...record, completedAt: 0 }))
})
assert.equal(page.screen, 'rest')
assert.equal(page.restRemaining, 60)
assert.equal(messages.at(-1).type, 'progress-ack')
page.decreaseRest()
page.decreaseRest()
page.decreaseRest()
assert.equal(page.screen, 'rest')
assert.equal(page.restRemaining, 0)
assert.equal(restVibrations, 3)
page.finishRest()
assert.equal(page.screen, 'workout')
assert.equal(page.exerciseIndex, 1)
assert.equal(page.currentRestSeconds, 60)

page.finishCurrentSet(2)
assert.equal(page.restRemaining, 60)
page.undoLastSet()
assert.equal(page.screen, 'workout')
assert.equal(page.completedRecords.length, 1)
assert.equal(tickRest, null)
assert.equal(JSON.parse(storageData.get(restStateKey)).restEndNotified, false)

console.log('vela-modules-check: base checks passed')

const planKey = 'lianleme.workout.plan.v1'
const identity = { workoutId: restPlan.id, revision: restPlan.revision, planId: restPlan.planId }
const phoneSet = (exerciseIndex, setIndex) => ({ exerciseIndex, setIndex, actualReps: 8, actualRir: 2 })
function phoneProgress(updatedAt, ...completedRecords) {
  return { ...identity, updatedAt, status: completedRecords.length ? 'active' : 'ready', completedRecords }
}

function startSession({ plan = restPlan, state, storage, app, timeout, device, vibrator } = {}) {
  storageData.clear()
  storageData.set(planKey, JSON.stringify(plan))
  if (state) storageData.set(restStateKey, JSON.stringify(state))
  const conn = {}
  const sent = []
  const band = openPage(conn, sent, { storage, app, timeout, device, vibrator })
  conn.onopen()
  sent.length = 0
  return { band, conn, sent }
}

function delayedStorage() {
  const writes = []
  return {
    ...fakeStorage,
    set(options) { writes.push(options) },
    get count() { return writes.length },
    finish(ok = true) {
      const write = writes.shift()
      assert.ok(write, 'expected a storage write')
      if (ok) fakeStorage.set(write)
      else write.fail('', 1)
    }
  }
}

test('only the exact durable ACK releases local progress, even for rapid undo', () => {
  const { band } = startSession()
  band.finishCurrentSet(1)
  const ts = band.progressUpdatedAt
  for (const updatedAt of [undefined, 0, ts - 1, ts + 1]) {
    band.applyProgressAck({ ...identity, updatedAt })
    assert.equal(band.syncPending, true)
  }
  band.undoLastSet()
  assert.ok(band.progressUpdatedAt > ts)
  band.applyProgressAck({ ...identity, updatedAt: ts })
  assert.equal(band.syncPending, true)
  band.applyProgressAck({ ...identity, updatedAt: band.progressUpdatedAt })
  assert.equal(band.syncPending, false)
})

test('a missing return path still allows a phone set without losing the unsynced band set', () => {
  const { band, sent } = startSession()
  band.finishCurrentSet(3)
  band.finishRest()
  const pending = band.progressUpdatedAt
  const phone = phoneProgress(200, phoneSet(1, 0))
  band.applyIncomingProgress(phone)
  assert.equal(band.completedSets, 2)
  assert.equal(band.completedRecords[0].actualRir, 3)
  assert.equal(band.setIndex, 1)
  assert.equal(band.syncPending, true)
  const merged = band.progressUpdatedAt
  assert.ok(merged > pending)
  const last = sent.filter(m => m.type === 'progress').at(-1).payload
  assert.equal(last.completedRecords.length, 2)
  assert.equal(last.updatedAt, merged)
  assert.equal(JSON.parse(storageData.get(restStateKey)).completedRecords.length, 2)
  band.applyProgressAck({ ...identity, updatedAt: pending })
  assert.equal(band.syncPending, true)
  band.applyIncomingProgress(phone)
  assert.equal(band.progressUpdatedAt, merged)
  band.applyProgressAck({ ...identity, updatedAt: merged })
  assert.equal(band.syncPending, false)
  band.applyIncomingProgress(phone)
  assert.equal(band.completedSets, 2)
  assert.equal(band.completedRecords[0].actualRir, 3)
})

test('a phone can uncheck its own pending addition across a restart without losing a band set', () => {
  const { band } = startSession()
  band.finishCurrentSet(3)
  band.finishRest()
  band.applyIncomingProgress(phoneProgress(20, phoneSet(1, 0)))
  const earlier = band.progressUpdatedAt
  band.onDestroy()
  const restored = reopenBand().band
  restored.applyIncomingProgress(phoneProgress(21))
  assert.equal(restored.completedSets, 1)
  assert.equal(restored.completedRecords[0].actualRir, 3)
  assert.equal(restored.exerciseIndex, 1)
  assert.equal(restored.setIndex, 0)
  restored.applyProgressAck({ ...identity, updatedAt: earlier })
  assert.equal(restored.syncPending, true)
  restored.applyIncomingProgress(phoneProgress(20, phoneSet(1, 0)))
  assert.equal(restored.completedSets, 1)
  restored.applyProgressAck({ ...identity, updatedAt: restored.progressUpdatedAt })
  assert.equal(restored.syncPending, false)
})

test('a phone checkbox replacement can change the next set without changing the count', () => {
  const { band } = startSession()
  band.finishCurrentSet(3)
  const deadline = band.restEndAt
  band.applyIncomingProgress(phoneProgress(20, phoneSet(1, 0)))
  band.applyIncomingProgress(phoneProgress(21, phoneSet(1, 1)))
  assert.equal(band.completedSets, 2)
  assert.equal(band.completedRecords[1].setIndex, 1)
  assert.equal(band.pendingSetIndex, 0)
  assert.equal(band.restEndAt, deadline)
})

test('transport success is not a set receipt and failure objects carry the send error', () => {
  const { band, conn } = startSession()
  conn.send = ({ success }) => success()
  band.finishCurrentSet(3)
  band.finishRest()
  assert.equal(band.connectionLabel, '等待回执')
  band.applyProgressAck({ ...identity, updatedAt: band.progressUpdatedAt - 1 })
  assert.equal(band.connectionLabel, '等待回执')
  conn.send = ({ fail }) => fail({ code: 204 })
  band.publishProgress()
  assert.equal(band.connectionLabel, '回传超时')
  band.applyProgressAck({ ...identity, updatedAt: band.progressUpdatedAt })
  assert.equal(band.connectionLabel, '已同步')
})

test('a delayed phone snapshot never resurrects an unsynced undo, including after a restart', () => {
  const { band } = startSession()
  band.finishCurrentSet(3)
  band.undoLastSet()
  band.onDestroy()
  const restored = reopenBand().band
  restored.applyIncomingProgress(phoneProgress(204, phoneSet(0, 0), phoneSet(1, 0)))
  assert.equal(restored.completedSets, 1)
  assert.equal(restored.completedRecords[0].exerciseIndex, 1)
  assert.equal(restored.exerciseIndex, 0)
  assert.equal(restored.syncPending, true)
  restored.applyIncomingProgress(phoneProgress(203, phoneSet(1, 1)))
  assert.equal(restored.completedSets, 1)
  restored.applyProgressAck({ ...identity, updatedAt: restored.progressUpdatedAt })
  restored.applyIncomingProgress(phoneProgress(205, phoneSet(0, 0), phoneSet(1, 0)))
  assert.equal(restored.completedSets, 2)
})

test('phone additions during a pending rest preserve its timer and advance the preview', () => {
  const { band } = startSession()
  band.finishCurrentSet(1)
  const deadline = band.restEndAt
  band.applyIncomingProgress(phoneProgress(20, phoneSet(1, 0)))
  assert.equal(band.screen, 'rest')
  assert.equal(band.restEndAt, deadline)
  assert.equal(band.pendingSetIndex, 1)
  assert.equal(band.completedSets, 2)
  band.applyIncomingProgress(phoneProgress(21, phoneSet(1, 0), phoneSet(1, 1)))
  assert.equal(band.screen, 'complete')
  assert.equal(band.completedSets, 3)
  assert.equal(band.completionSynced, false)
  assert.equal(band.completionConfirmed, false)
  assert.equal(band.syncPending, true)
  assert.equal(band.restEndAt, 0)
})

test('pending sets keep their own RIR and a duplicate phone snapshot cannot erase them after ACK', () => {
  const { band } = startSession()
  band.finishCurrentSet(4)
  band.finishRest()
  band.completeSet()
  const stamp = band.progressUpdatedAt
  band.applyIncomingProgress(phoneProgress(12, phoneSet(0, 0)))
  assert.equal(band.completedRecords[0].actualRir, 4)
  assert.equal(band.screen, 'rir')
  assert.equal(band.progressUpdatedAt, stamp)
  band.applyProgressAck({ ...identity, updatedAt: stamp })
  band.applyIncomingProgress(phoneProgress(12, phoneSet(0, 0)))
  assert.equal(band.completedRecords[0].actualRir, 4)
})

test('a pending merge is not transmitted before it is durable and a failed save remains retryable', () => {
  const storage = delayedStorage()
  const { band, sent } = startSession({ storage })
  band.finishCurrentSet(2)
  storage.finish()
  sent.length = 0
  band.applyIncomingProgress(phoneProgress(11, phoneSet(1, 0)))
  const progress = () => sent.filter(m => m.type === 'progress')
  assert.equal(progress().length, 0)
  storage.finish(false)
  assert.equal(progress().length, 0)
  assert.equal(band.syncPending, true)
  band.publishProgress()
  storage.finish()
  assert.equal(progress().at(-1).payload.completedRecords.length, 2)
})

test('phone can complete sets out of order without the band repeating them', () => {
  const { band } = startSession()
  band.applyIncomingProgress(phoneProgress(100, phoneSet(1, 0)))
  band.finishCurrentSet(2)
  assert.equal(band.pendingSetIndex, 1)
  band.finishRest()
  band.finishCurrentSet(3)
  assert.equal(band.screen, 'complete')
  assert.equal(band.completedSets, 3)
  band.undoLastSet()
  assert.equal(band.setIndex, 1)
})

test('undo and redo at the end of the plan still return to earlier gaps', () => {
  const { band } = startSession()
  band.applyIncomingProgress(phoneProgress(100, phoneSet(1, 1)))
  band.undoLastSet()
  band.finishCurrentSet(4)
  assert.equal(band.screen, 'rest')
  assert.equal(band.pendingExerciseIndex, 0)
})

test('phone retries cannot rewind a newer phone snapshot, even after restart', () => {
  const { band } = startSession()
  band.applyIncomingProgress(phoneProgress(102, phoneSet(0, 0), phoneSet(1, 0)))
  band.onDestroy()
  const restored = openPage({}, [])
  restored.applyIncomingProgress(phoneProgress(101, phoneSet(0, 0)))
  assert.equal(restored.completedSets, 2)
  restored.applyIncomingProgress(phoneProgress(103, phoneSet(0, 0)))
  assert.equal(restored.completedSets, 1)
})

test('a matching phone echo keeps local weight, edits and the RIR picker', () => {
  const { band } = startSession()
  band.toggleEdit()
  band.increaseWeight()
  band.applyIncomingProgress(phoneProgress(1))
  assert.equal(band.editing, true)
  band.confirmEdit()
  band.applyIncomingProgress(phoneProgress(2))
  assert.equal(band.currentWeight, 62.5)
  band.completeSet()
  band.applyIncomingProgress(phoneProgress(3))
  assert.equal(band.screen, 'rir')
  band.selectRir2()
  assert.equal(band.completedRecords[0].actualWeight, 62.5)
})

test('v3 state respects planId and remains readable without the legacy field', () => {
  const { band } = startSession()
  band.finishCurrentSet(2)
  const snapshot = JSON.parse(storageData.get(restStateKey))
  assert.equal(snapshot.planId, identity.planId)
  const different = startSession({ plan: { ...restPlan, planId: 'another' }, state: snapshot })
  assert.equal(different.band.completedSets, 0)
  delete snapshot.planId
  assert.equal(startSession({ state: snapshot }).band.completedSets, 1)
})

test('invalid and duplicate stored indices cannot break restore or undo', () => {
  for (const value of [0.5, NaN, Infinity, -1]) {
    assert.equal(runtime.validSetIndex(restPlan, value, 0), false)
    assert.equal(runtime.validSetIndex(restPlan, 1, value), false)
  }
  const { band } = startSession()
  band.finishCurrentSet(2)
  const state = JSON.parse(storageData.get(restStateKey))
  state.completedRecords.push(phoneSet(0, 0), phoneSet(1, 9), null)
  state.pendingSetIndex = 77
  const restored = startSession({ state }).band
  assert.equal(restored.completedSets, 1)
  assert.equal(restored.pendingExerciseIndex, 1)
  restored.undoLastSet()
  assert.equal(restored.completedSets, 0)
})

test('invalid phone indices never become a valid first set', () => {
  const { band } = startSession()
  band.applyIncomingProgress(phoneProgress(101, null, {}, phoneSet(-1, 0), phoneSet(0, 0.4)))
  assert.equal(band.completedSets, 0)
})

test('progress ACK uses the exact persisted snapshot during overlapping writes', () => {
  const storage = delayedStorage()
  const { band, sent } = startSession({ storage })
  band.applyIncomingProgress(phoneProgress(10, phoneSet(0, 0)))
  band.applyIncomingProgress(phoneProgress(20, phoneSet(0, 0), phoneSet(1, 0)))
  assert.equal(sent.some(m => m.type === 'progress-ack'), false)
  storage.finish()
  assert.equal(sent.at(-1).payload.updatedAt, 10)
  storage.finish()
  assert.equal(sent.at(-1).payload.updatedAt, 20)
})

test('storage serializes snapshots, continues after failure and captures values at enqueue', () => {
  const storage = delayedStorage()
  const queue = storeFactory.create(storage, { stateKey: 'queued' })
  const results = []
  const value = { n: 1 }
  queue.saveState(value, ok => results.push(ok))
  value.n = 2
  queue.saveState(value, ok => results.push(ok))
  value.n = 3
  assert.equal(storage.count, 1)
  storage.finish(false)
  storage.finish()
  assert.deepEqual(results, [false, true])
  assert.equal(JSON.parse(storageData.get('queued')).n, 2)
})

test('finishing twice cannot exit through a failed save; retry succeeds', () => {
  const storage = delayedStorage()
  let exits = 0
  const { band } = startSession({
    plan: workingPlan, storage,
    app: { terminate() { exits++ } },
    timeout(fn, delay) { if (delay === 120) fn(); return 1 }
  })
  band.finishCurrentSet(2)
  storage.finish()
  band.confirmWorkoutComplete()
  band.confirmWorkoutComplete()
  assert.equal(exits, 0)
  storage.finish(false)
  assert.equal(band.completionConfirmed, false)
  assert.equal(exits, 0)
  band.confirmWorkoutComplete()
  storage.finish()
  assert.equal(exits, 1)
})

test('plan retry waits for storage and preserves newly recorded offline work', () => {
  const storage = delayedStorage()
  const { band, sent } = startSession({ storage })
  const plan = { ...restPlan, id: 'new-workout' }
  band.applyIncomingPlan(plan, 'a')
  band.applyIncomingPlan(plan, 'b')
  const accepted = () => sent.filter(m => m.type === 'ack' && m.payload.status === 'accepted')
  assert.equal(accepted().length, 0)
  storage.finish(false)
  band.finishCurrentSet(2)
  band.applyIncomingPlan(plan, 'c')
  assert.equal(band.completedSets, 1)
  while (storage.count) storage.finish()
  assert.equal(accepted().at(-1).payload.replyTo, 'c')
  assert.equal(JSON.parse(storageData.get(planKey)).id, plan.id)
  assert.equal(JSON.parse(storageData.get(restStateKey)).completedRecords.length, 1)
})

test('deferred plan waits for the exact ACK and takes over after completion', () => {
  const { band, sent } = startSession({ plan: workingPlan })
  band.finishCurrentSet(1)
  const newPlan = { ...restPlan, id: 'next-workout' }
  band.applyIncomingPlan(newPlan, 'next')
  assert.equal(sent.find(m => m.type === 'ack').payload.status, 'deferred')
  band.applyProgressAck({ ...identity, updatedAt: 0 })
  assert.equal(band.screen, 'complete')
  band.applyProgressAck({ ...identity, updatedAt: band.progressUpdatedAt })
  assert.equal(band.screen, 'workout')
  assert.equal(JSON.parse(storageData.get(planKey)).id, newPlan.id)
})

const completionsKey = 'lianleme.workout.completions.v1'
const nextPlan = { ...restPlan, id: 'next-workout', revision: 'r2' }

function reopenBand(overrides = {}) {
  const conn = {}
  const sent = []
  const band = openPage(conn, sent, overrides)
  conn.onopen()
  return { band, conn, sent }
}

function finishOffline() {
  const { band } = startSession({ plan: workingPlan })
  band.finishCurrentSet(2)
  const before = band.currentStateSnapshot()
  band.confirmWorkoutComplete()
  band.onDestroy()
  return protocol.progressPayload(workingPlan, before)
}

test('a confirmed v3 completion survives a missing ACK, a new plan and a second reboot', () => {
  const previous = finishOffline()
  // Older installations do not have the optional state.planId field.
  const legacy = JSON.parse(storageData.get(restStateKey))
  delete legacy.planId
  storageData.set(restStateKey, JSON.stringify(legacy))
  const { band, conn, sent } = reopenBand()
  assert.equal(band.doneStatusTitle, '正在同步到手机')
  conn.onmessage({ data: JSON.stringify(protocol.envelope('plan', nextPlan)) })
  assert.equal(band.screen, 'workout')
  assert.equal(band.completedSets, 0)
  assert.equal(sent.filter(m => m.type === 'ack').at(-1).payload.status, 'accepted')
  assert.equal(JSON.parse(storageData.get(planKey)).id, nextPlan.id)
  assert.deepEqual(JSON.parse(storageData.get(completionsKey)), [previous])
  band.finishCurrentSet(1)
  band.onDestroy()

  const second = reopenBand()
  const recovered = second.sent.find(m => m.type === 'progress' && m.payload.status === 'complete')
  assert.deepEqual(JSON.parse(JSON.stringify(recovered.payload)), previous)
  const active = second.band.currentStateSnapshot()
  for (const bad of [{ updatedAt: 0 }, { updatedAt: previous.updatedAt + 1 }, { planId: 'wrong' }, { revision: 'wrong' }]) {
    second.band.applyProgressAck({ ...previous, ...bad })
    assert.equal(JSON.parse(storageData.get(completionsKey)).length, 1)
  }
  second.band.applyProgressAck(previous)
  assert.deepEqual(JSON.parse(storageData.get(completionsKey)), [])
  assert.equal(second.band.syncPending, true)
  assert.deepEqual(second.band.currentStateSnapshot(), active)
  second.band.onDestroy()
  assert.ok(!reopenBand().sent.some(m => m.type === 'progress' && m.payload.workoutId === previous.workoutId))
})

test('an unconfirmed completion keeps undo until Finish and then opens the requested plan without exiting', () => {
  let exits = 0
  const { band } = startSession({ plan: workingPlan, app: { terminate() { exits++ } },
    timeout(fn, delay) { if (delay === 120) fn(); return 1 } })
  band.finishCurrentSet(1)
  band.applyIncomingPlan(nextPlan, 'first')
  assert.equal(band.screen, 'complete')
  assert.equal(band.canUndo, true)
  assert.match(band.doneStatusDetail, /完成/)
  assert.equal(storageData.has(completionsKey), false)
  band.confirmWorkoutComplete()
  assert.equal(exits, 0)
  assert.equal(band.screen, 'workout')
  assert.equal(JSON.parse(storageData.get(planKey)).id, nextPlan.id)
  assert.equal(JSON.parse(storageData.get(completionsKey))[0].completedRecords[0].actualRir, 1)
})

test('retain before replacement, retry a failed archive, and only accept the latest durable plan', () => {
  const previous = finishOffline()
  const storage = delayedStorage()
  const { band, sent } = reopenBand({ storage })
  const accepted = () => sent.filter(m => m.type === 'ack' && m.payload.status === 'accepted')
  band.applyIncomingPlan(nextPlan, 'first')
  assert.equal(accepted().length, 0)
  assert.equal(band.screen, 'complete')
  storage.finish(false)
  assert.equal(JSON.parse(storageData.get(planKey)).id, workingPlan.id)
  assert.equal(band.syncPending, true)
  assert.equal(band.screen, 'complete')
  assert.match(band.doneStatusTitle, /失败/)
  band.confirmWorkoutComplete()
  band.applyIncomingPlan({ ...nextPlan, id: 'latest' }, 'last')
  storage.finish()
  assert.deepEqual(JSON.parse(storageData.get(completionsKey)), [previous])
  assert.equal(JSON.parse(storageData.get(planKey)).id, workingPlan.id)
  storage.finish()
  assert.equal(accepted().length, 0)
  storage.finish()
  assert.equal(accepted().length, 1)
  assert.equal(accepted()[0].payload.replyTo, 'last')
  assert.equal(JSON.parse(storageData.get(restStateKey)).workoutId, 'latest')
})

const replacePlan = { ...nextPlan, planId: 'back', handoffPolicy: 'replace-active' }

test('Android can replace an unfinished workout after a deferred plan without a single phone reply', () => {
  const { band, conn, sent } = startSession()
  band.finishCurrentSet(2)
  band.finishRest()
  const previous = band.currentStateSnapshot()
  const receive = envelope => conn.onmessage({ data: JSON.stringify(envelope) })
  const request = protocol.envelope('plan', { ...nextPlan, planId: 'back', confirmAck: true })
  const replace = protocol.envelope('plan', replacePlan)
  const replies = () => sent.filter(m => m.type === 'ack').map(m => m.payload)
  receive(request)
  assert.equal(replies()[0].reason, 'active-session')
  assert.deepEqual(band.currentStateSnapshot(), previous)
  assert.equal(band.syncPending, true)
  receive(replace)
  assert.equal(band.screen, 'workout')
  assert.equal(band.currentStateSnapshot().planId, 'back')
  assert.equal(band.completedSets, 0)
  assert.equal(band.pendingPlan, null)
  assert.equal(band.progressRetryTimer, null)
  assert.equal(storageData.has(completionsKey), false)
  assert.equal(JSON.parse(storageData.get(planKey)).handoffPolicy, undefined)
  assert.equal(replies().at(-1).status, 'accepted')
  assert.equal(replies().at(-1).replyTo, request.id)
  assert.equal(replies().at(-1).confirmAck, true)
  assert.equal(band.connectionLabel, '收到计划')
  receive(protocol.envelope('plan-receipt', { replyTo: request.id, status: 'deferred' }))
  assert.equal(band.connectionLabel, '收到计划')
  receive(protocol.envelope('plan-receipt', { replyTo: request.id, status: 'accepted' }))
  assert.equal(band.connectionLabel, '双向已通')
  band.finishCurrentSet(3)
  receive(replace)
  band.applyProgressAck({ ...identity, updatedAt: previous.progressUpdatedAt })
  assert.equal(band.syncPending, true)
  assert.equal(band.completedSets, 1)
  band.onDestroy()
  const restored = reopenBand().band
  assert.equal(restored.currentStateSnapshot().planId, 'back')
  assert.equal(restored.completedRecords[0].actualRir, 3)
})

test('only an explicit replacement cancels a rest or RIR picker and it cannot reuse another plan receipt', () => {
  for (const screen of ['rest', 'rir']) {
    const { band, sent } = startSession()
    if (screen === 'rest') band.finishCurrentSet(2)
    else band.completeSet()
    band.applyIncomingPlan({ ...nextPlan, confirmAck: true, handoffPolicy: 'unknown' }, 'other')
    assert.equal(band.screen, screen)
    band.applyIncomingPlan(replacePlan, 'active')
    assert.equal(band.screen, 'workout')
    assert.equal(band.restEndAt, 0)
    assert.equal(tickRest, null)
    assert.equal(band.currentStateSnapshot().planId, 'back')
    assert.equal(storageData.has(completionsKey), false)
    const ack = sent.filter(m => m.type === 'ack').at(-1).payload
    assert.equal(ack.replyTo, 'active')
    assert.equal(ack.status, 'accepted')
    assert.equal(ack.confirmAck, undefined)
    if (screen === 'rest') {
      assert.ok(sent.some(m => m.type === 'rest-state' && m.payload.state === 'canceled' &&
        m.payload.workoutId === restPlan.id))
    }
  }
})

test('a replacement waits for durable storage and keeps the tracked receipt across a failed write', () => {
  const storage = delayedStorage()
  const { band, sent } = startSession({ storage })
  band.finishCurrentSet(1)
  storage.finish()
  band.applyIncomingPlan({ ...replacePlan, confirmAck: true }, 'tracked')
  const accepted = () => sent.filter(m => m.type === 'ack' && m.payload.status === 'accepted')
  storage.finish(false)
  assert.equal(accepted().length, 0)
  assert.equal(JSON.parse(storageData.get(planKey)).id, restPlan.id)
  band.applyIncomingPlan(replacePlan, 'retry')
  storage.finish()
  assert.equal(accepted().length, 0)
  storage.finish()
  assert.equal(accepted().length, 1)
  assert.equal(accepted()[0].payload.replyTo, 'tracked')
  assert.equal(accepted()[0].payload.confirmAck, true)
})

test('replacement cannot skip finish confirmation or reset a duplicate completed workout', () => {
  const { band } = startSession({ plan: workingPlan })
  band.finishCurrentSet(2)
  band.applyIncomingPlan(replacePlan, 'active')
  assert.equal(band.screen, 'complete')
  assert.equal(band.canUndo, true)
  assert.equal(storageData.has(completionsKey), false)
  band.confirmWorkoutComplete()
  assert.equal(band.currentStateSnapshot().planId, 'back')
  assert.equal(JSON.parse(storageData.get(completionsKey))[0].workoutId, workingPlan.id)
  band.applyIncomingPlan({ ...workingPlan, handoffPolicy: 'replace-active' }, 'retired')
  assert.equal(band.currentStateSnapshot().planId, 'back')
  band.onDestroy()
  finishOffline()
  const { band: old } = reopenBand()
  old.applyIncomingPlan({ ...workingPlan, handoffPolicy: 'replace-active' }, 'same')
  assert.equal(old.screen, 'complete')
  assert.equal(old.completedSets, 1)
  assert.equal(storageData.has(completionsKey), false)
})

test('two missing ACKs rotate independently and cannot be erased by a replay or a failed removal', () => {
  const first = finishOffline()
  const second = { ...workingPlan, id: 'second', revision: 'r2' }
  const { band } = reopenBand()
  band.applyIncomingPlan(second, 'second')
  band.finishCurrentSet(3)
  const later = protocol.progressPayload(second, band.currentStateSnapshot())
  band.confirmWorkoutComplete()
  band.applyIncomingPlan(nextPlan, 'third')
  band.onDestroy()
  const held = () => JSON.parse(storageData.get(completionsKey))
  assert.deepEqual(held(), [first, later])
  const storage = delayedStorage()
  const resumed = reopenBand({ storage })
  resumed.band.retryCompletion()
  const previousIds = resumed.sent.filter(m => m.type === 'progress' && m.payload.status === 'complete')
    .map(m => m.payload.workoutId)
  assert.deepEqual(previousIds, [first.workoutId, later.workoutId])
  resumed.band.applyIncomingPlan(workingPlan, 'stale')
  assert.equal(resumed.band.currentStateSnapshot().workoutId, nextPlan.id)
  resumed.band.applyProgressAck(later)
  storage.finish(false)
  assert.deepEqual(held(), [first, later])
  resumed.band.applyProgressAck(later)
  resumed.band.applyProgressAck(first)
  storage.finish()
  assert.deepEqual(held(), [first])
  storage.finish()
  assert.deepEqual(held(), [])
})

test('a late live ACK during the archive write cannot leave a duplicate or replace the next state', () => {
  const first = finishOffline()
  const storage = delayedStorage()
  const { band, sent } = reopenBand({ storage })
  band.applyIncomingPlan(nextPlan, 'new')
  band.applyProgressAck(first)
  while (storage.count) storage.finish()
  assert.equal(band.screen, 'workout')
  assert.equal(JSON.parse(storageData.get(restStateKey)).workoutId, nextPlan.id)
  assert.deepEqual(JSON.parse(storageData.get(completionsKey)), [])
  assert.equal(sent.filter(m => m.type === 'ack' && m.payload.status === 'accepted').length, 1)
})

test('interrupted handoff reuses the saved finish and never overwrites unreadable recovery data', () => {
  const first = finishOffline()
  const storage = delayedStorage()
  const { band } = reopenBand({ storage })
  band.applyIncomingPlan(nextPlan, 'interrupted')
  storage.finish()
  assert.equal(JSON.parse(storageData.get(planKey)).id, first.workoutId)
  assert.deepEqual(JSON.parse(storageData.get(completionsKey)), [first])
  // Simulate power loss after archiving but before the new plan write.
  const resumed = reopenBand()
  resumed.band.applyIncomingPlan(nextPlan, 'retry')
  assert.deepEqual(JSON.parse(storageData.get(completionsKey)), [first])
  assert.equal(resumed.band.screen, 'workout')

  finishOffline()
  storageData.set(completionsKey, 'truncated')
  const unavailable = reopenBand()
  unavailable.band.applyIncomingPlan(nextPlan, 'other')
  assert.equal(unavailable.band.screen, 'complete')
  assert.equal(storageData.get(completionsKey), 'truncated')
  assert.equal(unavailable.band.archiveFailed, true)
  storageData.set(completionsKey, '[]')
  unavailable.band.confirmWorkoutComplete()
  assert.equal(unavailable.band.screen, 'workout')
  assert.equal(JSON.parse(storageData.get(completionsKey)).length, 1)
})

test('a valid plan restores the return path before open without echoing hello', () => {
  const { band, conn, sent } = startSession()
  conn.onerror({ code: 1006 })
  conn.onmessage({ data: 'not-json' })
  assert.equal(band.connectionReady, false)
  const plan = protocol.envelope('plan', restPlan)
  conn.onmessage({ data: JSON.stringify(plan) })
  assert.equal(band.connectionReady, true)
  assert.equal(band.connectionLabel, '收到计划')
  assert.deepEqual(sent.map(m => m.type), ['ack'])
  assert.equal(sent[0].payload.replyTo, plan.id)
  assert.equal(sent[0].payload.confirmAck, undefined)
})

test('a lost plan ACK retries twice without resetting sets or accepting a stale receipt', () => {
  const timers = []
  const { band, conn, sent } = startSession({ timeout(fn, delay) {
    if (delay === 1600) timers.push(fn)
    return 1
  } })
  band.finishCurrentSet(2)
  const original = band.progressUpdatedAt
  const plan = protocol.envelope('plan', { ...restPlan, confirmAck: true })
  const reply = (id, status) => conn.onmessage({ data: protocol.envelope('plan-receipt', { replyTo: id, status }) })
  conn.onmessage({ data: plan })
  const acks = () => sent.filter(m => m.type === 'ack')
  assert.equal(acks()[0].payload.confirmAck, true)
  reply('old', 'accepted')
  reply(plan.id, 'deferred')
  assert.equal(band.connectionLabel, '收到计划')
  for (let i = 0; i < 3; i++) timers.shift()()
  assert.equal(acks().length, 3)
  assert.equal(new Set(acks().map(m => m.id)).size, 3)
  assert.equal(band.connectionLabel, '手机未回')
  assert.equal(timers.length, 0)
  reply(plan.id, 'accepted')
  assert.equal(band.connectionLabel, '双向已通')
  assert.equal(band.syncPending, true)
  assert.equal(band.completedSets, 1)
  assert.equal(band.progressUpdatedAt, original)
})

test('new plans, early receipts and hide invalidate retry timers and late failures', () => {
  const timers = []
  const { band, conn } = startSession({ timeout(fn) { timers.push(fn); return timers.length } })
  const attempts = []
  conn.send = options => attempts.push(options)
  const first = protocol.envelope('plan', { ...restPlan, confirmAck: true })
  const second = protocol.envelope('plan', { ...restPlan, confirmAck: true })
  conn.onmessage({ data: first })
  conn.onmessage({ data: second })
  conn.onmessage({ data: protocol.envelope('plan-receipt', { replyTo: second.id, status: 'accepted' }) })
  attempts[0].fail('old', 204)
  attempts[1].fail('late', 204)
  for (const fn of timers.splice(0)) fn()
  assert.equal(attempts.length, 2)
  assert.equal(band.connectionLabel, '双向已通')
  conn.onmessage({ data: first })
  band.onHide()
  const count = attempts.length
  for (const fn of timers.splice(0)) fn()
  assert.equal(attempts.length, count)
})

test('a transport timeout is visible and retries even with a legacy phone', () => {
  const timers = []
  const { band, conn } = startSession({ timeout(fn) { timers.push(fn); return timers.length } })
  let count = 0
  conn.send = ({ success, fail }) => ++count === 1 ? fail('timeout', 204) : success()
  conn.onmessage({ data: protocol.envelope('plan', restPlan) })
  assert.equal(band.connectionLabel, '回传超时')
  timers.shift()()
  assert.equal(band.connectionLabel, '收到计划')
  assert.equal(count, 2)
  assert.equal(timers.length, 0)
})

test('a throwing send cannot interrupt RIR persistence or its progress retry', () => {
  const { band, conn } = startSession()
  conn.send = () => { throw Error('connection unavailable') }
  band.completeSet()
  band.selectRir2()
  assert.equal(band.screen, 'rest')
  assert.equal(band.connectionLabel, '回传失败')
  assert.equal(band.syncPending, true)
  assert.notEqual(band.progressRetryTimer, null)
  assert.equal(JSON.parse(storageData.get(restStateKey)).completedRecords[0].actualRir, 2)
})

test('late connection probes cannot undo a more recent open or close', () => {
  let probe
  let ready = 0
  const conn = { getReadyState(o) { probe = o } }
  const t = transportFactory.create({ instance: () => conn }, protocol, { onReady() { ready++ } })
  t.start()
  conn.onopen()
  probe.success({ status: 0 })
  assert.equal(t.isReady(), true)
  conn.onopen()
  assert.equal(ready, 1)
  conn.onclose()
  probe.success({ status: 1 })
  assert.equal(t.isReady(), false)
})

test('hiding stops progress timers and destroying stops late interconnect writes', () => {
  const { band, conn, sent } = startSession()
  band.finishCurrentSet(1)
  band.onHide()
  conn.onclose()
  conn.onopen()
  assert.equal(band.progressRetryTimer, null)
  band.onShow()
  assert.notEqual(band.progressRetryTimer, null)
  band.onDestroy()
  const count = sent.length
  conn.onclose()
  conn.onopen()
  conn.onmessage({ data: protocol.envelope('rest-sync', {}) })
  assert.equal(sent.length, count)
})

test('shortening to zero sends only a cancellation and phone-fired rests do not buzz twice', () => {
  const { band, sent, conn } = startSession()
  band.finishCurrentSet(2)
  const rest = sent.find(m => m.type === 'rest-state' && m.payload.state === 'resting')
  const before = restVibrations
  band.onHide()
  conn.onmessage({ data: protocol.envelope('rest-fired', rest.payload) })
  now += 90000
  band.onShow()
  assert.equal(restVibrations, before)
  band.increaseRest()
  sent.length = 0
  band.decreaseRest()
  assert.deepEqual(sent.filter(m => m.type === 'rest-state').map(m => m.payload.state), ['canceled'])
  assert.equal(restVibrations, before + 1)
})

test('a sorted phone echo cannot change which set the band undoes', () => {
  const { band } = startSession()
  band.applyIncomingProgress(phoneProgress(50, phoneSet(1, 0)))
  band.finishCurrentSet(2)
  band.applyProgressAck({ ...identity, updatedAt: band.progressUpdatedAt })
  band.applyIncomingProgress(phoneProgress(51, phoneSet(0, 0), phoneSet(1, 0)))
  band.undoLastSet()
  assert.equal(band.exerciseIndex, 0)
  assert.equal(band.completedRecords[0].exerciseIndex, 1)
})

test('temporary storage failure retries before the first progress send', () => {
  const storage = delayedStorage()
  let retry
  const { band, sent } = startSession({
    storage, timeout(fn) { retry = fn; return 1 }
  })
  band.finishCurrentSet(1)
  storage.finish(false)
  const publishes = () => sent.filter(m => m.type === 'progress')
  assert.equal(publishes().length, 0)
  assert.equal(typeof retry, 'function')
  retry()
  assert.equal(publishes().length, 0)
  storage.finish()
  assert.equal(publishes().length, 1)
  assert.equal(publishes()[0].payload.updatedAt, band.progressUpdatedAt)
})

test('an interrupted adjustment cannot leak an unconfirmed value into storage', () => {
  const { band } = startSession()
  band.toggleEdit()
  band.increaseWeight()
  band.applyIncomingProgress(phoneProgress(2))
  assert.equal(band.currentWeight, 62.5)
  const state = JSON.parse(storageData.get(restStateKey))
  assert.equal(startSession({ state }).band.currentWeight, 60)
})

test('older storage callbacks never acknowledge progress for a replacement plan', () => {
  const storage = delayedStorage()
  const { band, sent } = startSession({ storage })
  band.applyIncomingProgress(phoneProgress(123))
  band.applyIncomingPlan({ ...restPlan, id: 'new-workout' }, 'next')
  while (storage.count) storage.finish()
  assert.equal(sent.some(m => m.type === 'progress-ack' && m.payload.workoutId === 'new-workout'), false)
  assert.equal(JSON.parse(storageData.get(restStateKey)).workoutId, 'new-workout')
})

test('all partial completion patterns visit each missing set exactly once', () => {
  const sets = [phoneSet(0, 0), phoneSet(1, 0), phoneSet(1, 1)]
  for (let mask = 0; mask < 8; mask++) {
    const { band } = startSession()
    const done = sets.filter((_, i) => mask & (1 << i))
    band.applyIncomingProgress(phoneProgress(1, ...done))
    for (const [i, record] of sets.entries()) {
      if (mask & (1 << i)) continue
      assert.equal(band.exerciseIndex, record.exerciseIndex)
      assert.equal(band.setIndex, record.setIndex)
      band.completeSet()
      band.selectRir3()
      if (band.screen === 'rest') band.finishRest()
    }
    assert.equal(band.completedSets, 3)
    assert.equal(band.screen, 'complete')
  }
})

test('both SDK emulator profiles skip all native calls, including the 336x480 band', () => {
  for (const [screenWidth, screenHeight] of [[336, 480], [466, 466]]) {
    const calls = []
    const device = { getInfo({ success }) {
      success({ model: 'Emulator-Vela', product: 'Emulator-Vela', screenWidth, screenHeight })
    } }
    const { band } = startSession({ device, vibrator: { vibrate: o => calls.push(o.mode) } })
    band.toggleEdit()
    band.increaseWeight()
    band.confirmEdit()
    band.completeSet()
    band.selectRir3()
    assert.equal(band.screen, 'rest')
    now += 90000
    tickRest()
    assert.equal(band.restEndNotified, true)
    band.undoLastSet()
    assert.equal(band.currentWeight, 62.5)
    for (let i = 0; i < 3; i++) {
      band.completeSet()
      band.selectRir2()
      if (band.screen === 'rest') band.finishRest()
    }
    assert.equal(band.screen, 'complete')
    band.confirmWorkoutComplete()
    assert.equal(band.completionConfirmed, true)
    assert.deepEqual(calls, [])
  }
})

test('the final working set emits one long completion pulse without an overlapping short pulse', () => {
  const calls = []
  const { band } = startSession({ plan: workingPlan, vibrator: { vibrate: o => calls.push(o.mode) } })
  band.completeSet()
  band.selectRir2()
  assert.equal(band.screen, 'complete')
  assert.deepEqual(calls, ['short', 'long'])
})

test('confirmed Band 9 Pro profiles preserve both short and long pulses', () => {
  for (const identity of [{ model: 'M2401B1' }, { product: 'miwear.watch.n67cn' }, { model: 'Xiaomi Smart Band 9 Pro' }]) {
    const calls = []
    const haptics = hapticsFactory.create({
      getInfo: ({ success }) => success({ screenWidth: 336, screenHeight: 480, ...identity })
    }, { vibrate: ({ mode }) => calls.push(mode) })
    haptics.pulse('short')
    haptics.pulse('long')
    haptics.pulse('unknown')
    haptics.stop()
    haptics.pulse('short')
    assert.deepEqual(calls, ['short', 'long'])
  }
})

test('unknown, mismatched and unavailable device information stays silent', () => {
  const profiles = [
    null, {}, { screenWidth: 336, screenHeight: 480, deviceType: 'band' },
    { ...bandProfile, screenWidth: 212 },
    { ...bandProfile, product: 'Emulator-Vela' },
    { ...bandProfile, model: 'unknown' }
  ]
  let calls = 0
  const devices = [
    null, {}, { getInfo() { throw new Error('unsupported') } },
    { getInfo({ fail, success }) { fail(); success(bandProfile) } },
    ...profiles.map(profile => ({ getInfo: ({ success }) => success(profile) }))
  ]
  for (const device of devices) {
    const haptics = hapticsFactory.create(device, { vibrate() { calls++ } })
    haptics.pulse('short')
    haptics.pulse('long')
  }
  assert.equal(calls, 0)
})

test('profile lookup cannot delay the page, replay feedback or reactivate a closed page', () => {
  const calls = []
  let respond
  const device = { getInfo({ success }) { respond = success } }
  const vibrator = { vibrate: o => calls.push(o.mode) }
  const { band } = startSession({ device, vibrator })
  band.toggleEdit()
  assert.equal(band.editing, true)
  respond(bandProfile)
  assert.deepEqual(calls, [])
  band.confirmEdit()
  assert.deepEqual(calls, ['short'])
  const haptics = hapticsFactory.create(device, vibrator)
  haptics.stop()
  respond(bandProfile)
  haptics.pulse('long')
  assert.deepEqual(calls, ['short'])
})

test('a missing or throwing vibration API does not interrupt training or retry a failed call', () => {
  let attempts = 0
  for (const vibrator of [{}, { vibrate() { attempts++; throw new Error('unsupported') } }]) {
    const { band } = startSession({ plan: workingPlan, vibrator })
    band.completeSet()
    band.selectRir1()
    assert.equal(band.screen, 'complete')
    assert.equal(band.completedSets, 1)
    assert.equal(JSON.parse(storageData.get(restStateKey)).screen, 'complete')
  }
  assert.equal(attempts, 1)
})
