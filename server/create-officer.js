import readline from 'readline';
import { db } from './db.js';
import { hashPassword } from './auth.js';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function ask(question) {
  return new Promise(resolve => rl.question(question, resolve));
}

try {
  const name = (await ask('Officer name: ')).trim();
  const email = (await ask('New officer email: ')).trim().toLowerCase();
  const password = await ask('New password: ');

  if (!name || !email || !email.includes('@')) {
    throw new Error('Enter a valid name and email.');
  }

  if (password.length < 12) {
    throw new Error('Password must contain at least 12 characters.');
  }

  const existing = db.prepare(
    'SELECT id FROM officers WHERE email = ?'
  ).get(email);

  if (existing) {
    throw new Error('This email is already registered.');
  }

  const passwordHash = await hashPassword(password);

  db.prepare(`
    INSERT INTO officers (name, email, password_hash, role, active, created_at)
    VALUES (?, ?, ?, 'officer', 1, ?)
  `).run(name, email, passwordHash, new Date().toISOString());

  console.log('New officer account created successfully!');
} catch (error) {
  console.error('Error:', error.message);
  process.exitCode = 1;
} finally {
  rl.close();
  db.close();
}