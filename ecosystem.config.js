// Auto-generated PM2 Ecosystem Config for youplix-main
// Strict isolation: individual logs, memory limits, and cwd.
const path = require('path');

module.exports = {
  apps: [{
    name: "youplix-main",
    script: "./bot.js",
    cwd: __dirname,
    max_memory_restart: "3G",
    node_args: "--max-old-space-size=3072",
    error_file: path.join(__dirname, "logs", "youplix-main-error.log"),
    out_file: path.join(__dirname, "logs", "youplix-main.log"),
    merge_logs: true,
    autorestart: true,
    max_restarts: 10,
    restart_delay: 4000,
    watch: false,
    env: {
      NODE_ENV: "production",
      YOUPLIX_BOT_NAME: "youplix-main",
      YOUPLIX_INSTANCE_DIR: __dirname,
      YOUPLIX_IS_MAIN: "true",
      YOUPLIX_IS_CLIENT: "false"
    }
  }]
};
