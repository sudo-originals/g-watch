// server/setup-admin.js
// Run with: npm run setup-admin
// Creates the ONE master admin account for GWATCH.
// This is intentionally a CLI-only step — there is no admin sign-up form
// anywhere in the website, by design. If an admin already exists, this
// script will refuse to create a second one (use the --reset flag to
// replace the existing admin instead).

require('dotenv').config();
const bcrypt = require('bcryptjs');
const { initDb, run, get, persistNow } = require('./database');

// Manual line reader: works reliably for both interactive TTYs and piped/
// non-interactive stdin (e.g. automated setup, CI). We avoid calling
// readline's question() more than once in sequence because on a piped
// (non-TTY) stdin, readline reads the entire input eagerly as soon as it
// arrives and closes the stream, which causes any *subsequent* question()
// call to hang forever waiting on an already-closed stream.
function createLineReader() {
  const stdin = process.stdin;
  const lineQueue = [];
  const waiters = [];
  let ended = false;

  let buffer = '';
  stdin.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (waiters.length) {
        waiters.shift()(line);
      } else {
        lineQueue.push(line);
      }
    }
  });
  stdin.on('end', () => { ended = true; });
  stdin.resume();

  function nextLine() {
    if (lineQueue.length) return Promise.resolve(lineQueue.shift());
    if (ended) return Promise.resolve(null);
    return new Promise((resolve) => waiters.push(resolve));
  }

  return { nextLine };
}

async function ask(reader, question, hidden = false) {
  const stdin = process.stdin;
  const canMask = hidden && stdin.isTTY && typeof stdin.setRawMode === 'function';

  if (!canMask) {
    process.stdout.write(question);
    const line = await reader.nextLine();
    return (line || '').trim();
  }

  // Interactive TTY password masking
  return new Promise((resolve) => {
    process.stdout.write(question);
    let input = '';
    const onData = (char) => {
      char = char.toString('utf8');
      if (char === '\n' || char === '\r' || char === '\u0004') {
        stdin.setRawMode(false);
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(input);
      } else if (char === '\u0003') {
        process.exit(1);
      } else if (char === '\u007f') {
        input = input.slice(0, -1);
      } else {
        input += char;
      }
    };
    stdin.setRawMode(true);
    stdin.on('data', onData);
  });
}

async function main() {
  await initDb();

  const resetFlag = process.argv.includes('--reset');
  const existing = get('SELECT id, name FROM admins LIMIT 1');

  if (existing && !resetFlag) {
    console.log(`\nAn admin account already exists: "${existing.name}".`);
    console.log('Run again with --reset if you want to replace it.\n');
    process.exit(0);
  }

  const reader = createLineReader();

  console.log('\n=== GWATCH Master Admin Setup ===\n');
  const name = await ask(reader, 'Admin name (used to log in instead of email): ');
  if (!name) {
    console.log('Name cannot be empty.');
    process.exit(1);
  }

  const password = await ask(reader, 'Admin password: ', true);
  const confirm = await ask(reader, 'Confirm password: ', true);

  if (!password || password.length < 8) {
    console.log('\nPassword must be at least 8 characters.');
    process.exit(1);
  }
  if (password !== confirm) {
    console.log('\nPasswords do not match.');
    process.exit(1);
  }

  const passwordHash = bcrypt.hashSync(password, 12);

  if (existing) {
    run('UPDATE admins SET name = ?, password_hash = ? WHERE id = ?', [name, passwordHash, existing.id]);
    persistNow();
    console.log(`\nAdmin account updated. You can now log in as "${name}" on the Sign In page.\n`);
  } else {
    run('INSERT INTO admins (name, password_hash) VALUES (?, ?)', [name, passwordHash]);
    persistNow();
    console.log(`\nAdmin account created. You can now log in as "${name}" on the Sign In page.\n`);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error('Setup failed:', err);
  process.exit(1);
});
