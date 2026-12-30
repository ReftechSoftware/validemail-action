'use strict';

const ADDRESS = /[a-z0-9][a-z0-9._%+-]*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?![a-z0-9@-])/gi;
// "logo@2x.icon.png" is a file name, not an address.
const FILE_ENDING = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|mjs|ts|json|html?)$/i;
// Names kept for examples (RFC 2606 and 6761), which never receive mail.
const EXAMPLE = /@(?:.+\.)?(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/i;
const ROBOT = /^(?:git@|(?:.+\+)?noreply@|no-reply@)|@users\.noreply\.github\.com$/i;

const split = (text) => text.split(/[\s,;]+/).filter(Boolean);

/** Finds each address in a text, with its line number. */
function findAddresses(text) {
  const found = [];
  text.split(/\r?\n/).forEach((content, index) => {
    for (const match of content.matchAll(ADDRESS)) {
      const [email] = match;
      // In "https://name@host", the part before the "@" is a user name.
      if (/[a-z][a-z0-9+.-]*:\/\/[^\s/]*$/i.test(content.slice(0, match.index))) continue;
      if (FILE_ENDING.test(email) || EXAMPLE.test(email) || ROBOT.test(email)) continue;
      found.push({ email, line: index + 1 });
    }
  });
  return found;
}

/** True if the address, or its domain, is on the list. */
function isIgnored(email, ignored) {
  const domain = email.slice(email.lastIndexOf('@') + 1);
  return ignored.some((entry) => entry === email || entry.replace(/^@/, '') === domain);
}

module.exports = { split, findAddresses, isIgnored };
