// Updates, the parts without any I/O: which release is newer, which package
// may be installed, and when to look or offer (tools/tests/updateCore.js).

export const FUSION_REPO = 'Hafij-DEU/Fusion-desk-gnome-extension';
export const FUSION_PACKAGE = 'fusion-desk@hafij-deu.github.io.shell-extension.zip';
export const TASKS_REPO = 'Hafij-DEU/harbor';

// The developer's server first: it asks GitHub with its own key, so GitHub's
// limit of 60 checks an hour does not apply. GitHub itself is the fallback.
const SOURCES = ['https://app-counter.hafijbd.workers.dev/v1/github', 'https://api.github.com'];
const DAY = 24 * 3600;
const MAX_NOTES = 8;

/** {numbers, pre} of "v72", "0.4.11" or "1.2.0-beta"; null when it is no version. */
function parseVersion(text) {
    const m = /^v?(\d+(?:\.\d+)*)([-+~.\w]*)$/.exec(String(text ?? '').trim());
    return m ? {numbers: m[1].split('.').map(Number), pre: m[2] !== ''} : null;
}

/** Below 0, 0 or above 0. A beta or nightly of 1.2.0 is older than 1.2.0. */
export function compareVersions(a, b) {
    const [x, y] = [parseVersion(a), parseVersion(b)];
    if (!x || !y)
        return (x ? 1 : 0) - (y ? 1 : 0);
    for (let i = 0; i < Math.max(x.numbers.length, y.numbers.length); i++) {
        const d = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
        if (d)
            return d;
    }
    return (x.pre ? 0 : 1) - (y.pre ? 0 : 1);
}

export const isNewer = (latest, current) =>
    parseVersion(latest) !== null && parseVersion(current) !== null && compareVersions(latest, current) > 0;

/** The change lines of the newest entry in the release notes, as plain text. */
export function noteLines(body) {
    const notes = [];
    for (const line of String(body ?? '').split(/\r?\n/)) {
        // The notes repeat the releases before this one under their own headings.
        if (/^##?\s/.test(line) && notes.length)
            break;
        const text = /^\s*[-*]\s+(.+)/.exec(line)?.[1]
            .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').trim();
        if (text)
            notes.push(text.length > 300 ? `${text.slice(0, 299)}…` : text);
        if (notes.length === MAX_NOTES)
            break;
    }
    return notes;
}

/**
 * The file of `release` whose name passes `nameOk`, as {url, name, sha256}.
 * Only from the repository's own release, and only with a SHA-256 to compare.
 */
export function packageOf(repo, release, nameOk) {
    const prefix = `https://github.com/${repo}/releases/download/${release.tag_name}/`;
    for (const asset of Array.isArray(release.assets) ? release.assets : []) {
        const url = String(asset?.browser_download_url ?? '');
        const name = String(asset?.name ?? '');
        const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest ?? '');
        if (digest && nameOk(name) && /^[\w@.+~-]+$/.test(name) &&
            url.startsWith(prefix) && /^[\w@%.+~-]+$/.test(url.slice(prefix.length)))
            return {url, name, sha256: digest[1].toLowerCase()};
    }
    return null;
}

function describe(repo, release, version, nameOk) {
    return {
        version,
        notes: noteLines(release.body),
        page: `https://github.com/${repo}/releases/tag/${release.tag_name}`,
        package: packageOf(repo, release, nameOk),
    };
}

/** Fusion Desk's release from the answer to releases/latest; null when there is none to offer. */
export function pickFusion(release) {
    const version = /^v(\d+(?:\.\d+)*)$/.exec(release?.tag_name ?? '')?.[1];
    if (!version || release.draft || release.prerelease)
        return null;
    return describe(FUSION_REPO, release, version, name => name === FUSION_PACKAGE);
}

/** The newest Reefora Tasks release in the list: its repository holds several apps. */
export function pickTasks(releases) {
    let best = null;
    for (const release of Array.isArray(releases) ? releases : []) {
        const version = /^taskmgr-v(\d+(?:\.\d+)*)$/.exec(release?.tag_name ?? '')?.[1];
        if (version && !release.draft && !release.prerelease && (!best || isNewer(version, best.version)))
            best = {release, version};
    }
    return best && describe(TASKS_REPO, best.release, best.version,
        name => name === `harbor-taskmgr_${best.version}_amd64.deb`);
}

/** Ask each source for `path` with `get(url)` until `pick` finds a release in the answer. */
export async function latestFrom(get, path, pick) {
    let error = null;
    for (const source of SOURCES) {
        try {
            const found = pick(await get(`${source}/repos/${path}`));
            if (found)
                return found;
            error = new Error('No release found');
        } catch (e) {
            error = e;
        }
    }
    throw error;
}

/** Whether the daily look is due (times in Unix seconds). */
export const checkDue = (enabled, last, now) => enabled && !(now >= last && now - last < DAY);

/** Whether `release` may be offered without being asked for. */
export const mayOffer = (release, current, skipped) =>
    isNewer(release.version, current) && release.version !== skipped;
