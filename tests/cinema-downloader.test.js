/**
 * Youplix V1 - Cinema & 18+ High-Speed Downloader Verification Test Suite
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { searchCinemeta, fetchTorrentioStreams } = require('../lib/tmdb');
const { 
    createMovieQualityCard, 
    createProgressCard, 
    saveUserSession, 
    getUserSession, 
    checkUserSelection, 
    clearUserSession 
} = require('../lib/kumail_ui');
const { renderSlider, cleanupJobDir, getPublicTrackers, splitLargeFile } = require('../lib/cinema_downloader');

async function runCinemaTests() {
    console.log('╔═══════════════════════════════════════════════════════════════╗');
    console.log('║   YOUPLIX CINEMA & 18+ DOWNLOADING ENGINE ACCEPTANCE TESTS    ║');
    console.log('╚═══════════════════════════════════════════════════════════════╝\n');

    let passed = 0;

    // Test 1: Cinemeta Search
    console.log('▶ TEST 1: Cinemeta Movie & Series Search API...');
    const metaRes = await searchCinemeta('Inception');
    assert(metaRes.success, 'Cinemeta must find Inception');
    assert.strictEqual(metaRes.imdbId, 'tt1375666', 'IMDb ID must match Inception tt1375666');
    assert(metaRes.title.includes('Inception'), 'Title must contain Inception');
    console.log(`  ✅ PASSED: Found "${metaRes.title}" (${metaRes.imdbId})\n`);
    passed++;

    // Test 2: Torrentio Streams Lookup
    console.log('▶ TEST 2: Torrentio Multi-Quality Stream Resolver...');
    const streamRes = await fetchTorrentioStreams(metaRes.imdbId, 'movie');
    assert(streamRes.success, 'Torrentio must find streams');
    assert(streamRes.streams.length > 0, 'At least 1 quality stream must be returned');
    
    const firstStream = streamRes.streams[0];
    assert(firstStream.quality, 'Stream must specify quality');
    assert(firstStream.downloadUrl.startsWith('magnet:?xt=urn:btih:'), 'Stream must have valid magnet URL');
    assert(firstStream.seeds > 0, 'Stream must have seeds');
    console.log(`  ✅ PASSED: Extracted ${streamRes.streams.length} qualities (Top: ${firstStream.quality}, Seeds: ${firstStream.seeds}, Size: ${firstStream.size})\n`);
    passed++;

    // Test 3: Interactive WhatsApp Quality Card
    console.log('▶ TEST 3: Interactive WhatsApp Quality Card UI Generation...');
    const qualityCard = createMovieQualityCard(metaRes, streamRes.streams);
    assert(qualityCard.includes('SELECT DOWNLOAD QUALITY'), 'Card must have selection header');
    assert(qualityCard.includes('[1]'), 'Card must include option [1]');
    assert(qualityCard.includes('Aria2c'), 'Card must reference Aria2c');
    console.log('  ✅ PASSED: Quality Card correctly formatted for WhatsApp.\n');
    passed++;

    // Test 4: User Interactive State Session & Number Selection
    console.log('▶ TEST 4: User State Session & Selection Router (kumail_ui.js)...');
    const mockSender = '923001234567@s.whatsapp.net';
    saveUserSession(mockSender, {
        metadata: metaRes,
        streams: streamRes.streams,
        title: metaRes.title
    });

    const sessionCheck = getUserSession(mockSender);
    assert(sessionCheck !== null, 'Session must exist for sender');
    assert.strictEqual(sessionCheck.title, metaRes.title);

    // User replies with "1"
    const selection = checkUserSelection(mockSender, '1');
    assert(selection !== null, 'Selection "1" must be parsed');
    assert.strictEqual(selection.index, 1);
    assert.strictEqual(selection.stream.quality, streamRes.streams[0].quality);
    
    // Session should be cleared after selection
    assert(getUserSession(mockSender) === null, 'Session must be cleared after selection');
    console.log('  ✅ PASSED: User selection correctly routed and session cleared.\n');
    passed++;

    // Test 5: Live Progress Slider & Card
    console.log('▶ TEST 5: Realtime Progress Bar Regex & Slider Card...');
    const slider50 = renderSlider(50);
    assert.strictEqual(slider50.length, 12, 'Slider must have 12 blocks');
    assert(slider50.includes('█') && slider50.includes('░'));

    const progressCard = createProgressCard('Inception', '1080p', {
        percent: 68.5,
        speed: '18.4 MB/s',
        eta: '32s',
        downloaded: '1.4 GB',
        total: '2.1 GB',
        slider: renderSlider(68.5)
    });
    assert(progressCard.includes('68.5%'), 'Progress card must show percentage');
    assert(progressCard.includes('18.4 MB/s'), 'Progress card must show speed');
    assert(progressCard.toLowerCase().includes('16-thread') || progressCard.toLowerCase().includes('16 threads'), 'Progress card must show 16 threads');
    console.log('  ✅ PASSED: Live Progress Card rendered accurately.\n');
    passed++;

    // Test 6: Zero-Disk-Leak Auto Cleanup
    console.log('▶ TEST 6: Zero-Disk-Leak Directory Cleanup...');
    const testTempDir = path.resolve(__dirname, 'sandbox_temp_download');
    fs.mkdirSync(testTempDir, { recursive: true });
    fs.writeFileSync(path.join(testTempDir, 'test_chunk.part'), 'test data');
    assert(fs.existsSync(testTempDir), 'Test temp dir must exist');

    cleanupJobDir(testTempDir);
    assert(!fs.existsSync(testTempDir), 'Test temp dir must be completely erased');
    console.log('  ✅ PASSED: Zero-disk-leak cleanup verified.\n');
    passed++;

    // Test 7: Public Trackers Internet Cache (24h refresh)
    console.log('▶ TEST 7: Dynamic Public Trackers Fetch & Cache (24h)...');
    const trackers = await getPublicTrackers();
    assert(Array.isArray(trackers) && trackers.length > 0, 'Trackers must return an array');
    assert(trackers.some(t => t.startsWith('udp://') || t.startsWith('http')), 'Trackers must have valid URLs');
    console.log(`  ✅ PASSED: Loaded ${trackers.length} public trackers successfully.\n`);
    passed++;

    // Test 8: Large File Chunk Splitter (>2GB WhatsApp Limit)
    console.log('▶ TEST 8: File Chunk Splitter for >2GB WhatsApp Limit...');
    const splitTestDir = path.resolve(__dirname, 'sandbox_split_test');
    fs.mkdirSync(splitTestDir, { recursive: true });
    const dummyFile = path.join(splitTestDir, 'movie_large.mp4');
    // Create 5MB dummy file and test splitting with 2MB chunk size
    fs.writeFileSync(dummyFile, Buffer.alloc(5 * 1024 * 1024, 0x41));
    const parts = splitLargeFile(dummyFile, 2 * 1024 * 1024);
    assert.strictEqual(parts.length, 3, '5MB file split with 2MB chunk limit must yield 3 parts');
    assert(parts.every(p => fs.existsSync(p)), 'All split parts must exist on disk');
    cleanupJobDir(splitTestDir);
    console.log('  ✅ PASSED: Large file split into clean parts and verified.\n');
    passed++;

    console.log('=================================================================');
    console.log(`🎉 ALL ${passed}/${passed} CINEMA & 18+ TESTS PASSED SUCCESSFULLY!`);
    console.log('=================================================================\n');
}

runCinemaTests().catch(err => {
    console.error('❌ TEST FAILED:', err);
    process.exit(1);
});
