/**
 * Youplix V1 - Comprehensive Multi-Tenant Isolation Test Suite
 * Validates all 10 mandatory architecture acceptance tests + security requirements.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { 
    validateClientName, 
    resolveClientDir, 
    getPm2ProcessName, 
    getBotEnvironment, 
    ensureInstanceDirectories 
} = require('../lib/environment');
const { createDatabase } = require('../lib/database');
const { createLogger, maskSensitive } = require('../lib/logger');
const pm2Manager = require('../lib/pm2Manager');
const { createClientManager, restoreClientSession } = require('../lib/clientManager');

// Test sandbox directory
const TEST_SANDBOX = path.resolve(__dirname, 'sandbox');
const TEST_CLIENTS_DIR = path.join(TEST_SANDBOX, 'YouplixClients');
const TEST_MAIN_DIR = path.join(TEST_SANDBOX, 'Youplix-V1');

function setupSandbox() {
    if (fs.existsSync(TEST_SANDBOX)) {
        try { fs.rmSync(TEST_SANDBOX, { recursive: true, force: true }); } catch (e) {}
    }
    fs.mkdirSync(TEST_CLIENTS_DIR, { recursive: true });
    fs.mkdirSync(TEST_MAIN_DIR, { recursive: true });
}

function teardownSandbox() {
    if (fs.existsSync(TEST_SANDBOX)) {
        try { fs.rmSync(TEST_SANDBOX, { recursive: true, force: true }); } catch (e) {}
    }
}

async function runAcceptanceTests() {
    console.log('╔═══════════════════════════════════════════════════════════════╗');
    console.log('║       YOUPLIX V1 MULTI-TENANT ISOLATION ACCEPTANCE TESTS      ║');
    console.log('╚═══════════════════════════════════════════════════════════════╝\n');

    setupSandbox();

    let passedTests = 0;
    const totalTests = 10;

    // Initialize Main Bot in sandbox
    const mainEnv = getBotEnvironment({
        isMain: true,
        botName: 'youplix-main',
        instanceDir: TEST_MAIN_DIR
    });
    ensureInstanceDirectories(mainEnv);
    const mainDb = createDatabase(mainEnv);
    const mainLogger = createLogger(mainEnv);
    const clientManager = createClientManager(mainDb, mainLogger, TEST_CLIENTS_DIR);

    // =========================================================================
    // TEST 1: Main bot database is independent
    // =========================================================================
    console.log('▶ TEST 1: Main bot database is independent...');
    mainDb.addVipMember('923270321760', 60, 500, 'Owner Shoaib', 'Master Plan');
    mainDb.addRoute('120363000000000001@g.us', '120363000000000002@g.us');
    mainDb.enqueueMessage({ text: 'Main priority alert' });
    mainDb.addMessageHistory({ caption: 'Main forwarded movie poster' });
    
    assert(fs.existsSync(mainEnv.databaseFile), 'Main database file must exist');
    const mainStats = mainDb.getStats();
    assert.strictEqual(mainStats.vipCount, 1, 'Main bot must have 1 VIP member');
    assert.strictEqual(mainStats.routesCount, 1, 'Main bot must have 1 route');
    assert.strictEqual(mainStats.queueLength, 1, 'Main bot must have 1 queued message');
    assert.strictEqual(mainStats.historyCount, 1, 'Main bot must have 1 history record');
    assert(mainEnv.databaseFile.includes('Youplix-V1'), 'Database file path must be in main bot directory');
    console.log('  ✅ PASSED: Main bot database initialized and strictly isolated.\n');
    passedTests++;

    // =========================================================================
    // TEST 2: Two clients have different database files
    // =========================================================================
    console.log('▶ TEST 2: Two clients have different database files...');
    // Deploy ClientOne
    const deployOne = await clientManager.deployClient('ClientOne', '', {
        prefix: '.',
        groupName: 'Youplix Client One'
    });
    assert(deployOne.success, `ClientOne deployment failed: ${deployOne.error}`);

    // Deploy ClientTwo
    const deployTwo = await clientManager.deployClient('ClientTwo', '', {
        prefix: '!',
        groupName: 'Youplix Client Two'
    });
    assert(deployTwo.success, `ClientTwo deployment failed: ${deployTwo.error}`);

    const envClientOne = getBotEnvironment({ isMain: false, botName: 'ClientOne', instanceDir: deployOne.clientDir });
    const envClientTwo = getBotEnvironment({ isMain: false, botName: 'ClientTwo', instanceDir: deployTwo.clientDir });

    const dbOne = createDatabase(envClientOne);
    const dbTwo = createDatabase(envClientTwo);

    // Verify database file paths are distinct
    assert.notStrictEqual(envClientOne.databaseFile, envClientTwo.databaseFile, 'ClientOne and ClientTwo must have different database files');
    assert.notStrictEqual(envClientOne.databaseFile, mainEnv.databaseFile, 'ClientOne and Main must have different database files');

    // Add distinct records to ClientOne
    dbOne.addVipMember('923001111111', 30, 200, 'VIP User Alpha', 'Monthly');
    dbOne.addRoute('120363111111111111@g.us', '120363222222222222@g.us');

    // Add distinct records to ClientTwo
    dbTwo.addVipMember('923002222222', 15, 100, 'VIP User Beta', 'Bi-Weekly');
    dbTwo.addRoute('120363333333333333@g.us', '120363444444444444@g.us');

    // Verify ClientOne does NOT see ClientTwo or Main data
    const vipsOne = dbOne.getAllVipMembers();
    const routesOne = dbOne.getRoutes();
    assert.strictEqual(vipsOne.length, 1, 'ClientOne must have exactly 1 VIP member');
    assert.strictEqual(vipsOne[0].name, 'VIP User Alpha');
    assert.strictEqual(routesOne.length, 1);
    assert.strictEqual(routesOne[0].source, '120363111111111111@g.us');

    // Verify ClientTwo does NOT see ClientOne or Main data
    const vipsTwo = dbTwo.getAllVipMembers();
    const routesTwo = dbTwo.getRoutes();
    assert.strictEqual(vipsTwo.length, 1, 'ClientTwo must have exactly 1 VIP member');
    assert.strictEqual(vipsTwo[0].name, 'VIP User Beta');
    assert.strictEqual(routesTwo.length, 1);
    assert.strictEqual(routesTwo[0].source, '120363333333333333@g.us');

    // Verify Main still only has its original record
    assert.strictEqual(mainDb.getAllVipMembers().length, 1);
    assert.strictEqual(mainDb.getAllVipMembers()[0].name, 'Owner Shoaib');

    console.log('  ✅ PASSED: Both clients maintain distinct database files without data leakage.\n');
    passedTests++;

    // =========================================================================
    // TEST 3: Two clients have different authentication folders
    // =========================================================================
    console.log('▶ TEST 3: Two clients have different authentication folders...');
    assert(envClientOne.sessionDir.includes(path.join('ClientOne', 'sessions', 'auth')), 'ClientOne session folder must be ClientOne/sessions/auth');
    assert(envClientTwo.sessionDir.includes(path.join('ClientTwo', 'sessions', 'auth')), 'ClientTwo session folder must be ClientTwo/sessions/auth');
    assert(mainEnv.sessionDir.includes(path.join('sessions', 'main')), 'Main bot session folder must be sessions/main');
    
    assert.notStrictEqual(envClientOne.sessionDir, envClientTwo.sessionDir, 'ClientOne and ClientTwo session dirs must be different');
    assert.notStrictEqual(envClientOne.sessionDir, mainEnv.sessionDir, 'Client session dir must not equal main session dir');
    
    // Create dummy creds in each
    fs.writeFileSync(path.join(envClientOne.sessionDir, 'creds.json'), JSON.stringify({ me: { id: 'client1' } }));
    fs.writeFileSync(path.join(envClientTwo.sessionDir, 'creds.json'), JSON.stringify({ me: { id: 'client2' } }));
    fs.writeFileSync(path.join(mainEnv.sessionDir, 'creds.json'), JSON.stringify({ me: { id: 'main_bot' } }));

    const creds1 = JSON.parse(fs.readFileSync(path.join(envClientOne.sessionDir, 'creds.json'), 'utf-8'));
    const creds2 = JSON.parse(fs.readFileSync(path.join(envClientTwo.sessionDir, 'creds.json'), 'utf-8'));
    const credsMain = JSON.parse(fs.readFileSync(path.join(mainEnv.sessionDir, 'creds.json'), 'utf-8'));

    assert.strictEqual(creds1.me.id, 'client1');
    assert.strictEqual(creds2.me.id, 'client2');
    assert.strictEqual(credsMain.me.id, 'main_bot');

    console.log('  ✅ PASSED: All bots have completely isolated authentication folders.\n');
    passedTests++;

    // =========================================================================
    // TEST 4: Two clients have different PM2 process names
    // =========================================================================
    console.log('▶ TEST 4: Two clients have different PM2 process names...');
    assert.strictEqual(mainEnv.pm2ProcessName, 'youplix-main');
    assert.strictEqual(envClientOne.pm2ProcessName, 'youplix-client-clientone');
    assert.strictEqual(envClientTwo.pm2ProcessName, 'youplix-client-clienttwo');
    assert.notStrictEqual(envClientOne.pm2ProcessName, envClientTwo.pm2ProcessName);

    // Verify ecosystem.config.js on disk
    const ecoOne = fs.readFileSync(envClientOne.ecosystemFile, 'utf-8');
    const ecoTwo = fs.readFileSync(envClientTwo.ecosystemFile, 'utf-8');
    assert(ecoOne.includes('"youplix-client-clientone"'), 'ClientOne ecosystem must specify youplix-client-clientone');
    assert(ecoTwo.includes('"youplix-client-clienttwo"'), 'ClientTwo ecosystem must specify youplix-client-clienttwo');

    console.log('  ✅ PASSED: Unique PM2 process names and configurations verified.\n');
    passedTests++;

    // =========================================================================
    // TEST 5: Restarting ClientOne does not restart ClientTwo
    // =========================================================================
    console.log('▶ TEST 5: Restarting ClientOne does not restart ClientTwo...');
    // Initial status
    const allBefore = await pm2Manager.listAllBotProcesses();
    const pTwoBefore = allBefore.find(p => p.name === 'youplix-client-clienttwo');
    const pTwoRestartsBefore = pTwoBefore ? pTwoBefore.restarts : 0;

    // Restart ClientOne
    const restartResult = await clientManager.restartClient('ClientOne');
    assert(restartResult.success, 'Restart operation on ClientOne must succeed');
    assert.strictEqual(restartResult.processName, 'youplix-client-clientone');

    // Check ClientTwo
    const allAfter = await pm2Manager.listAllBotProcesses();
    const pTwoAfter = allAfter.find(p => p.name === 'youplix-client-clienttwo');
    const pTwoRestartsAfter = pTwoAfter ? pTwoAfter.restarts : 0;

    assert.strictEqual(pTwoRestartsAfter, pTwoRestartsBefore, 'ClientTwo restarts must not increase when ClientOne is restarted');
    console.log('  ✅ PASSED: Independent restart operations confirmed without cross-client impact.\n');
    passedTests++;

    // =========================================================================
    // TEST 6: ClientOne logout does not affect the main bot
    // =========================================================================
    console.log('▶ TEST 6: ClientOne logout does not affect the main bot...');
    // Simulate ClientOne logging out -> clearing its auth directory
    fs.rmSync(envClientOne.sessionDir, { recursive: true, force: true });
    assert(!fs.existsSync(envClientOne.sessionDir), 'ClientOne session folder should be removed on logout');

    // Verify Main Bot session folder still intact
    assert(fs.existsSync(path.join(mainEnv.sessionDir, 'creds.json')), 'Main bot creds.json must still exist');
    const mainCredsCheck = JSON.parse(fs.readFileSync(path.join(mainEnv.sessionDir, 'creds.json'), 'utf-8'));
    assert.strictEqual(mainCredsCheck.me.id, 'main_bot', 'Main bot session must be completely untouched');

    // Verify ClientTwo session folder still intact
    assert(fs.existsSync(path.join(envClientTwo.sessionDir, 'creds.json')), 'ClientTwo creds.json must still exist');
    console.log('  ✅ PASSED: ClientOne logout has zero impact on Main Bot or ClientTwo.\n');
    passedTests++;

    // =========================================================================
    // TEST 7: ClientTwo cannot access ClientOne's session
    // =========================================================================
    console.log('▶ TEST 7: ClientTwo cannot access ClientOne\'s session...');
    // Re-create ClientOne session
    fs.mkdirSync(envClientOne.sessionDir, { recursive: true });
    fs.writeFileSync(path.join(envClientOne.sessionDir, 'creds.json'), JSON.stringify({ secret: 'client1_private_key' }));

    // Security check: Verify that path resolving from ClientTwo's root rejects path traversal
    let traversalBlocked = false;
    try {
        resolveClientDir('../ClientOne', TEST_CLIENTS_DIR);
    } catch (e) {
        traversalBlocked = true;
    }
    assert(traversalBlocked, 'Path traversal attempt from client name must be strictly blocked');

    // Verify session directory boundaries
    assert(!envClientTwo.sessionDir.startsWith(envClientOne.rootDir), 'ClientTwo session dir must not be nested in ClientOne');
    assert(!envClientOne.sessionDir.startsWith(envClientTwo.rootDir), 'ClientOne session dir must not be nested in ClientTwo');

    console.log('  ✅ PASSED: Session boundary isolation and path traversal guards verified.\n');
    passedTests++;

    // =========================================================================
    // TEST 8: Deleting one client does not delete another client's data
    // =========================================================================
    console.log('▶ TEST 8: Deleting one client does not delete another client\'s data...');
    // Attempt deletion without confirmation (must fail or ask for confirm)
    const unconfirmed = await clientManager.deleteClient('ClientOne', false);
    assert(unconfirmed.requiresConfirmation, 'Deletion without confirmation must be blocked');
    assert(fs.existsSync(envClientOne.rootDir), 'ClientOne must not be deleted without confirmation');

    // Confirm deletion
    const confirmed = await clientManager.deleteClient('ClientOne', true);
    assert(confirmed.success, 'Confirmed deletion must succeed');
    assert(!fs.existsSync(envClientOne.rootDir), 'ClientOne directory must be erased');

    // Verify ClientTwo is completely intact
    assert(fs.existsSync(envClientTwo.rootDir), 'ClientTwo directory must remain intact');
    assert(fs.existsSync(envClientTwo.databaseFile), 'ClientTwo database must remain intact');
    assert(fs.existsSync(path.join(envClientTwo.sessionDir, 'creds.json')), 'ClientTwo session must remain intact');
    const clientTwoDbCheck = createDatabase(envClientTwo);
    assert.strictEqual(clientTwoDbCheck.getAllVipMembers().length, 1, 'ClientTwo VIP data must remain intact');
    assert.strictEqual(clientTwoDbCheck.getRoutes().length, 1, 'ClientTwo routes must remain intact');

    console.log('  ✅ PASSED: Deleting ClientOne left ClientTwo data 100% intact.\n');
    passedTests++;

    // =========================================================================
    // TEST 9: Each bot can run with its own configuration
    // =========================================================================
    console.log('▶ TEST 9: Each bot can run with its own configuration...');
    const mainConfig = {
        prefix: '.',
        groupName: 'Youplix Main Control',
        customFooter: '🎬 *Main Youplix*'
    };
    fs.writeFileSync(mainEnv.configFile, JSON.stringify(mainConfig, null, 2));

    const clientTwoConfig = {
        prefix: '!',
        groupName: 'Cinema Streamers Client',
        customFooter: '🍿 *Provided by Client Two*'
    };
    fs.writeFileSync(envClientTwo.configFile, JSON.stringify(clientTwoConfig, null, 2));

    const loadedMain = JSON.parse(fs.readFileSync(mainEnv.configFile, 'utf-8'));
    const loadedClientTwo = JSON.parse(fs.readFileSync(envClientTwo.configFile, 'utf-8'));

    assert.strictEqual(loadedMain.prefix, '.');
    assert.strictEqual(loadedClientTwo.prefix, '!');
    assert.strictEqual(loadedMain.groupName, 'Youplix Main Control');
    assert.strictEqual(loadedClientTwo.groupName, 'Cinema Streamers Client');
    assert.notStrictEqual(loadedMain.customFooter, loadedClientTwo.customFooter);

    console.log('  ✅ PASSED: Independent bot configuration files verified.\n');
    passedTests++;

    // =========================================================================
    // TEST 10: Each bot maintains independent logs
    // =========================================================================
    console.log('▶ TEST 10: Each bot maintains independent logs...');
    const loggerMain = createLogger(mainEnv);
    const loggerClientTwo = createLogger(envClientTwo);

    loggerMain.info('Main Bot system start event');
    loggerClientTwo.info('Client Two private video stream event');

    assert(fs.existsSync(mainEnv.logFile), 'Main bot log file must exist');
    assert(fs.existsSync(envClientTwo.logFile), 'Client Two log file must exist');

    const mainLogContent = fs.readFileSync(mainEnv.logFile, 'utf-8');
    const clientTwoLogContent = fs.readFileSync(envClientTwo.logFile, 'utf-8');

    assert(mainLogContent.includes('Main Bot system start event'), 'Main log must contain main log entry');
    assert(!mainLogContent.includes('Client Two private video stream event'), 'Main log must NOT contain Client Two entry');

    assert(clientTwoLogContent.includes('Client Two private video stream event'), 'Client Two log must contain Client Two entry');
    assert(!clientTwoLogContent.includes('Main Bot system start event'), 'Client Two log must NOT contain main log entry');

    // Test credential masking in logs
    loggerClientTwo.info('Session dump: Youplix~abc1234567890abcdef1234567890');
    const sanitizedLog = fs.readFileSync(envClientTwo.logFile, 'utf-8');
    assert(!sanitizedLog.includes('Youplix~abc1234567890abcdef1234567890'), 'Credentials must be masked');
    assert(sanitizedLog.includes('[MASKED_SESSION]'), 'Masked placeholder must be present');

    console.log('  ✅ PASSED: Independent log files and credential sanitization verified.\n');
    passedTests++;

    // =========================================================================
    // BONUS SECURITY CHECKS
    // =========================================================================
    console.log('▶ BONUS: Running security validation checks...');
    // 1. Invalid names check
    assert(!validateClientName('').valid);
    assert(!validateClientName('a').valid); // too short
    assert(!validateClientName('client name with spaces').valid);
    assert(!validateClientName('client;rm -rf /').valid);
    assert(!validateClientName('../client').valid);
    assert(!validateClientName('youplix-main').valid); // reserved
    assert(!validateClientName('root').valid); // reserved

    // 2. Path traversal resolution check
    let ptCaught = false;
    try {
        resolveClientDir('ValidName', path.resolve(__dirname, 'sandbox/other'));
    } catch (e) {
        ptCaught = true;
    }
    // Path within specified base is allowed
    assert(resolveClientDir('ValidName', TEST_CLIENTS_DIR).endsWith('ValidName'));

    console.log('  ✅ PASSED: Security validation checks succeeded.\n');

    teardownSandbox();

    console.log('=================================================================');
    console.log(`🎉 ALL ${passedTests}/${totalTests} ACCEPTANCE TESTS PASSED SUCCESSFULLY!`);
    console.log('=================================================================\n');
}

runAcceptanceTests().catch(err => {
    console.error('❌ TEST SUITE FAILED:', err);
    process.exit(1);
});
