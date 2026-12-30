'use strict';

const fs = require('node:fs');
const { ValidEmail } = require('./client.js');
const { split, findAddresses, isIgnored } = require('./find.js');

const DEAD = new Set(['Not Deliverable', 'INVALID EMAIL FORMAT']);
// With these answers, every other check would fail too.
const FATAL = new Set(['invalid_api_key', 'no_credits', 'account_inactive']);

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
const escapeData = (text) => String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (text) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

function report(level, message, place) {
  const where = place?.file ? ` file=${escapeProperty(place.file)},line=${place.line}` : '';
  console.log(`::${level}${where}::${escapeData(message)}`);
}

function append(variable, text) {
  if (process.env[variable]) fs.appendFileSync(process.env[variable], text);
}

/** Returns a map from each address, in lower case, to the first place it was found. */
function collect() {
  const places = new Map();
  const ignored = split(input('ignore')).map((entry) => entry.toLowerCase());
  const add = (email, place) => {
    const key = email.toLowerCase();
    if (!places.has(key) && !isIgnored(key, ignored)) places.set(key, place);
  };

  const patterns = input('files').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const pattern of patterns) {
    const files = fs.globSync(pattern).filter((file) => fs.statSync(file).isFile()).sort();
    if (!files.length) report('warning', `No file matches ${pattern}`);
    for (const file of files) {
      for (const { email, line } of findAddresses(fs.readFileSync(file, 'utf8'))) add(email, { file, line });
    }
  }
  for (const email of split(input('emails'))) add(email, {});
  return places;
}

async function run() {
  const apiKey = input('api-key');
  if (!apiKey) {
    throw new Error('The api-key input is empty. Secrets are not given to pull requests from forks; run this on a schedule instead.');
  }
  console.log(`::add-mask::${escapeData(apiKey)}`);
  if (!input('files') && !input('emails')) throw new Error('Set files, emails, or both.');

  const maxChecks = Number(input('max-checks') || 20);
  if (!Number.isInteger(maxChecks) || maxChecks < 1) throw new Error('max-checks must be a whole number, 1 or more.');

  const places = collect();
  if (places.size > maxChecks) {
    throw new Error(`Found ${places.size} addresses, more than max-checks (${maxChecks}). Nothing was checked and no credit was used.`);
  }

  const warnOnly = input('fail-on-dead').toLowerCase() === 'false';
  const options = process.env.VALIDEMAIL_BASE_URL ? { baseUrl: process.env.VALIDEMAIL_BASE_URL } : {};
  const client = new ValidEmail(apiKey, options);
  const dead = [];
  const unsure = [];
  const rows = [];
  let checked = 0;

  for (const [email, place] of places) {
    let state;
    try {
      ({ State: state } = await client.verify(email));
      checked++;
    } catch (error) {
      if (FATAL.has(error.code)) throw error;
      report('warning', `${email} was not checked: ${error.message}`, place);
      rows.push([email, 'Not checked', place]);
      continue;
    }
    if (DEAD.has(state)) {
      dead.push(email);
      report(warnOnly ? 'warning' : 'error', `${email} cannot receive mail`, place);
      rows.push([email, 'Dead', place]);
    } else if (state === 'Deliverable') {
      console.log(`${email}: no problem found`);
      rows.push([email, 'No problem found', place]);
    } else {
      unsure.push(email);
      report('notice', `${email}: the mail server gave no clear answer. This does not mean that it is dead.`, place);
      rows.push([email, 'No clear answer', place]);
    }
  }

  append('GITHUB_OUTPUT', `dead=${dead.join(',')}\nunsure=${unsure.join(',')}\nchecked=${checked}\n`);
  if (rows.length) {
    const lines = rows.map(([email, result, place]) => `| \`${email}\` | ${result} | ${place.file ? `${place.file}:${place.line}` : ''} |`);
    append('GITHUB_STEP_SUMMARY', `### Email addresses\n\n| Address | Result | Found in |\n|---|---|---|\n${lines.join('\n')}\n`);
  }

  console.log(`Checked ${checked} of ${places.size}: ${dead.length} dead, ${unsure.length} without a clear answer.`);
  if (places.size && !checked) throw new Error('No address could be checked.');
  if (dead.length && !warnOnly) process.exitCode = 1;
}

run().catch((error) => {
  report('error', error.message);
  process.exitCode = 1;
});
