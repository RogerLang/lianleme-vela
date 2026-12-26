function create(storage, options) {
  options = options || {}
  var planKey = String(options.planKey || '')
  var stateKey = String(options.stateKey || '')

  function loadPlan(defaultPlan, normalizePlan, onDone) {
    storage.get({
      key: planKey,
      default: '',
      success: function(data) {
        var plan = defaultPlan
        if (data) {
          try {
            var parsed = normalizePlan(JSON.parse(data))
            if (parsed) {
              plan = parsed
            }
          } catch (error) {
            console.log('Vela workout plan parse failed: ' + error)
          }
        }
        onDone(plan)
      },
      fail: function(data, code) {
        console.log('Vela workout plan read failed: ' + code)
        onDone(defaultPlan)
      }
    })
  }

  function loadState(onDone) {
    storage.get({
      key: stateKey,
      default: '',
      success: function(data) {
        if (!data) {
          onDone(null)
          return
        }
        var state = null
        try {
          state = JSON.parse(data)
        } catch (error) {
          console.log('Vela workout state parse failed: ' + error)
        }
        onDone(state)
      },
      fail: function(data, code) {
        console.log('Vela workout state read failed: ' + code)
        onDone(null)
      }
    })
  }

  // Serialize at enqueue time. Only one device write may be outstanding.
  var writes = []
  var planSaved = true

  function finishWrite(onSaved, saved) {
    try {
      if (typeof onSaved === 'function') {
        onSaved(saved)
      }
    } finally {
      writes.shift()
      if (writes.length) {
        writes[0]()
      }
    }
  }

  function persist(key, value, onSaved) {
    // A failed plan must not orphan its state or overwrite the previous workout.
    if (key === stateKey && !planSaved) {
      finishWrite(onSaved, false)
      return
    }
    storage.set({
      key: key,
      value: value,
      success: function() {
        finishWrite(onSaved, true)
      },
      fail: function(data, code) {
        console.log('Vela workout save failed: ' + code)
        finishWrite(onSaved, false)
      }
    })
  }

  function queueWrite(write) {
    writes.push(write)
    if (writes.length === 1) {
      write()
    }
  }

  function enqueue(key, value, onSaved) {
    var snapshot = JSON.stringify(value)
    queueWrite(function() { persist(key, snapshot, onSaved) })
  }

  // Use a separate key so a plan write or a restart cannot orphan an unacknowledged finish.
  var completionsKey = 'lianleme.workout.completions.v1'
  var completions = null
  var cursor = 0

  function loadCompletions(onDone) {
    storage.get({
      key: completionsKey,
      default: '',
      success: function(data) {
        try {
          var rows = data ? JSON.parse(data) : []
          if (Array.isArray(rows) && rows.every(function(row) {
            return row && row.workoutId && row.revision && row.status === 'complete' &&
              row.updatedAt > 0 && Array.isArray(row.completedRecords)
          })) {
            completions = rows
          }
        } catch (error) {
          console.log('Vela pending completions parse failed')
        }
        onDone()
      },
      fail: function(data, code) {
        console.log('Vela pending completions read failed: ' + code)
        onDone()
      }
    })
  }

  function sameWorkout(row, plan) {
    return row.workoutId === plan.id && row.revision === plan.revision &&
      String(row.planId || '') === String(plan.planId || '')
  }

  function hasCompletion(plan) {
    return completions && completions.some(function(row) { return sameWorkout(row, plan) })
  }

  function nextCompletion(current) {
    // Rotate retries so one missing ACK cannot starve a later finish.
    for (var i = 0; completions && i < completions.length; i++) {
      cursor = cursor % completions.length
      var row = completions[cursor++]
      if (!sameWorkout(row, current)) {
        return row
      }
    }
    return null
  }

  function sameSnapshot(row, ack) {
    return row.workoutId === ack.workoutId && row.revision === ack.revision &&
      String(row.planId || '') === String(ack.planId || '') && row.updatedAt === Number(ack.updatedAt)
  }

  function updateCompletions(change, onSaved) {
    // Compute from the last successful write, even when a late ACK races the next finish.
    function applyChange() {
      if (!completions) {
        finishWrite(onSaved, false)
        return
      }
      var next = change(completions)
      if (next === completions) {
        finishWrite(onSaved, true)
        return
      }
      persist(completionsKey, JSON.stringify(next), function(saved) {
        if (saved) {
          completions = next
        }
        if (onSaved) {
          onSaved(saved)
        }
      })
    }
    queueWrite(function() {
      if (completions) {
        applyChange()
      } else {
        loadCompletions(applyChange)
      }
    })
  }

  function retainCompletion(progress, onSaved) {
    updateCompletions(function(rows) {
      if (rows.some(function(row) { return sameSnapshot(row, progress) })) {
        return rows
      }
      return rows.concat([progress])
    }, onSaved)
  }

  function acknowledgeCompletion(ack) {
    if (!ack || !(Number(ack.updatedAt) > 0) || !completions || (!completions.length && !writes.length)) {
      return
    }
    updateCompletions(function(rows) {
      var next = rows.filter(function(row) { return !sameSnapshot(row, ack) })
      return next.length === rows.length ? rows : next
    })
  }

  function saveState(state, onSaved) {
    enqueue(stateKey, state, onSaved)
  }

  function savePlan(plan, onSaved) {
    enqueue(planKey, plan, function(saved) {
      planSaved = saved
      if (typeof onSaved === 'function') {
        onSaved(saved)
      }
    })
  }

  return {
    loadPlan: loadPlan,
    loadState: loadState,
    loadCompletions: loadCompletions,
    retainCompletion: retainCompletion,
    nextCompletion: nextCompletion,
    hasCompletion: hasCompletion,
    acknowledgeCompletion: acknowledgeCompletion,
    saveState: saveState,
    savePlan: savePlan
  }
}

export default {
  create: create
}
