/**
 * PluginManager — registers optional features against the EventBus.
 *
 * A plugin never imports the core; it receives the bus and wires itself onto
 * topics. Deleting a plugin from the registration list fully removes its
 * feature, which is the property that keeps the core small.
 *
 * @typedef {import('../types').Plugin} Plugin
 */

class PluginManager {
  /** @param {import('./eventBus').EventBus} eventBus Bus handed to every plugin. */
  constructor(eventBus) {
    this._eventBus = eventBus;
    /** @type {Map<string, Plugin>} */
    this._plugins = new Map();
  }

  /**
   * Register and initialise a plugin. Unnamed or duplicate plugins are ignored,
   * making registration idempotent under React StrictMode double-mounts.
   *
   * @param {Plugin} plugin
   * @returns {boolean} `true` if the plugin was newly registered.
   */
  register(plugin) {
    if (!plugin?.name || this._plugins.has(plugin.name)) return false;

    this._plugins.set(plugin.name, plugin);
    plugin.init(this._eventBus);
    return true;
  }

  /**
   * Tear down and remove a single plugin.
   *
   * @param {string} pluginName
   * @returns {boolean} `true` if a plugin was removed.
   */
  unregister(pluginName) {
    const plugin = this._plugins.get(pluginName);
    if (!plugin) return false;

    plugin.destroy(this._eventBus);
    this._plugins.delete(pluginName);
    return true;
  }

  /**
   * Register several plugins in order.
   * @param {Plugin[]} plugins
   * @returns {void}
   */
  registerAll(plugins) {
    for (const plugin of plugins) this.register(plugin);
  }

  /**
   * Tear down every registered plugin. Safe to call twice.
   * @returns {void}
   */
  unregisterAll() {
    for (const name of [...this._plugins.keys()]) this.unregister(name);
  }
}

export default PluginManager;
