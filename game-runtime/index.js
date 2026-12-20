if (typeof process !== 'undefined' && !process.browser && process.platform !== 'browser' && parseInt(process.versions.node.split('.')[0]) < 18) {
  console.error('Your node version is currently', process.versions.node)
  console.error('Please update it to a version >= 22.x.x from https://nodejs.org/')
  process.exit(1)
}

const legacy = require('./lib/loader.js')

// Protocol 778 needs its own login codec, session registries and gameplay plugins.
// Auto-detection and older clients stay on the established 26.3 stack.
module.exports = {
  ...legacy,
  createBot (options = {}) {
    if (!['26.4', '26.4.1'].includes(options.version)) return legacy.createBot(options)
    return require('./lib/pc264/loader.js').createBot(options)
  }
}
