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

  function writeNext() {
    var item = writes[0]
    function finish(saved) {
      try {
        if (typeof item.onSaved === 'function') {
          item.onSaved(saved)
        }
      } finally {
        writes.shift()
        if (writes.length) {
          writeNext()
        }
      }
    }
    // A failed plan must not orphan its state or overwrite the previous workout.
    if (item.key === stateKey && !planSaved) {
      finish(false)
      return
    }
    storage.set({
      key: item.key,
      value: item.value,
      success: function() {
        finish(true)
      },
      fail: function(data, code) {
        console.log('Vela workout save failed: ' + code)
        finish(false)
      }
    })
  }

  function enqueue(key, value, onSaved) {
    writes.push({ key: key, value: JSON.stringify(value), onSaved: onSaved })
    if (writes.length === 1) {
      writeNext()
    }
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
    saveState: saveState,
    savePlan: savePlan
  }
}

export default {
  create: create
}
