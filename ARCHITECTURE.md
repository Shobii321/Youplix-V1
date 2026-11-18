# YOUPLIX V1 - MULTI-TENANT ISOLATION ARCHITECTURE SPECIFICATION

## 1. Overview & Architectural Principles

Youplix V1 implements strict **Multi-Tenant Isolation** across five foundational layers:
1. **Filesystem Isolation**: Every bot resides in an independent directory tree.
2. **Database Isolation**: Dedicated JSON databases per bot (`database/data.json`) with independent backup rotations.
3. **Session Isolation**: Independent Baileys WhatsApp sockets and credentials (`sessions/main` vs `sessions/auth`).
4. **Configuration & Environment Isolation**: Individual `.env` and `config.json` per instance.
5. **Process Isolation**: Dedicated PM2 process per bot with individual memory limits, independent restarts, and separate log streams.

```
                              [MAIN OWNER BOT]
                           Process: youplix-main
                          Dir: /root/Youplix-V1/
                     ├── sessions/main/ (Auth Socket)
                     ├── database/data.json (Main DB)
                     └── Central Controller (.allbots, .deployclient)
                                     │
           ┌─────────────────────────┴─────────────────────────┐
           ▼                                                   ▼
   [CLIENT BOT: ClientOne]                             [CLIENT BOT: ClientTwo]
Process: youplix-client-clientone                   Process: youplix-client-clienttwo
Dir: /root/YouplixClients/ClientOne                 Dir: /root/YouplixClients/ClientTwo
├── sessions/auth/                                  ├── sessions/auth/
├── database/data.json                              ├── database/data.json
└── logs/clientone.log                              └── logs/clienttwo.log
```

---

## 2. Directory Structure

### Main Owner Bot (`/root/Youplix-V1/` or configured `YOUPLIX_MAIN_DIR`)
```
/root/Youplix-V1/
├── bot.js                  # Main bot runtime & central control center
├── config.json             # Main configuration file
├── .env                    # Main environment variables
├── ecosystem.config.js     # PM2 configuration for youplix-main
├── package.json
├── database/
│   ├── data.json           # Main isolated JSON database
│   └── backups/            # Timestamped backups for main bot
├── sessions/
│   └── main/               # Baileys WhatsApp credentials for Main bot
├── downloads/
│   ├── temp/               # Temporary media downloads
│   └── stream_cache/       # Video streaming cache
├── logs/
│   ├── youplix-main.log    # stdout logs
│   └── youplix-main-error.log # stderr logs
└── lib/
    ├── environment.js      # Multi-tenant path & boundary manager
    ├── database.js         # Isolated database driver & backup engine
    ├── pm2Manager.js       # Secure PM2 lifecycle manager
    ├── clientManager.js    # Central client deployment & management engine
    ├── logger.js           # Isolated logger with credential masking
    ├── vip.js              # VIP management scoped to active instance DB
    ├── forwarder.js        # Direct forwarder
    ├── cleaner.js          # Poster & caption sanitizer
    ├── downloader.js       # Media downloader scoped to instance temp
    ├── streamer.js         # Streaming engine
    ├── ai.js               # Gemini AI assistant
    └── tmdb.js             # Movie metadata
```

### Client Bots (`/root/YouplixClients/<ClientName>/` or `YOUPLIX_CLIENTS_DIR`)
```
/root/YouplixClients/
├── ClientOne/
│   ├── bot.js              # Independent client runtime
│   ├── config.json         # Independent client configuration
│   ├── .env                # Independent environment (PORT, instance dir)
│   ├── ecosystem.config.js # PM2 config (name: youplix-client-clientone)
│   ├── database/
│   │   ├── data.json       # Independent database (VIPs, routes, queue)
│   │   └── backups/        # Independent backups for ClientOne
│   ├── sessions/
│   │   └── auth/           # Independent Baileys WhatsApp credentials
│   ├── downloads/
│   │   └── temp/           # Independent temporary downloads
│   └── logs/
│       ├── youplix-client-clientone.log
│       └── youplix-client-clientone-error.log
│
└── ClientTwo/
    ├── bot.js
    ├── config.json
    ├── .env
    ├── ecosystem.config.js # PM2 config (name: youplix-client-clienttwo)
    ├── database/
    │   ├── data.json
    │   └── backups/
    ├── sessions/
    │   └── auth/
    ├── downloads/
    │   └── temp/
    └── logs/
        ├── youplix-client-clienttwo.log
        └── youplix-client-clienttwo-error.log
```

