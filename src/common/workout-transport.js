function create(interconnect, protocol, handlers) {
  handlers = handlers || {}
  var conn = null
  var ready = false
  var active = false
  var observedEvent = false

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
    if (changed && ready && typeof handlers.onReady === 'function') {
      handlers.onReady(source || '')
    }
  }

  function start() {
    active = true
    observedEvent = false
    conn = interconnect.instance()
    conn.onmessage = function(data) {
      if (active && typeof handlers.onMessage === 'function') {
        handlers.onMessage(data && data.data)
      }
    }
    conn.onopen = function() {
      observedEvent = true
      setReady(true, 'open')
    }
    conn.onclose = function() {
      observedEvent = true
      setReady(false, 'close')
    }
    conn.onerror = function(data) {
      observedEvent = true
      setReady(false, 'error')
      console.log('Vela interconnect error: ' + (data && data.code))
    }

    conn.getReadyState({
      success: function(data) {
        if (!observedEvent) {
          setReady(!!data && data.status === 1, 'ready-state')
        }
      },
      fail: function(data, code) {
        if (!observedEvent) {
          setReady(false, 'ready-state-fail')
          console.log('Vela interconnect state failed: ' + code)
        }
      }
    })
  }

  function stop() {
    active = false
    ready = false
    conn = null
  }

  function send(type, payload) {
    if (!ready || !conn) {
      return false
    }
    conn.send({
      data: protocol.envelope(type, payload),
      fail: function(data, code) {
        console.log('Vela interconnect send failed: ' + code)
      }
    })
    return true
  }

  function isReady() {
    return ready
  }

  return {
    start: start,
    stop: stop,
    send: send,
    isReady: isReady
  }
}

export default {
  create: create
}
