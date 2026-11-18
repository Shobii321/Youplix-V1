/**
 * Youplix V1 - Premium Black & Gold Multi-Page Menu System
 * Main entry point for menu rendering, configuration, and navigation.
 */

const menuConfig = require('./menuConfig');
const menuRenderer = require('./menuRenderer');
const menuNavigation = require('./menuNavigation');

module.exports = {
    ...menuConfig,
    ...menuRenderer,
    ...menuNavigation,
    MENU_CONFIG: menuConfig,
    menuConfig,
    menuRenderer,
    menuNavigation
};
