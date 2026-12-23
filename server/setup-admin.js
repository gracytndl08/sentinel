import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { stdin, stdout } from 'node:process';
import { pathToFileURL } from 'node:url';
import { db } from './db.js';
import { hashPassword } from './auth.js';

export async function createFirstAdmin(email, password, database = db) {
  const normalizedEmail = String(email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('Enter a valid email address.');
  }
  if (typeof password !== 'string' || password.length < 12) {
    throw new Error('Use a password with at least 12 characters.');
  }
  if (database.prepare("SELECT 1 FROM officers WHERE role = 'admin' LIMIT 1").get()) {
    throw new Error('Administrator setup is already complete. No account was changed.');
  }

  const passwordHash = await hashPassword(password);
  const create = database.transaction(() => {
    if (database.prepare("SELECT 1 FROM officers WHERE role = 'admin' LIMIT 1").get()) {
      throw new Error('Administrator setup was completed by another process.');
    }
    database.prepare(`INSERT INTO officers (name, email, password_hash, role, active, created_at)
      VALUES ('Administrator', ?, ?, 'admin', 1, ?)`)
      .run(normalizedEmail, passwordHash, new Date().toISOString());
  });
  create();
}

async function ask(prompt, { hidden = false } = {}) {
  if (!stdin.isTTY || !stdin.setRawMode) {
    throw new Error('Run administrator setup from an interactive terminal.');
  }

  // readline owns stdin and switches it into raw mode while waiting for input.
  // For passwords, route readline's character echo to a sink instead of stdout.
  const mutedOutput = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const rl = createInterface({
    input: stdin,
    output: hidden ? mutedOutput : stdout,
    terminal: true,
  });
  try {
    if (hidden) {
      stdout.write(prompt);
      return await rl.question('');
    }
    return await rl.question(prompt);
  } finally {
    rl.close();
    if (hidden) stdout.write('\n');
  }
}

async function runSetup() {
try {
  const admins = db.prepare("SELECT COUNT(*) AS count FROM officers WHERE role = 'admin'").get().count;
  if (admins > 0) {
    console.error('Administrator setup is already complete. No account was changed.');
    process.exitCode = 1;
  } else {
    const email = (await ask('Administrator email: '))?.trim();
    if (!email) throw new Error('Enter an email address.');
    const password = await ask('Choose password (hidden): ');
    const passwordAgain = await ask('Confirm password (hidden): ');
    if (password !== passwordAgain) throw new Error('Passwords did not match.');

    await createFirstAdmin(email, password);
    console.log('Administrator account created. Sign in using the email you entered.');
  }
} catch (error) {
  console.error(error.message || 'Administrator setup failed.');
  process.exitCode = 1;
} finally {
  db.close();
}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runSetup();
}
