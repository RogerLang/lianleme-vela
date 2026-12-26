function create(interconnect, protocol, handlers) {
  handlers = handlers || {}
  var conn = null
  var ready = false
  var active = false
  var generation = 0

  function setReady(nextReady, source) {
    if (!active) {
      return
    }
    nextReady = !!nextReady
    var changed = ready !== nextReady
    ready = nextReady
    if (changed && typeof handlers.onConnectionChange === 'function') {
      handlers.onConnectionChange(ready, source || '')
    }
    if (changed && ready && source !== 'message' && typeof handlers.onReady === 'function') {
      handlers.onReady(source || '')
    }
  }

  function start() {
    active = true
    conn = interconnect.instance()
    conn.onmessage = function(data) {
      if (!active) {
        return
      }
      var raw = data && data.data
      // An actual workout frame can beat onopen or follow a stale close.
      // Restore the reply path first, without starting another hello/plan loop.
      if (raw && protocol.decode && protocol.decode(raw)) {
        generation++
        setReady(true, 'message')
      }
      if (typeof handlers.onMessage === 'function') {
        handlers.onMessage(raw)
      }
    }
    conn.onopen = function() {
      generation++
      setReady(true, 'open')
    }
    conn.onclose = function() {
      generation++
      setReady(false, 'close')
    }
    conn.onerror = function(data) {
      generation++
      setReady(false, 'error')
      console.log('Vela interconnect error: ' + (data && data.code))
    }

    refresh()
  }

  function refresh() {
    if (!active || !conn || ready) {
      return
    }
    var request = ++generation
    try {
      conn.getReadyState({
        success: function(data) {
          if (request === generation) {
            setReady(!!data && data.status === 1, 'ready-state')
          }
        },
        fail: function(data, code) {
          if (active && request === generation) {
            console.log('Vela interconnect state failed: ' + code)
          }
        }
      })
    } catch (error) {
      console.log('Vela interconnect state unavailable')
    }
  }

  function stop() {
    active = false
    generation++
    ready = false
    conn = null
  }

  function send(type, payload, onResult) {
    if (!active || !ready || !conn) {
      if (active && onResult) {
        onResult(false, 1006)
      }
      return false
    }
    var completed = false
    var failed = false
    function finish(ok, code) {
      if (!active || completed) {
        return
      }
      completed = true
      failed = !ok
      if (onResult) {
        onResult(ok, code)
      }
    }
    try {
      conn.send({
        data: protocol.envelope(type, payload),
        success: function() { finish(true, 0) },
        fail: function(data, code) { finish(false, Number(code) || Number(data && data.code) || 1000) }
      })
    } catch (error) {
      finish(false, 1000)
    }
    return !failed
  }

  function isReady() {
    return ready
  }

  return {
    start: start,
    stop: stop,
    refresh: refresh,
    send: send,
    isReady: isReady
  }
}

export default {
  create: create
}
