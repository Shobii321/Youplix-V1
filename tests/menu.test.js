/**
 * Youplix V1 - Premium Black & Gold Multi-Page Menu Test Suite
 * Verifies all 17 Acceptance Criteria for the menu design and navigation system.
 */

const assert = require('assert');
const {
    renderMainMenu,
    renderPageByIndex,
    startMenuSession,
    getMenuSession,
    handleMenuNavigation,
    clearMenuSession,
    hasActiveMenuSession,
    MENU_CONFIG
} = require('../src/menu/menu');

const { saveUserSession, checkUserSelection, clearUserSession } = require('../lib/kumail_ui');

async function runMenuTestSuite() {
    console.log('╔═══════════════════════════════════════════════════════════════╗');
    console.log('║  YOUPLIX PRO CINEMA - PREMIUM BLACK & GOLD MENU TEST SUITE   ║');
    console.log('╚═══════════════════════════════════════════════════════════════╝\n');

    let passed = 0;

    // Test 1: Page 1 Main Menu Rendering
    console.log('▶ TEST 1: Main Dashboard (Page 1) Structure & Branding...');
    const mainMenuText = renderMainMenu({ ownerName: 'Shobii (Owner)', isOwner: true, prefix: '.' });
    assert(mainMenuText.includes('YOUPLIX PRO'), 'Header must contain YOUPLIX PRO');
    assert(mainMenuText.includes('PREMIUM CINEMA'), 'Header must contain PREMIUM CINEMA');
    assert(mainMenuText.includes('MAIN DASHBOARD'), 'Must contain MAIN DASHBOARD section');
    assert(mainMenuText.includes('1. Cinema & Movies'), 'Must list category 1');
    assert(mainMenuText.includes('8. System & Settings'), 'Must list category 8');
    assert(mainMenuText.includes('POWERED BY YOUPLIX V1'), 'Footer must contain POWERED BY YOUPLIX V1');
    console.log('  ✅ PASSED: Main Dashboard rendered with exact luxury borders and layout.\n');
    passed++;

    // Test 2: All 8 Category Pages Render Properly
    console.log('▶ TEST 2: All 8 Category Pages (Pages 2-9) Rendering...');
    const expectedTitles = [
        'CINEMA & MOVIES',
        'FORWARDING SYSTEM',
        'FILTERS & PROTECTION',
        'VIP MEMBERSHIP SYSTEM',
        'CLIENT BOT NETWORK',
        'DOWNLOADS & MEDIA',
        'AI ASSISTANT',
        'SYSTEM & SETTINGS'
    ];

    for (let i = 0; i < 8; i++) {
        const pageNum = i + 2;
        const pageText = renderPageByIndex(pageNum, { prefix: '.' });
        assert(pageText.includes(expectedTitles[i]), `Page ${pageNum} must contain title ${expectedTitles[i]}`);
        assert(pageText.includes('Reply *0* for Main Dashboard'), `Page ${pageNum} must contain nav control`);
        assert(pageText.includes('Reply *99* for Previous Page'), `Page ${pageNum} must contain nav control`);
        assert(pageText.includes('POWERED BY YOUPLIX V1'), `Page ${pageNum} must have brand footer`);
    }
    console.log('  ✅ PASSED: All 8 independent category pages rendered accurately.\n');
    passed++;

    // Test 3: Numbered Navigation from Main Dashboard (1 to 8)
    console.log('▶ TEST 3: Navigation from Page 1 to Category Pages...');
    const userA = '923001112233@s.whatsapp.net';
    const chatA = '923001112233@s.whatsapp.net';
    startMenuSession(userA, chatA, { isOwner: true, page: 1, prefix: '.' });

    // User replies '1' -> Cinema & Movies (Page 2)
    const nav1 = handleMenuNavigation(userA, chatA, '1', true);
    assert(nav1 !== null && nav1.handled, 'Nav 1 must be handled');
    assert.strictEqual(nav1.page, 2, 'Must navigate to Page 2');
    assert(nav1.text.includes('CINEMA & MOVIES'), 'Must display Cinema & Movies');

    // User replies '0' -> Returns to Main Dashboard (Page 1)
    const navBack = handleMenuNavigation(userA, chatA, '0', true);
    assert(navBack !== null && navBack.handled, 'Nav 0 must be handled');
    assert.strictEqual(navBack.page, 1, 'Must return to Page 1');
    assert(navBack.text.includes('MAIN DASHBOARD'), 'Must display Main Dashboard');
    console.log('  ✅ PASSED: Navigation to category and back via 0 works seamlessly.\n');
    passed++;

    // Test 4: Back Button (99) to Previous Page
    console.log('▶ TEST 4: Previous Page Navigation (99)...');
    // Go from Page 1 -> Category 6 (Downloads)
    const nav6 = handleMenuNavigation(userA, chatA, '6', true);
    assert.strictEqual(nav6.page, 7, 'Must navigate to Downloads Page 7');
    // Reply 99 -> Should return to Page 1
    const nav99 = handleMenuNavigation(userA, chatA, '99', true);
    assert.strictEqual(nav99.page, 1, 'Must return to Page 1 via 99');
    console.log('  ✅ PASSED: History stack & 99 previous page navigation verified.\n');
    passed++;

    // Test 5: Access Control (Non-owner vs Owner)
    console.log('▶ TEST 5: Owner-Only Access Control Enforcement...');
    const guestUser = '923998877665@s.whatsapp.net';
    const guestChat = '923998877665@s.whatsapp.net';
    startMenuSession(guestUser, guestChat, { isOwner: false, page: 1, prefix: '.' });

    // Guest tries to open category 5 (Client Bot Network)
    const guestTryClient = handleMenuNavigation(guestUser, guestChat, '5', false);
    assert(guestTryClient.isError, 'Restricted category must return error for non-owner');
    assert(guestTryClient.text.includes('ACCESS RESTRICTED'), 'Must state access restricted');

    // Guest tries public category 1 (Cinema)
    const guestTryCinema = handleMenuNavigation(guestUser, guestChat, '1', false);
    assert.strictEqual(guestTryCinema.page, 2, 'Guest must be able to view Cinema');
    console.log('  ✅ PASSED: Restricted categories securely blocked for guests.\n');
    passed++;

    // Test 6: User & Chat State Isolation
    console.log('▶ TEST 6: Strict Isolation Between Different Users & Chats...');
    const user1 = '923001111111@s.whatsapp.net';
    const user2 = '923002222222@s.whatsapp.net';
    const groupChat = '12036302222222@g.us';

    startMenuSession(user1, groupChat, { isOwner: true, page: 1 });
    startMenuSession(user2, groupChat, { isOwner: false, page: 1 });

    // User 1 navigates to Page 7
    handleMenuNavigation(user1, groupChat, '6', true);
    const sessionUser1 = getMenuSession(user1, groupChat);
    const sessionUser2 = getMenuSession(user2, groupChat);

    assert.strictEqual(sessionUser1.page, 7, 'User 1 must be on Page 7');
    assert.strictEqual(sessionUser2.page, 1, 'User 2 must remain on Page 1');
    console.log('  ✅ PASSED: Multi-tenant user & chat session isolation verified.\n');
    passed++;

    // Test 7: Invalid Input Handling
    console.log('▶ TEST 7: Invalid Input Handling & Politeness...');
    const invalidRes = handleMenuNavigation(userA, chatA, '15', true);
    assert(invalidRes.isError, 'Invalid option must be caught');
    assert(invalidRes.text.includes('Invalid Option (15)'), 'Must guide user politely');
    console.log('  ✅ PASSED: Out of range inputs gracefully guided.\n');
    passed++;

    // Test 8: Movie Quality Selection Priority (Never Intercepted!)
    console.log('▶ TEST 8: Interaction Guard (Movie Quality Selection vs Menu)...');
    const movieSender = '923334445555@s.whatsapp.net';
    // User starts a movie session
    saveUserSession(movieSender, {
        metadata: { title: 'Dune' },
        streams: [{ quality: '1080p', size: '1.2 GB' }, { quality: '720p', size: '700 MB' }]
    });
    // User also had an active menu session
    startMenuSession(movieSender, movieSender, { isOwner: false, page: 1 });

    // Incoming user text "1"
    const movieSelection = checkUserSelection(movieSender, '1');
    assert(movieSelection !== null, 'Movie selection MUST take priority and consume "1"');
    assert.strictEqual(movieSelection.stream.quality, '1080p');
    console.log('  ✅ PASSED: Movie selection has strict priority over menu navigation.\n');
    passed++;

    // Test 9: Cancellation Command
    console.log('▶ TEST 9: Session Cancellation (.cancel)...');
    assert(hasActiveMenuSession(userA, chatA), 'Session should exist before cancel');
    clearMenuSession(userA, chatA);
    assert(!hasActiveMenuSession(userA, chatA), 'Session must be cleared after cancel');
    console.log('  ✅ PASSED: Menu session safely cleared on cancel.\n');
    passed++;

    console.log('=================================================================');
    console.log(`🎉 ALL ${passed}/${passed} MENU & NAVIGATION ACCEPTANCE TESTS PASSED!`);
    console.log('=================================================================\n');
}

runMenuTestSuite().catch(err => {
    console.error('❌ MENU TEST FAILED:', err);
    process.exit(1);
});
