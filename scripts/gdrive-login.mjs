// One-time Google sign-in for the evidence uploads (2026-12-03).
//
//   node --env-file=.env scripts/gdrive-login.mjs
//
// Needs GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET in .env (a "Desktop app"
// OAuth client from Google Cloud). Opens Google's sign-in in the browser,
// asks only for "see and edit the files this app creates" (drive.file), and
// writes GDRIVE_REFRESH_TOKEN into .env. .env is never committed.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { DRIVE_SCOPE } from './lib/gdrive.mjs';

const id = process.env.GDRIVE_CLIENT_ID, secret = process.env.GDRIVE_CLIENT_SECRET;
if (!id || !secret) {
  console.error('Add GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET to .env first (see the steps in CLAUDE.md, "Piracy video evidence in Google Drive").');
  process.exit(1);
}
const verifier = crypto.randomBytes(48).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
const state = crypto.randomBytes(16).toString('hex');

const server = http.createServer();
server.listen(0, '127.0.0.1', () => {
  const redirect = 'http://127.0.0.1:' + server.address().port;
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: id, redirect_uri: redirect, response_type: 'code', scope: DRIVE_SCOPE,
    access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  console.log('Opening Google sign-in in your browser. If it does not open, paste this link:\n\n' + url + '\n');
  execFile('open', [url], () => {});
  server.on('request', async (req, res) => {
    const u = new URL(req.url, redirect);
    if (u.pathname !== '/') { res.writeHead(404).end(); return; }
    const done = (msg, ok) => { res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' }).end('<p style="font:16px sans-serif;padding:40px">' + msg + '</p>'); };
    if (u.searchParams.get('state') !== state) return done('Sign-in did not match. Run the command again.', false);
    if (u.searchParams.get('error')) { done('Google said: ' + u.searchParams.get('error'), false); server.close(); process.exit(1); }
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: u.searchParams.get('code'), client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier }),
    });
    const j = await r.json();
    if (!r.ok || !j.refresh_token) { done('Could not finish sign-in: ' + (j.error_description || j.error || r.status), false); server.close(); process.exit(1); }
    let env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
    env = env.replace(/^GDRIVE_REFRESH_TOKEN=.*\n?/m, '');
    if (env && !env.endsWith('\n')) env += '\n';
    fs.writeFileSync('.env', env + 'GDRIVE_REFRESH_TOKEN=' + j.refresh_token + '\n');
    done('Signed in. You can close this tab and go back to the terminal.', true);
    console.log('Signed in. Saved GDRIVE_REFRESH_TOKEN in .env.');
    server.close(); process.exit(0);
  });
});
