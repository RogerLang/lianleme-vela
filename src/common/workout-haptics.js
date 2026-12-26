// Vela 4 can abort in native code on the first vibration. Never probe by vibrating.
function isBand9Pro(info) {
  if (!info || Number(info.screenWidth) !== 336 || Number(info.screenHeight) !== 480) {
    return false
  }
  var model = String(info.model || '').toLowerCase()
  var product = String(info.product || '').toLowerCase()
  if (/emulator|simulator|qemu/.test(model + ' ' + product)) {
    return false
  }
  return knownBand(model) || knownBand(product)
}

function knownBand(value) {
  return value === 'm2401b1' || value === 'miwear.watch.n67cn' || value === 'n67cn' ||
    value === 'xiaomi smart band 9 pro' || value === 'xiaomi band 9 pro' || value === '小米手环9 pro'
}

function create(device, vibrator) {
  var state = 'pending'

  function disable() {
    state = 'disabled'
  }

  function identify(info) {
    if (state !== 'pending') {
      return
    }
    state = isBand9Pro(info) ? 'enabled' : 'disabled'
  }

  // Do not delay workout restore or replay feedback requested before identification.
  try {
    if (device && typeof device.getInfo === 'function' && vibrator && typeof vibrator.vibrate === 'function') {
      device.getInfo({ success: identify, fail: disable })
    } else {
      disable()
    }
  } catch (error) {
    disable()
  }

  function pulse(mode) {
    if (state !== 'enabled' || (mode !== 'short' && mode !== 'long')) {
      return
    }
    try {
      vibrator.vibrate({ mode: mode })
    } catch (error) {
      disable()
    }
  }

  return { pulse: pulse, stop: disable }
}

export default {
  create: create
}
