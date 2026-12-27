// Update checks: gjs -m updateCore.js REPO_DIR (run-tests.sh does this). No network.
import System from 'system';
const ARGV = System.programArgs;
const U = await import('file://' + ARGV[0] + '/lib/updateCore.js');
const ok = (c, m) => { print((c ? 'PASS ' : 'FAIL ') + m); if (!c) System.exit(1); };

ok(U.isNewer('73', '72') && U.isNewer('v100', '99') && !U.isNewer('72', '72') && !U.isNewer('9', '72'), 'versions compare as numbers');
ok(U.isNewer('0.4.11', '0.4.9') && U.isNewer('73.1', '73') && !U.isNewer('73.0', '73'), 'dotted versions');
ok(U.isNewer('1.2.0', '1.2.0-beta') && !U.isNewer('1.2.0-nightly', '1.2.0'), 'a beta is older than its release');
ok(!U.isNewer('abc', '72') && !U.isNewer('', '72') && !U.isNewer('73', ''), 'no version, no offer');

const hex = 'Ab'.repeat(32);
const asset = (repo, tag, name, extra = {}) => ({name, digest: `sha256:${hex}`,
    browser_download_url: `https://github.com/${repo}/releases/download/${tag}/${name.replace('@', '%40')}`, ...extra});
const fusion = (extra = {}, more = {}) => ({tag_name: 'v74', body: '',
    assets: [asset(U.FUSION_REPO, 'v74', U.FUSION_PACKAGE, extra)], ...more});
const r = U.pickFusion(fusion());
ok(r.version === '74' && r.package.sha256 === hex.toLowerCase() && r.page.endsWith('/Fusion-desk-gnome-extension/releases/tag/v74'), 'release picked');
ok(U.pickFusion(fusion({digest: null})).package === null, 'no checksum, no package');
ok(U.pickFusion(fusion({digest: 'sha256:12'})).package === null, 'short checksum refused');
ok(U.pickFusion(fusion({browser_download_url: 'https://example.com/x.zip'})).package === null, 'foreign address refused');
ok(U.pickFusion(fusion({browser_download_url: `https://github.com/${U.FUSION_REPO}/releases/download/v74/../../../../evil/x.zip`})).package === null, 'address with .. refused');
ok(U.pickFusion(fusion({name: 'other.zip'})).package === null, 'other file refused');
ok(!U.pickFusion(fusion({}, {draft: true})) && !U.pickFusion(fusion({}, {prerelease: true})), 'drafts and prereleases skipped');
ok(!U.pickFusion({tag_name: 'v74/../x'}) && !U.pickFusion({message: 'Not Found'}) && !U.pickFusion(null), 'bad answers skipped');

const notes = U.noteLines('## v74 — 2027-01-01\n- **New:** `a` [b](http://c) <b>x</b>\n* Two\n\n## v73\n- Old');
ok(notes.length === 2 && notes[0] === 'New: a b <b>x</b>' && notes[1] === 'Two', 'notes: newest entry only, as plain text');
ok(U.noteLines('- x\n'.repeat(20)).length === 8, 'at most 8 notes');

const tasks = v => ({tag_name: `taskmgr-v${v}`, assets: [asset(U.TASKS_REPO, `taskmgr-v${v}`, `harbor-taskmgr_${v}_amd64.deb`)]});
const t = U.pickTasks([{tag_name: 'settings-v0.5.72', assets: []}, tasks('0.4.9'), tasks('0.4.11'),
    {...tasks('0.5.0'), prerelease: true}, {tag_name: 'files-v9.0.0'}]);
ok(t.version === '0.4.11' && t.package.name === 'harbor-taskmgr_0.4.11_amd64.deb', 'newest Reefora Tasks among several apps');
ok(U.pickTasks([{tag_name: 'files-v9.0.0'}]) === null && U.pickTasks({message: 'x'}) === null, 'no Reefora Tasks release');

const day = 24 * 3600;
ok(U.checkDue(true, 0, 1e9) && !U.checkDue(true, 1e9, 1e9 + day - 1) && U.checkDue(true, 1e9, 1e9 + day), 'once a day');
ok(U.checkDue(true, 1e9, 1e9 - 5) && !U.checkDue(false, 0, 1e9), 'clock set back; switched off');
ok(U.mayOffer(r, '73', '') && !U.mayOffer(r, '73', '74') && U.mayOffer(r, '72', '73') && !U.mayOffer(r, '74', ''), 'skip holds for one version');

const asked = [];
const source = (server, github) => async url => {
    asked.push(url.split('/')[2]);
    const answer = url.startsWith('https://api.github.com/') ? github : server;
    if (answer instanceof Error)
        throw answer;
    return answer;
};
const path = `${U.FUSION_REPO}/releases/latest`;
const find = (server, github) => {
    asked.length = 0;
    return U.latestFrom(source(server, github), path, U.pickFusion);
};
ok((await find(fusion(), new Error('x'))).version === '74' && asked.length === 1, 'server first');
ok((await find(new Error('down'), fusion())).version === '74' && asked[1] === 'api.github.com', 'GitHub when the server fails');
ok((await find({error: 'x'}, fusion())).version === '74', 'GitHub when the server answers nonsense');
let failed = '';
try { await find(new Error('a'), new Error('b')); } catch (e) { failed = e.message; }
ok(failed === 'b', 'both failing is an error');