---

## 3. Database Isolation Specification

- **Zero Data Leakage**: Main bot and each client have their own `database/data.json`.
- **Atomic Operations**: All writes execute via atomic write (`.tmp` file followed by atomic rename) to eliminate corruption risks.
- **Separate Backups**: Automated rolling backups (`backup-<timestamp>-<reason>.json`) stored in each bot's dedicated `database/backups/` directory (retaining up to 20 snapshots per bot).
- **Independent Tables**:
  - `vipMembers`: VIPs added to ClientOne never exist in ClientTwo or Main.
  - `routes`: Forwarding source/target mappings are 100% private per bot.
  - `messageQueue` & `messageHistory`: Ingestion and forwarding history are private.
  - `moviesLibrary`: Movie archives are maintained locally per bot.

---

## 4. WhatsApp Session Isolation Specification

- **Main Bot**: Authenticates via `sessions/main/`.
- **Client Bots**: Authenticate via `sessions/auth/` within each client's directory.
- **Independent Baileys Sockets**: Each bot runs its own socket instance with separate event loops, pre-keys, and socket keep-alives.
- **Independent Disconnection & Logout**:
  - When ClientOne logs out or is disconnected (e.g. WhatsApp status 401), only `ClientOne/sessions/auth/` is reset.
  - Main Bot and ClientTwo remain connected without interruption.
- **Independent Pairing & QR**:
  - Each bot can request pairing codes (`sock.requestPairingCode`) or QR codes independently.

---

## 5. PM2 Process Isolation Specification

- **Main Bot**: `youplix-main` (Memory Limit: 1GB, autorestart: true).
- **Client Bots**: `youplix-client-<client_name>` (Memory Limit: 500MB, autorestart: true).
- **No Cross-Restart**: Restarting `ClientOne` executes `pm2 restart youplix-client-clientone` which leaves `youplix-main` and `youplix-client-clienttwo` running untouched.
- **No Shared Logs**: PM2 streams stdout and stderr to the bot's own `logs/` directory.

---

## 6. Central Management Commands (Main Bot Only)

Central management commands are restricted to the owner on the Main Bot:

| Command | Arguments | Description |
| :--- | :--- | :--- |
| `.allbots` | None | Displays network status of Main Bot and all deployed client bots (PID, Memory, Uptime, VIP count, routes count, DB size). |
| `.deployclient` | `<bot_name> <session_id>` | Deploys an isolated client bot environment, restores session credentials, and launches its PM2 process. |
| `.restartbot` | `<bot_name>` | Restarts only the specified bot process in PM2. |
| `.stopbot` | `<bot_name>` | Stops only the specified bot process in PM2. |
| `.delbot` | `<bot_name> confirm` | Safely stops PM2 process, deletes process registration, and deletes client folder after explicit owner confirmation. |
| `.botinfo` | `<bot_name>` | Inspects process health, database stats, and last 10 lines of sanitized logs for a specific bot. |

---

## 7. Security Enforcement Architecture

1. **Client Name Validation**:
   - Must match `/^[a-zA-Z0-9_-]{2,32}$/`.
   - Prohibits spaces, punctuation, null bytes, and path separator characters.
   - Rejects reserved system names (`main`, `root`, `admin`, `youplix-main`).
2. **Strict Boundary Enforcement & Path Traversal Prevention**:
   - Uses `resolveClientDir()`. Ensures `resolvedPath.startsWith(clientsBaseDir + path.sep)`.
   - Reject attempts referencing `..`, `/`, or absolute paths.
3. **No Arbitrary Shell Command Execution**:
   - Uses `execFile` with direct arguments array. Never interpolates user input into shell strings.
4. **Credential Masking**:
   - Automatically sanitizes session strings (`Youplix~...`), authentication keys, and API tokens in all log files and `.botinfo` outputs.
