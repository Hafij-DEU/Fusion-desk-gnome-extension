// Recognises copied text that looks like an access token, API key or private
// key, so the clipboard history can leave it out (it is never kept in memory
// or written to disk). Password managers mark their own copies; this catches
// secrets copied from terminals, browsers and editors, which carry no mark.
// The patterns match well-known token formats only, so ordinary text and code
// are kept.

const PATTERNS = [
    /\bgh[pousr]_[A-Za-z0-9]{36,}/,                     // GitHub tokens
    /\bgithub_pat_[A-Za-z0-9_]{50,}/,                   // GitHub fine-grained token
    /\bglpat-[A-Za-z0-9_-]{20,}/,                       // GitLab
    /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}/, // OpenAI, Anthropic, Stripe
    /\b[rp]k_(?:live|test)_[A-Za-z0-9]{20,}/,           // Stripe restricted/publishable
    /\bxox[abposr]-[A-Za-z0-9-]{10,}/,                  // Slack
    /\bAKIA[0-9A-Z]{16}\b/,                             // AWS access key id
    /\bAIza[0-9A-Za-z_-]{35}/,                          // Google API key
    /\bhf_[A-Za-z0-9]{30,}/,                            // Hugging Face
    /\bnpm_[A-Za-z0-9]{36}/,                            // npm
    /\bpypi-[A-Za-z0-9_-]{50,}/,                        // PyPI
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/, // PEM / OpenSSH / PGP private keys
    /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/i,             // HTTP Authorization header
    /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, // JWT
];

/** True when `text` contains something that looks like a secret. */
export function looksSecret(text) {
    return typeof text === 'string' && PATTERNS.some(re => re.test(text));
}
