# Workout Protocol V1

`练了么` uses Xiaomi Vela `system.interconnect` / Xiaomi Wearable MessageApi as a bidirectional transport between the Android app and the wearable app.

## Identity

- Protocol namespace: `lianleme.workout`
- Protocol version: `1`
- Android package: `io.github.rogerlang.lianleme`
- Vela package: `io.github.rogerlang.lianleme`
- The Android APK and Vela RPK must use the same signing identity for Xiaomi interconnect.

## Envelope

Every message is UTF-8 JSON with this envelope:

```json
{
  "p": "lianleme.workout",
  "v": 1,
  "id": "message-id",
  "type": "hello",
  "ts": 1788840000000,
  "payload": {}
}
```

Unknown fields and unknown message types must be ignored so later protocol revisions can add optional data.

## Message types

### `hello` — wearable -> phone

Sent when the wearable page initializes or reconnects.

```json
{
  "appVersion": "0.4.7",
  "planId": "plan-id",
  "workoutId": "workout-id",
  "revision": "workout-revision"
}
```

The phone responds with the current `plan` snapshot when it has a confirmed workout. If the wearable already has the same workout, receiving the same plan is idempotent and the wearable acknowledges it again.

### `request-plan` — wearable -> phone

Explicit request for the current confirmed workout. Payload may be empty.

### `plan` — phone -> wearable

```json
{
  "id": "workout-id",
  "revision": "workout-revision",
  "planId": "plan-id",
  "name": "胸部训练",
  "updatedAt": 1788840000000,
  "exercises": [
    {
      "exerciseId": "exercise-id",
      "name": "杠铃卧推",
      "warmup": false,
      "loadType": "weighted",
      "restSeconds": 90,
      "sets": [
        { "weight": 60, "reps": 8 }
      ]
    }
  ]
}
```

The wearable persists an accepted plan locally. By default, while the previous workout is active or has outstanding changes, the newest different plan becomes a pending plan with a deferred acknowledgement. An exact progress ACK releases it when no active session remains. A confirmed finish can also be retained separately so a missing ACK cannot prevent the next workout.

The phone can send `handoffPolicy: "replace-active"` on a different plan after the user confirms the switch or enables automatic replacement. This delivery may discard an unfinished workout and cancel its rest timer without waiting for a progress ACK. It never marks an abandoned workout complete. The flag is not persisted. Replaying the same workout preserves its sets. A completed workout still follows the confirmation and retention rules above.

### `progress` — either direction

Both clients use the same progress snapshot shape. The wearable sends a snapshot after local set completion, undo, workout completion and reconnect. The Android app sends the current snapshot after phone-side set completion, undo or other session changes so the wearable can follow the same workout state.

```json
{
  "workoutId": "workout-id",
  "revision": "workout-revision",
  "planId": "plan-id",
  "workoutName": "胸部训练",
  "status": "active",
  "screen": "workout",
  "exerciseIndex": 0,
  "setIndex": 1,
  "pendingExerciseIndex": 0,
  "pendingSetIndex": 1,
  "restEndAt": 0,
  "updatedAt": 1788840000000,
  "exerciseMeta": [
    {
      "exerciseIndex": 0,
      "exerciseId": "bench",
      "name": "杠铃卧推",
      "warmup": false,
      "loadType": "weighted"
    }
  ],
  "completedRecords": [
    {
      "exerciseIndex": 0,
      "setIndex": 0,
      "plannedWeight": 60,
      "plannedReps": 8,
      "actualWeight": 60,
      "actualReps": 8,
      "actualRir": 2,
      "completedAt": 1788840000000
    }
  ]
}
```

`exerciseMeta` and `workoutName` are optional recovery metadata within Protocol V1. New clients include them so a completed wearable workout can be reconstructed into Android history even after the phone has already switched to another planned workout. Older clients that omit the fields remain readable; their mismatched snapshots stay in the Android durable inbox until the matching workout can be resolved.

`actualRir` is optional for backward compatibility. When present for a normal working set it is a numeric RIR value; the wearable UI records values from `0` through `5`. Warm-up sets and older clients may send `null` or omit the field. Receivers must preserve compatibility with progress snapshots that do not contain RIR.

`status` is `ready`, `active`, or `complete`. A receiver applies live session state only when `workoutId`, `revision`, and `planId` match its current workout. The wearable derives its next visible set from the received `completedRecords` and enters the completion screen when the received progress is complete.

The Android bridge owns the progress acknowledgement for both live messages and messages drained from the native startup queue. For a different workout, a successful IndexedDB inbox write is sufficient to acknowledge the snapshot. Complete snapshots with recovery metadata can then be imported idempotently into training history. A failed import leaves the snapshot available for retry. The inbox does not silently evict older entries.

### `progress-ack` — either direction

Sent only after a progress snapshot has reached a durable recovery point on the receiver. It acknowledges the workout identity and the exact progress timestamp.

```json
{
  "workoutId": "workout-id",
  "revision": "workout-revision",
  "planId": "plan-id",
  "updatedAt": 1788840000000
}
```

For wearable -> phone progress, Android writes the current draft to IndexedDB before ACK. If the snapshot completes the current workout, Android persists the formal history session before ACK. If the snapshot belongs to another workout, Android persists it to the deferred inbox before ACK.

For phone -> wearable progress, the Vela app writes its resulting state through `system.storage` before sending `progress-ack`. The Android sender keeps the snapshot pending until that ACK arrives and retries the same snapshot after an ACK timeout.

The wearable keeps `syncPending` while its current workout has unacknowledged changes. During an unfinished workout, it merges independent checks from newer phone snapshots and lets the phone withdraw checks added by the phone during this wait. It preserves local sets, RIR values and pending undos across restarts. The band saves and republishes the merged snapshot until an exact ACK arrives or a confirmed finish is stored separately for handoff.

If a different plan arrives before the user confirms a finish, the completion screen keeps the undo action. Confirming the finish saves the complete V1 payload, including exercise metadata, records and its original timestamp, under `lianleme.workout.completions.v1` before the new plan can replace the old one. A read or write failure keeps the original workout in place. The wearable acknowledges the new plan only after both the plan and its initial state are saved.

While visible and connected, the wearable retries retained finishes on reconnect and every 15 seconds in rotation. Only an exact ACK removes a retained finish. An ACK for another workout cannot release the live workout's pending edits. A repeated plan with the identity of a retained finish cannot restart that workout.

### `ack` — either direction

General acknowledgement for plan or control messages. Plan delivery uses the following payload so the phone can distinguish an accepted plan from a deferred handoff:

```json
{
  "replyTo": "plan-message-id",
  "workoutId": "new-workout-id",
  "revision": "new-workout-revision",
  "status": "accepted",
  "reason": "",
  "currentWorkoutId": "new-workout-id",
  "currentRevision": "new-workout-revision"
}
```

`status` is `accepted` or `deferred`. A deferred acknowledgement may use `reason: "active-session"` when the previous workout is still being performed, or `reason: "sync-pending"` when previous local progress still needs acknowledgement. Older clients that omit `status` are interpreted as accepted for compatibility.

### `plan-receipt` — phone -> wearable

A phone can request a round trip by including `confirmAck: true` in a plan. A supporting band echoes that flag and the plan ID in its `ack`. The phone matches the workout and the original message ID, then echoes the ACK's `replyTo` and `status` in a `plan-receipt`. The receipt ends this exchange. Only a matching `progress-ack` can clear pending training data.

Android 0.9.6 can send the replacement instruction in a second plan message without `confirmAck`. When its workout ID, revision and plan ID match the pending or current request, the Band acknowledges acceptance after saving against the original tracked message ID. A delayed receipt for `deferred` cannot confirm `accepted`.

While visible, the band retries an unanswered ACK up to twice at 1.6 second intervals, using a fresh envelope ID and the original `replyTo`. A new plan or a page or connection close cancels retries. With older phones the band only retries an explicit send failure. A valid incoming workout message can restore the reply path before the connection-open notification arrives.

### Optional rest alert messages

- `rest-state` carries the current timer to Android on entry, adjustment, cancellation, visibility changes, and reconnect. The payload includes the workout identity, zero-based completed exercise and set indices, the exercise ID, the Band's `deadlineAt` and `sentAt` in milliseconds, a persisted `restRevision`, the timer state (`resting`, `canceled`, or `idle`), and the visibility and active-training flags. The envelope `id` identifies a particular event. A timer change advances its revision. Visibility changes and resync preserve the timer revision.
- Android sends `rest-sync` with an empty payload. The Band returns its current `rest-state` with `requestId` equal to the request's envelope ID. Android uses the short round trip to map Band timestamps to the phone's monotonic clock.
- Android sends `rest-fired` after it posts the phone notification. The Band matches the workout identity, exercise and set, deadline, and timer revision before suppressing that timer's local end vibration.

All three messages use the existing interconnect and leave the V1 progress snapshot format unchanged. The Band retains its local timer and recovery. Notification delivery and local vibration can overlap during a connection or visibility change.

## Conflict model

V1 uses `workoutId + revision + planId` as the full workout identity. `updatedAt` orders snapshots emitted by one device for the same workout identity, while ACK matching also requires all three identity fields.

- Progress for the current workout identity may update the current session.
- Progress for another workout identity must not mutate the current session; Android stores it durably before sending `progress-ack`.
- A complete deferred snapshot with `exerciseMeta` can be reconstructed directly into Android history without replacing the current workout.
- Imported history is deduplicated by `plannedWorkoutId + plannedRevision`.
- Local wearable progress is marked pending until acknowledged and is retained across local storage restore and reconnection.
- Pending wearable progress is retried while the interconnect remains open.
- While the band awaits an ACK, new phone checks may advance the next set without cancelling an active rest timer. A conflicting edit keeps the band's pending local value.
- The Band clears pending progress only when the ACK matches the full workout identity and the exact positive timestamp of its saved snapshot.
- The Band tracks the last applied phone timestamp separately from its own progress clock. Replayed or older phone snapshots cannot rewind the session. A newer phone undo may still reduce the set count.
- A phone echo with the same completed sets preserves the current rest, local adjustments, RIR picker and undo order. The next set is the first unfinished set in plan order.
- Android retries the same payload and timestamp after a timeout. A newer edit can supersede the pending snapshot. A `progress-ack` must match the workout identity and exact positive timestamp. Matching progress from the band can also confirm the phone state.
- A new plan never discards pending work. Active workouts remain protected. A pending plan can take over after a matching ACK ends the wait or a confirmed finish has been durably retained for separate delivery.
- Replayed native messages are idempotent: Android deduplicates envelope IDs in memory and the progress/history layers also deduplicate by progress timestamp and workout identity.

## Offline behavior

- The wearable can continue and complete a cached workout without a phone connection.
- Plan and session state are stored locally on the wearable before local progress is published. The Band serializes writes and retries a failed plan delivery without resetting newly entered sets.
- Local v3 snapshots include optional `planId` and `lastPhoneUpdatedAt` fields. Older v3 snapshots without them still load using the existing workout ID and revision.
- If the wearable is closed while the RIR picker is visible, the existing state schema restores that picker and the current set without discarding the pending entry.
- On reconnection the wearable sends `hello` followed by its latest `progress` snapshot.
- The wearable retries pending snapshots while visible and connected, including previously confirmed finishes awaiting acknowledgement.
- The phone can resend the current `plan` at any time; same-revision delivery is idempotent and acknowledged.
- If a new plan arrives without an explicit replacement instruction during an older active workout, the wearable keeps that newest plan in memory as a pending plan for the current app session. If the app closes before handoff, the phone resends its current plan after the next `hello`.
- A completed old workout received after the phone switched plans can still enter Android history through its recovery metadata.
- Once both sides exchange the current progress and acknowledgement, either client can continue driving the same workout session.
